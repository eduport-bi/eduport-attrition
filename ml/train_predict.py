"""
Eduport attrition risk model.

Reads employees, attendance and leave from the Supabase project (which mirrors
the icku HR database through the hr_src foreign schema), builds point-in-time
snapshots, trains an XGBoost classifier to predict "resigns within HORIZON
days", scores every current employee, explains each score with SHAP, and
writes the results to public.attrition_risk / public.attrition_model_runs.

Runs on GitHub Actions (see .github/workflows/attrition-risk.yml).
Env (either):
  SUPABASE_DB_PASSWORD = the project's database password (preferred; no URI encoding needed)
  SUPABASE_DB_URL      = full postgres connection string (session pooler URI)
"""
from __future__ import annotations

import json
import os
import sys
import warnings
from datetime import date, timedelta

import numpy as np
import pandas as pd
import psycopg
import shap
import xgboost as xgb
from sklearn.metrics import average_precision_score, roc_auc_score

warnings.filterwarnings("ignore")

HORIZONS = [45, 60, 90]    # candidate label horizons (days); the best on validation is kept
SNAPSHOT_STEP_DAYS = 3     # one training snapshot every 3 days
MIN_HISTORY_DAYS = 30      # need this much attendance history before the first snapshot
MODEL_VERSION = "xgb-v2"
N_SEEDS = 3                # final scores are the average of this many models
PARAM_GRID = [             # small, time-validated search
    dict(max_depth=3, learning_rate=0.05, min_child_weight=5, subsample=0.8, colsample_bytree=0.7, reg_lambda=2.0, gamma=0.1),
    dict(max_depth=4, learning_rate=0.04, min_child_weight=5, subsample=0.8, colsample_bytree=0.7, reg_lambda=2.0, gamma=0.1),
    dict(max_depth=4, learning_rate=0.04, min_child_weight=10, subsample=0.7, colsample_bytree=0.6, reg_lambda=5.0, gamma=0.3),
    dict(max_depth=6, learning_rate=0.03, min_child_weight=8, subsample=0.8, colsample_bytree=0.6, reg_lambda=3.0, gamma=0.2),
    dict(max_depth=3, learning_rate=0.08, min_child_weight=3, subsample=0.9, colsample_bytree=0.8, reg_lambda=1.0, gamma=0.0),
]
TOP_FACTORS = 5

# Connection: prefer host/user/password parts (avoids URI-encoding mistakes with special characters)
PROJECT_REF = os.environ.get("SUPABASE_PROJECT_REF", "sbdqdbgwqpndedegggxb")
POOLER_HOST = os.environ.get("SUPABASE_DB_HOST", "aws-0-ap-northeast-1.pooler.supabase.com")
if os.environ.get("SUPABASE_DB_PASSWORD"):
    CONN = dict(host=POOLER_HOST, port=5432, dbname="postgres", user=f"postgres.{PROJECT_REF}",
                password=os.environ["SUPABASE_DB_PASSWORD"].strip(), sslmode="require", connect_timeout=20)
elif os.environ.get("SUPABASE_DB_URL"):
    CONN = dict(conninfo=os.environ["SUPABASE_DB_URL"].strip())
else:
    sys.exit("Set SUPABASE_DB_PASSWORD (preferred) or SUPABASE_DB_URL")


