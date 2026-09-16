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

HORIZON_DAYS = 60          # label: resigned within this many days after the snapshot
SNAPSHOT_STEP_DAYS = 7     # one training snapshot per week
MIN_HISTORY_DAYS = 30      # need this much attendance history before the first snapshot
MODEL_VERSION = "xgb-v1"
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

    # Penalties / regularisation requests
    pen30 = window(d["pen"], "penalty_date", T, 30)
    f["penalty_lop_days_30"] = f.employee_number.map(pen30.groupby("employee_number").lop_days.sum())
    reg30 = window(d["reg"], "request_date", T, 30)
    f["regularisation_requests_30"] = f.employee_number.map(reg30.groupby("employee_number").size())

    # Label
    ex = active.set_index("employee_number").exit_date
    f["label"] = f.employee_number.map(ex).between(T + pd.Timedelta(days=1), T + pd.Timedelta(days=HORIZON_DAYS)).astype(int).values
    return f


CATEGORICAL = ["department", "sub_department", "job_title", "worker_type", "time_type", "location", "band", "pay_grade",
               "notice_period", "shift_policy", "weekly_off_policy"]
DROP = ["employee_number", "reporting_to", "as_of", "label"]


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
    last_labelled = (today - pd.Timedelta(days=HORIZON_DAYS)).normalize()
    snapshots = pd.date_range(first_snapshot, last_labelled, freq=f"{SNAPSHOT_STEP_DAYS}D")
    if len(snapshots) < 4:
        sys.exit(f"Not enough labelled history yet (only {len(snapshots)} snapshots)")
    print(f"training snapshots: {len(snapshots)} from {snapshots[0].date()} to {snapshots[-1].date()}")

    frames = [features_at(T, d) for T in snapshots]
    train = pd.concat(frames, ignore_index=True)
    print(f"training rows: {len(train)}, positives: {int(train.label.sum())}")
    if train.label.sum() < 20:
        sys.exit("Too few resignations in the labelled window to train")

    # Time-based validation: last 25% of snapshot dates
    cut = snapshots[int(len(snapshots) * 0.75)]
    tr, va = train[train.as_of < cut], train[train.as_of >= cut]
    Xtr, cols = to_matrix(tr)
    Xva, _ = to_matrix(va, cols)
    pos_w = float((tr.label == 0).sum() / max(1, (tr.label == 1).sum()))
    params = dict(n_estimators=400, max_depth=4, learning_rate=0.04, subsample=0.8, colsample_bytree=0.7,
                  min_child_weight=5, reg_lambda=2.0, gamma=0.1, scale_pos_weight=pos_w,
                  objective="binary:logistic", eval_metric="aucpr", n_jobs=4, random_state=42)
    model = xgb.XGBClassifier(**params, early_stopping_rounds=40)
    model.fit(Xtr, tr.label, eval_set=[(Xva, va.label)], verbose=False)
    pva = model.predict_proba(Xva)[:, 1]
    auc = float(roc_auc_score(va.label, pva)) if va.label.nunique() > 1 else None
    ap = float(average_precision_score(va.label, pva)) if va.label.nunique() > 1 else None
    # precision among the top 10% highest-risk in validation
    k = max(1, int(len(va) * 0.10))
    top_idx = np.argsort(-pva)[:k]
    prec_top10 = float(va.label.values[top_idx].mean())
    recall_top10 = float(va.label.values[top_idx].sum() / max(1, va.label.sum()))
    best_iter = int(model.best_iteration or params["n_estimators"])
    print(f"validation AUC={auc}, AP={ap}, precision@top10%={prec_top10:.2f}, recall@top10%={recall_top10:.2f}, iters={best_iter}")

    # Refit on everything with the tuned number of trees
    Xall, cols = to_matrix(train)
    final = xgb.XGBClassifier(**{**params, "n_estimators": max(50, best_iter + 20)})
    final.fit(Xall, train.label, verbose=False)

    # Score current employees as of today
    cur = features_at(today, d)
    Xcur, _ = to_matrix(cur, cols)
    p = final.predict_proba(Xcur)[:, 1]
    cur = cur.assign(prob=p)
    hi, mid = np.quantile(p, 0.90), np.quantile(p, 0.70)
    cur["band"] = np.where(p >= hi, "High", np.where(p >= mid, "Medium", "Low"))
    cur["score"] = (p * 100).round(1)

    explainer = shap.TreeExplainer(final)
    sv = explainer.shap_values(Xcur)
    if isinstance(sv, list):
        sv = sv[1]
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

    # Global importance (gain)
    imp = pd.Series(final.get_booster().get_score(importance_type="gain"))
    imp.index = [pretty(c) for c in imp.index]
    top_imp = [{"feature": k, "gain": round(float(v), 3)} for k, v in imp.sort_values(ascending=False).head(15).items()]

    # Write back
    with psycopg.connect(**CONN) as conn, conn.cursor() as cur_:
        cur_.execute(
            """insert into public.attrition_model_runs
               (as_of, model_version, horizon_days, train_rows, train_positives, snapshots, val_auc, val_avg_precision,
                val_precision_top10, val_recall_top10, feature_importance, employees_scored, high_count, medium_count, notes)
               values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning id""",
            (today.date(), MODEL_VERSION, HORIZON_DAYS, int(len(train)), int(train.label.sum()), int(len(snapshots)), auc, ap,
             prec_top10, recall_top10, json.dumps(top_imp), int(len(cur)), int((cur.band == "High").sum()),
             int((cur.band == "Medium").sum()),
             f"attendance from {att_start.date()}, leave from {d['leave'].from_date.min().date()}"),
        )
        run_id = cur_.fetchone()[0]
        cur_.execute("delete from public.attrition_risk where as_of = %s", (today.date(),))
        rows = [
            (today.date(), r.employee_number, float(r.prob), float(r.score), r.band, json.dumps(r.factors), run_id,
             json.dumps({k: (None if pd.isna(v) else (float(v) if isinstance(v, (int, float, np.floating, np.integer)) else str(v)))
                         for k, v in r._asdict().items() if k not in ("Index", "prob", "score", "band", "factors", "as_of", "label", "employee_number")}))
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
