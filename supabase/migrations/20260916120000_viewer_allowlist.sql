-- =====================================================================
-- Passwordless viewers.
--   * Admins (e-mail + password) add viewer e-mails on the Users page.
--   * A viewer opens the site, types their e-mail, and the app signs them in
--     anonymously (Supabase "anonymous sign-ins", enable in Auth settings)
--     then calls claim_viewer_access(email) which grants the viewer role if
--     the e-mail is on the allowlist.
-- Run in the Supabase SQL editor after the initial migration. Idempotent.
-- =====================================================================

alter table public.app_users add column if not exists email text;
alter table public.app_users add column if not exists last_seen_at timestamptz;

create table if not exists public.viewer_allowlist (
  email                text primary key,              -- stored lower-case
  allowed_departments  text[] null,                   -- null = all
  added_by             uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now()
);
alter table public.viewer_allowlist enable row level security;
drop policy if exists viewer_allowlist_admin on public.viewer_allowlist;
create policy viewer_allowlist_admin on public.viewer_allowlist
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.viewer_allowlist to authenticated;

-- Profile: e-mail now comes from app_users for anonymous viewers
create or replace function public.get_my_profile()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'email', coalesce((select email from public.app_users where user_id = auth.uid()),
                      (select email from auth.users where id = auth.uid())),
    'role', (select role from public.app_users where user_id = auth.uid()),
    'allowed_departments', (select allowed_departments from public.app_users where user_id = auth.uid()),
    'is_anonymous', coalesce((select is_anonymous from auth.users where id = auth.uid()), false)
  );
$$;

-- Called by the app right after an anonymous sign-in.
create or replace function public.claim_viewer_access(p_email text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  v_al    public.viewer_allowlist%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into v_al from public.viewer_allowlist where email = v_email;
  if not found then
    raise exception 'This e-mail has not been given access. Ask an admin to add it on the Users page.'
      using errcode = '42501';
  end if;

  insert into public.app_users (user_id, role, allowed_departments, email, last_seen_at)
  values (auth.uid(), 'viewer', v_al.allowed_departments, v_email, now())
  on conflict (user_id) do update
    set allowed_departments = excluded.allowed_departments,
        email = excluded.email,
        last_seen_at = now()
    where public.app_users.role <> 'admin';   -- never downgrade an admin

  return public.get_my_profile();
end;
$$;

-- Heartbeat so "last seen" stays meaningful
create or replace function public.touch_last_seen()
returns void
language sql security definer
set search_path = public
as $$
  update public.app_users set last_seen_at = now() where user_id = auth.uid();
$$;

-- Admin: add / update a viewer e-mail (no account needed)
create or replace function public.upsert_viewer(p_email text, p_allowed_departments text[] default null)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage viewers' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Invalid e-mail address';
  end if;
  insert into public.viewer_allowlist (email, allowed_departments, added_by)
  values (v_email, p_allowed_departments, auth.uid())
  on conflict (email) do update set allowed_departments = excluded.allowed_departments;
  -- push department changes to sessions that already claimed this e-mail
  update public.app_users set allowed_departments = p_allowed_departments
   where email = v_email and role = 'viewer';
  return jsonb_build_object('email', v_email, 'allowed_departments', p_allowed_departments);
end;
$$;

-- Admin: remove a viewer (also revokes any sessions that claimed it)
create or replace function public.remove_viewer(p_email text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage viewers' using errcode = '42501';
  end if;
  delete from public.app_users where email = lower(trim(p_email)) and role = 'viewer';
  delete from public.viewer_allowlist where email = lower(trim(p_email));
end;
$$;

-- Users page data: admins + viewer allowlist with claim status
create or replace function public.list_app_users()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when public.is_admin() then jsonb_build_object(
    'admins', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id, 'email', coalesce(u.email, a.email),
        'last_sign_in_at', u.last_sign_in_at) order by coalesce(u.email, a.email))
      from public.app_users a join auth.users u on u.id = a.user_id
      where a.role = 'admin'), '[]'::jsonb),
    'viewers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'email', v.email,
        'allowed_departments', v.allowed_departments,
        'created_at', v.created_at,
        'sessions', (select count(*) from public.app_users a where a.email = v.email and a.role = 'viewer'),
        'last_seen_at', (select max(a.last_seen_at) from public.app_users a where a.email = v.email)
      ) order by v.email)
      from public.viewer_allowlist v), '[]'::jsonb),
    -- password accounts that exist but have no role yet (legacy sign-ups)
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', u.id, 'email', u.email) order by u.email)
      from auth.users u
      left join public.app_users a on a.user_id = u.id
      where a.user_id is null and u.email is not null and coalesce(u.is_anonymous, false) = false), '[]'::jsonb)
  ) else null end;
$$;

grant execute on function public.claim_viewer_access(text), public.touch_last_seen(),
  public.upsert_viewer(text, text[]), public.remove_viewer(text), public.list_app_users(),
  public.get_my_profile()
to authenticated;

-- Seed the two admins' e-mails on their rows (cosmetic)
update public.app_users a set email = u.email
from auth.users u where u.id = a.user_id and a.email is null;