# --------------------------------------------------------------------------
# 1. Load raw data
# --------------------------------------------------------------------------
def load(conn) -> dict[str, pd.DataFrame]:
    q = {
        "emp": """
            select employee_number, full_name, department, sub_department, job_title, reporting_to,
                   worker_type, time_type, location, date_joined, exit_date, termination_type
            from public.employees
            where employee_number is not null and date_joined is not null
        """,
        "dir": """
            select coalesce(nullif(trim(employee_number), ''), employee_number_key) as employee_number,
                   band, pay_grade, notice_period, shift_policy, weekly_off_policy
            from hr_src.employee_directory
        """,
        "att": """
            select coalesce(nullif(trim(employee_number), ''), employee_number_key) as employee_number,
                   work_date, has_attendance_record, is_voided, attendance_status,
                   check_in_min, check_out_min, hours_worked, missed_checkout_detected,
                   coalesce(hr_override_lop_days, 0) + coalesce(missed_checkout_lop_days, 0) as lop_days
            from hr_src.attendance_day
            where work_date is not null
        """,
        "leave": """
            select coalesce(nullif(trim(employee_number), ''), employee_number_key) as employee_number,
                   from_date, to_date, days_spent, status, is_approved, is_paid_leave, leave_type_name,
                   created_at_ist::date as created_on
            from hr_src.leave_request
            where from_date is not null
        """,
        "pen": """
            select coalesce(nullif(trim(employee_number), ''), employee_number_key) as employee_number,
                   penalty_date, coalesce(lop_days, 0) as lop_days, penalty_kind
            from hr_src.attendance_penalty
            where penalty_date is not null
        """,
        "reg": """
            select coalesce(nullif(trim(employee_number), ''), employee_number_key) as employee_number,
                   request_date, status
            from hr_src.attendance_regularization
            where request_date is not null
        """,
    }
    out = {}
    for k, sql in q.items():
        out[k] = pd.read_sql(sql, conn)
        print(f"loaded {k}: {len(out[k])} rows")
    for k, col in [("emp", "date_joined"), ("emp", "exit_date"), ("att", "work_date"), ("leave", "from_date"),
                   ("leave", "to_date"), ("leave", "created_on"), ("pen", "penalty_date"), ("reg", "request_date")]:
        out[k][col] = pd.to_datetime(out[k][col], errors="coerce")
    return out


# --------------------------------------------------------------------------
# 2. Feature engineering for one snapshot date T (uses only data before T)
# --------------------------------------------------------------------------
def window(df: pd.DataFrame, col: str, T: pd.Timestamp, days: int) -> pd.DataFrame:
    return df[(df[col] < T) & (df[col] >= T - pd.Timedelta(days=days))]


def features_at(T: pd.Timestamp, d: dict[str, pd.DataFrame]) -> pd.DataFrame:
    emp = d["emp"]
    active = emp[(emp.date_joined <= T) & (emp.exit_date.isna() | (emp.exit_date > T))].copy()
    if active.empty:
        return active

    f = active[["employee_number", "department", "sub_department", "job_title", "reporting_to",
                "worker_type", "time_type", "location"]].copy()
    f["as_of"] = T
    f["tenure_months"] = ((T - active.date_joined).dt.days / 30.44).round(1).values

    # Static extras from the directory
    f = f.merge(d["dir"].drop_duplicates("employee_number"), on="employee_number", how="left")

    # Team / department context (exits in the last 90 days among the same manager / department)
    recent_exits = emp[(emp.exit_date < T) & (emp.exit_date >= T - pd.Timedelta(days=90))]
    f["team_size"] = f.reporting_to.map(active.groupby("reporting_to").size()).fillna(0)
    f["team_exits_90"] = f.reporting_to.map(recent_exits.groupby("reporting_to").size()).fillna(0)
    dept_size = active.groupby("department").size()
    dept_exits = recent_exits.groupby("department").size()
    f["dept_exits_90"] = f.department.map(dept_exits).fillna(0)
    f["dept_exit_rate_90"] = (f["dept_exits_90"] / f.department.map(dept_size).replace(0, np.nan)).fillna(0)
    f["team_exit_rate_90"] = (f["team_exits_90"] / f["team_size"].replace(0, np.nan)).fillna(0)

    # Attendance
    att = d["att"]
    att = att[~att.is_voided.fillna(False)]
    for days in (30, 90):
        w = window(att, "work_date", T, days)
        g = w.groupby("employee_number")
        rec = w[w.has_attendance_record.fillna(False)]
        gr = rec.groupby("employee_number")
        f[f"att_days_{days}"] = f.employee_number.map(gr.size()).fillna(0)
        f[f"att_hours_mean_{days}"] = f.employee_number.map(gr.hours_worked.mean())
        f[f"att_checkin_std_{days}"] = f.employee_number.map(gr.check_in_min.std())
        f[f"att_missed_checkout_{days}"] = f.employee_number.map(gr.missed_checkout_detected.sum()).fillna(0)
        f[f"att_lop_days_{days}"] = f.employee_number.map(g.lop_days.sum()).fillna(0)
        f[f"att_absent_marked_{days}"] = f.employee_number.map(
            w[w.attendance_status.fillna("").str.contains("absent|lop|leave", case=False)].groupby("employee_number").size()).fillna(0)
    # Personal lateness: check-in later than own 90-day median by 30+ minutes
    w90 = window(att, "work_date", T, 90)
    w90 = w90[w90.has_attendance_record.fillna(False) & w90.check_in_min.notna()]
    med = w90.groupby("employee_number").check_in_min.median()
    w30 = window(w90, "work_date", T, 30).copy()
    w30["late"] = w30.check_in_min > (w30.employee_number.map(med) + 30)
    f["att_late_days_30"] = f.employee_number.map(w30.groupby("employee_number").late.sum()).fillna(0)
    f["att_hours_trend"] = f["att_hours_mean_30"] - f["att_hours_mean_90"]
    f["att_days_trend"] = f["att_days_30"] - f["att_days_90"] / 3.0
    last_rec = att[(att.work_date < T) & att.has_attendance_record.fillna(False)].groupby("employee_number").work_date.max()
    f["days_since_last_attendance"] = (T - f.employee_number.map(last_rec)).dt.days

    # Rhythm: when do they arrive/leave, how steady is the working day, very recent trend
    f["att_checkin_mean_30"] = f.employee_number.map(w30.groupby("employee_number").check_in_min.mean())
    f["att_checkout_mean_30"] = f.employee_number.map(w30.groupby("employee_number").check_out_min.mean())
    f["att_hours_std_30"] = f.employee_number.map(w30.groupby("employee_number").hours_worked.std())
    w7 = window(att, "work_date", T, 7)
    w7 = w7[w7.has_attendance_record.fillna(False)]
    f["att_days_7"] = f.employee_number.map(w7.groupby("employee_number").size()).fillna(0)
    f["att_hours_mean_7"] = f.employee_number.map(w7.groupby("employee_number").hours_worked.mean())
    f["att_hours_trend_7"] = f["att_hours_mean_7"] - f["att_hours_mean_90"]
    # Monday/Friday share of absent-marked days (long-weekend pattern)
    abs90 = window(att, "work_date", T, 90)
    abs90 = abs90[abs90.attendance_status.fillna("").str.contains("absent|lop", case=False)]
    if len(abs90):
        monfri = abs90[abs90.work_date.dt.weekday.isin([0, 4])].groupby("employee_number").size()
        f["att_monfri_absent_share_90"] = (f.employee_number.map(monfri).fillna(0) / f["att_absent_marked_90"].replace(0, np.nan)).fillna(0)
    else:
        f["att_monfri_absent_share_90"] = 0.0

    # Cohort effect: how much of the person's own joining month has already left
    cohort = emp.date_joined.dt.to_period("M")
    joined_by = emp[emp.date_joined <= T].assign(c=cohort).groupby("c").size()
    exited_by = emp[(emp.date_joined <= T) & (emp.exit_date < T)].assign(c=cohort).groupby("c").size()
    exited_by_90 = recent_exits.assign(c=cohort).groupby("c").size()
    my_c = active.date_joined.dt.to_period("M").values
    f["cohort_size"] = pd.Series(my_c).map(joined_by).fillna(0).values
    f["cohort_exit_rate"] = (pd.Series(my_c).map(exited_by).fillna(0).values / f["cohort_size"].replace(0, np.nan)).fillna(0)
    f["cohort_exit_rate_90"] = (pd.Series(my_c).map(exited_by_90).fillna(0).values / f["cohort_size"].replace(0, np.nan)).fillna(0)
    # Job-title context
    title_size = active.groupby("job_title").size()
    title_exits = recent_exits.groupby("job_title").size()
    f["title_exit_rate_90"] = (f.job_title.map(title_exits).fillna(0) / f.job_title.map(title_size).replace(0, np.nan)).fillna(0)

    # Leave (approved unless stated)
    lv = d["leave"]
    lv_seen = lv[(lv.created_on.fillna(lv.from_date) < T)]
    appr = lv_seen[lv_seen.is_approved.fillna(False)]
    for days in (30, 90, 180):
        w = window(appr, "from_date", T, days)
        g = w.groupby("employee_number")
        f[f"leave_days_{days}"] = f.employee_number.map(g.days_spent.sum()).fillna(0)
        f[f"leave_requests_{days}"] = f.employee_number.map(g.size()).fillna(0)
        f[f"leave_unpaid_days_{days}"] = f.employee_number.map(w[w.is_paid_leave == False].groupby("employee_number").days_spent.sum()).fillna(0)  # noqa: E712
        f[f"leave_sick_days_{days}"] = f.employee_number.map(
            w[w.leave_type_name.fillna("").str.contains("sick|medical", case=False)].groupby("employee_number").days_spent.sum()).fillna(0)
    w90 = window(lv_seen, "from_date", T, 90)
    f["leave_rejected_90"] = f.employee_number.map(w90[w90.status.fillna("").str.contains("reject", case=False)].groupby("employee_number").size()).fillna(0)
    f["leave_pending_90"] = f.employee_number.map(w90[w90.status.fillna("").str.contains("pending", case=False)].groupby("employee_number").size()).fillna(0)
    f["leave_types_90"] = f.employee_number.map(w90.groupby("employee_number").leave_type_name.nunique()).fillna(0)
    last_leave = appr[appr.from_date < T].groupby("employee_number").from_date.max()
    f["days_since_last_leave"] = (T - f.employee_number.map(last_leave)).dt.days
    f["leave_trend"] = f["leave_days_30"] - f["leave_days_90"] / 3.0
    f["leave_per_tenure_month"] = f["leave_days_180"] / f["tenure_months"].clip(lower=1)
    # Leave already booked ahead (known at T): people planning to stay tend to book; leavers often stop
    ahead = appr[(appr.from_date >= T) & (appr.from_date < T + pd.Timedelta(days=30))]
    f["leave_booked_next_30"] = f.employee_number.map(ahead.groupby("employee_number").days_spent.sum()).fillna(0)
    f["leave_days_30_vs_180"] = f["leave_days_30"] - f["leave_days_180"] / 6.0

    # Penalties / regularisation requests
    pen30 = window(d["pen"], "penalty_date", T, 30)
    f["penalty_lop_days_30"] = f.employee_number.map(pen30.groupby("employee_number").lop_days.sum())
    reg30 = window(d["reg"], "request_date", T, 30)
    f["regularisation_requests_30"] = f.employee_number.map(reg30.groupby("employee_number").size())

    # Exit date carried along; the label for a given horizon is derived in main()
    f["exit_date"] = f.employee_number.map(active.set_index("employee_number").exit_date).values
    return f


def label_for(f: pd.DataFrame, horizon: int) -> pd.Series:
    return (f.exit_date.notna() & (f.exit_date > f.as_of) & (f.exit_date <= f.as_of + pd.Timedelta(days=horizon))).astype(int)


CATEGORICAL = ["department", "sub_department", "job_title", "worker_type", "time_type", "location", "band", "pay_grade",
               "notice_period", "shift_policy", "weekly_off_policy"]
DROP = ["employee_number", "reporting_to", "as_of", "label", "exit_date"]


def to_matrix(f: pd.DataFrame, columns: list[str] | None = None) -> tuple[pd.DataFrame, list[str]]:
    X = f.drop(columns=[c for c in DROP if c in f.columns])
    for c in CATEGORICAL:
        if c in X.columns:
            X[c] = X[c].fillna("(none)").astype(str)
            # collapse rare categories
            vc = X[c].value_counts()
            X[c] = X[c].where(X[c].map(vc) >= 5, "(other)")
    X = pd.get_dummies(X, columns=[c for c in CATEGORICAL if c in X.columns], dtype=float)
    if columns is not None:
        X = X.reindex(columns=columns, fill_value=0.0)
    return X.astype(float), list(X.columns)


PRETTY = {
    "tenure_months": "Tenure (months)", "team_size": "Team size", "team_exits_90": "Exits in team, last 90d",
    "team_exit_rate_90": "Team exit rate, last 90d", "dept_exits_90": "Exits in department, last 90d",
    "dept_exit_rate_90": "Department exit rate, last 90d",
    "att_days_30": "Days attended, last 30d", "att_days_90": "Days attended, last 90d",
    "att_hours_mean_30": "Avg hours/day, last 30d", "att_hours_mean_90": "Avg hours/day, last 90d",
    "att_checkin_std_30": "Check-in irregularity, last 30d", "att_checkin_std_90": "Check-in irregularity, last 90d",
    "att_missed_checkout_30": "Missed checkouts, last 30d", "att_missed_checkout_90": "Missed checkouts, last 90d",
    "att_lop_days_30": "LOP days (attendance), last 30d", "att_lop_days_90": "LOP days (attendance), last 90d",
    "att_absent_marked_30": "Absent-marked days, last 30d", "att_absent_marked_90": "Absent-marked days, last 90d",
    "att_late_days_30": "Late check-ins, last 30d", "att_hours_trend": "Change in daily hours (30d vs 90d)",
    "att_days_trend": "Change in attendance (30d vs 90d)", "days_since_last_attendance": "Days since last attendance",
    "leave_days_30": "Leave days, last 30d", "leave_days_90": "Leave days, last 90d", "leave_days_180": "Leave days, last 180d",
    "leave_requests_30": "Leave requests, last 30d", "leave_requests_90": "Leave requests, last 90d", "leave_requests_180": "Leave requests, last 180d",
    "leave_unpaid_days_30": "Unpaid leave days, last 30d", "leave_unpaid_days_90": "Unpaid leave days, last 90d", "leave_unpaid_days_180": "Unpaid leave days, last 180d",
    "leave_sick_days_30": "Sick leave days, last 30d", "leave_sick_days_90": "Sick leave days, last 90d", "leave_sick_days_180": "Sick leave days, last 180d",
    "leave_rejected_90": "Rejected leave requests, last 90d", "leave_pending_90": "Pending leave requests", "leave_types_90": "Leave types used, last 90d",
    "days_since_last_leave": "Days since last leave", "leave_trend": "Change in leave (30d vs 90d)",
    "leave_per_tenure_month": "Leave days per month of tenure", "penalty_lop_days_30": "LOP penalties, last 30d",
    "regularisation_requests_30": "Regularisation requests, last 30d",
    "att_checkin_mean_30": "Avg check-in time, last 30d", "att_checkout_mean_30": "Avg check-out time, last 30d",
    "att_hours_std_30": "Daily hours variability, last 30d", "att_days_7": "Days attended, last 7d",
    "att_hours_mean_7": "Avg hours/day, last 7d", "att_hours_trend_7": "Change in daily hours (7d vs 90d)",
    "att_monfri_absent_share_90": "Share of absences on Mon/Fri", "cohort_size": "Joining-cohort size",
    "cohort_exit_rate": "Share of own joining cohort already left", "cohort_exit_rate_90": "Own joining cohort exits, last 90d",
    "title_exit_rate_90": "Job-title exit rate, last 90d", "leave_booked_next_30": "Leave booked for next 30d",
    "leave_days_30_vs_180": "Change in leave (30d vs 180d)",
}


def pretty(col: str) -> str:
    if col in PRETTY:
        return PRETTY[col]
    for c in CATEGORICAL:
        if col.startswith(c + "_"):
            return f"{c.replace('_', ' ').capitalize()}: {col[len(c) + 1:]}"
    return col


# --------------------------------------------------------------------------
# 3. Main
# --------------------------------------------------------------------------
def main() -> None:
    today = pd.Timestamp(date.today())
    with psycopg.connect(**CONN) as conn:
        d = load(conn)

    att_start = d["att"].work_date.min()
    first_snapshot = (att_start + pd.Timedelta(days=MIN_HISTORY_DAYS)).normalize()
    # Build features once for every possible snapshot (up to the shortest horizon); labels vary by horizon.
    all_snaps = pd.date_range(first_snapshot, (today - pd.Timedelta(days=min(HORIZONS))).normalize(), freq=f"{SNAPSHOT_STEP_DAYS}D")
    if len(all_snaps) < 6:
        sys.exit(f"Not enough labelled history yet (only {len(all_snaps)} snapshots)")
    print(f"feature snapshots: {len(all_snaps)} from {all_snaps[0].date()} to {all_snaps[-1].date()}")
    feats = pd.concat([features_at(T, d) for T in all_snaps], ignore_index=True)

    def evaluate(train: pd.DataFrame, snaps: pd.DatetimeIndex, params: dict, seed: int = 42):
        """Time-based validation on the last 25% of snapshot dates. Returns metrics + best iteration."""
        cut = snaps[int(len(snaps) * 0.75)]
        tr, va = train[train.as_of < cut], train[train.as_of >= cut]
        if tr.label.sum() < 10 or va.label.sum() < 3:
            return None
        Xtr, cols = to_matrix(tr)
        Xva, _ = to_matrix(va, cols)
        pos_w = float((tr.label == 0).sum() / max(1, (tr.label == 1).sum()))
        full = dict(n_estimators=600, scale_pos_weight=pos_w, objective="binary:logistic", eval_metric="aucpr",
                    n_jobs=4, random_state=seed, **params)
        m = xgb.XGBClassifier(**full, early_stopping_rounds=50)
        m.fit(Xtr, tr.label, eval_set=[(Xva, va.label)], verbose=False)
        pva = m.predict_proba(Xva)[:, 1]
        k = max(1, int(len(va) * 0.10))
        top_idx = np.argsort(-pva)[:k]
        return dict(
            auc=float(roc_auc_score(va.label, pva)), ap=float(average_precision_score(va.label, pva)),
            prec_top10=float(va.label.values[top_idx].mean()),
            recall_top10=float(va.label.values[top_idx].sum() / max(1, va.label.sum())),
            best_iter=int(m.best_iteration or full["n_estimators"]), params=full, cols=cols,
        )

    # Search horizon x params; pick by AUC (AP as tie-break)
    best = None
    for H in HORIZONS:
        snaps = all_snaps[all_snaps <= today - pd.Timedelta(days=H)]
        train = feats[feats.as_of.isin(snaps)].copy()
        train["label"] = label_for(train, H)
        if train.label.sum() < 20:
            print(f"horizon {H}: only {int(train.label.sum())} positives, skipped")
            continue
        for gi, params in enumerate(PARAM_GRID):
            r = evaluate(train, snaps, params)
            if r is None:
                continue
            print(f"horizon {H:>3} grid {gi}: AUC={r['auc']:.3f} AP={r['ap']:.3f} p@10={r['prec_top10']:.2f} r@10={r['recall_top10']:.2f} iters={r['best_iter']}")
            key = (round(r["auc"], 3), r["ap"])
            if best is None or key > best["key"]:
                best = dict(key=key, H=H, gi=gi, train=train, snaps=snaps, **r)
    if best is None:
        sys.exit("Could not train: not enough resignations in any horizon window")
    H, train, snapshots = best["H"], best["train"], best["snaps"]
    auc, ap, prec_top10, recall_top10, best_iter = best["auc"], best["ap"], best["prec_top10"], best["recall_top10"], best["best_iter"]
    chosen = {k: v for k, v in best["params"].items() if k in PARAM_GRID[0]}
    print(f"chosen: horizon={H} params={chosen} AUC={auc:.3f} AP={ap:.3f} rows={len(train)} positives={int(train.label.sum())}")

    # Refit on everything, several seeds, average the scores
    Xall, cols = to_matrix(train)
    finals = []
    for seed in range(N_SEEDS):
        m = xgb.XGBClassifier(**{**best["params"], "n_estimators": max(60, best_iter + 30), "random_state": 100 + seed})
        m.fit(Xall, train.label, verbose=False)
        finals.append(m)

    # Score current employees as of today
    cur = features_at(today, d)
    Xcur, _ = to_matrix(cur, cols)
    p = np.mean([m.predict_proba(Xcur)[:, 1] for m in finals], axis=0)
    cur = cur.assign(prob=p)
    hi, mid = np.quantile(p, 0.90), np.quantile(p, 0.70)
    cur["band"] = np.where(p >= hi, "High", np.where(p >= mid, "Medium", "Low"))
    cur["score"] = (p * 100).round(1)

    # Explanations: average SHAP over the ensemble
    sv = None
    for m in finals:
        s = shap.TreeExplainer(m).shap_values(Xcur)
        if isinstance(s, list):
            s = s[1]
        sv = s if sv is None else sv + s
    sv = sv / len(finals)
    factors = []
    for i in range(len(cur)):
        order = np.argsort(-np.abs(sv[i]))[:TOP_FACTORS]
        items = []
        for j in order:
            col = cols[j]
            items.append({"feature": pretty(col), "value": (None if pd.isna(Xcur.iloc[i, j]) else round(float(Xcur.iloc[i, j]), 2)),
                          "impact": round(float(sv[i, j]), 4), "direction": "up" if sv[i, j] > 0 else "down"})
        factors.append(items)
    cur["factors"] = factors

    # Global importance (gain), averaged over the ensemble
    imp = pd.concat([pd.Series(m.get_booster().get_score(importance_type="gain")) for m in finals], axis=1).mean(axis=1)
    imp.index = [pretty(c) for c in imp.index]
    top_imp = [{"feature": k, "gain": round(float(v), 3)} for k, v in imp.sort_values(ascending=False).head(15).items()]
    HORIZON_DAYS = H
    notes = (f"attendance from {att_start.date()}, leave from {d['leave'].from_date.min().date()}; "
             f"chose horizon {H}d, grid {best['gi']} {chosen}, {N_SEEDS}-seed ensemble, snapshots every {SNAPSHOT_STEP_DAYS}d")

    # Write back
    with psycopg.connect(**CONN) as conn, conn.cursor() as cur_:
        cur_.execute(
            """insert into public.attrition_model_runs
               (as_of, model_version, horizon_days, train_rows, train_positives, snapshots, val_auc, val_avg_precision,
                val_precision_top10, val_recall_top10, feature_importance, employees_scored, high_count, medium_count, notes)
               values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning id""",
            (today.date(), MODEL_VERSION, HORIZON_DAYS, int(len(train)), int(train.label.sum()), int(len(snapshots)), auc, ap,
             prec_top10, recall_top10, json.dumps(top_imp), int(len(cur)), int((cur.band == "High").sum()),
             int((cur.band == "Medium").sum()), notes),
        )
        run_id = cur_.fetchone()[0]
        cur_.execute("delete from public.attrition_risk where as_of = %s", (today.date(),))
        rows = [
            (today.date(), r.employee_number, float(r.prob), float(r.score), r.band, json.dumps(r.factors), run_id,
             json.dumps({k: (None if pd.isna(v) else (float(v) if isinstance(v, (int, float, np.floating, np.integer)) else str(v)))
                         for k, v in r._asdict().items() if k not in ("Index", "prob", "score", "band", "factors", "as_of", "label", "employee_number", "exit_date")}))
            for r in cur.itertuples()
        ]
        cur_.executemany(
            """insert into public.attrition_risk (as_of, employee_number, probability, risk_score, risk_band, top_factors, run_id, features)
               values (%s,%s,%s,%s,%s,%s,%s,%s)""",
            rows,
        )
        conn.commit()
    print(f"wrote {len(rows)} risk rows (run {run_id}); High={int((cur.band=='High').sum())}, Medium={int((cur.band=='Medium').sum())}")


if __name__ == "__main__":
    main()
