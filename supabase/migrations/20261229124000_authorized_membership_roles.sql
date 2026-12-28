-- Keep the database email-to-role mapping aligned with api/lib/auth/otp-policy.ts.
-- The membership trigger below is the enforcement point for direct writes and RPCs.
create or replace function public.authorized_role_for_email(p_email text)
returns public.app_role
language sql
immutable
strict
set search_path = pg_catalog
as $$
  select case lower(regexp_replace(p_email, '^[[:space:]]+|[[:space:]]+$', '', 'g'))
    when 'ashik@undergraduatehub.com' then 'admin'::public.app_role
    when 'ashikweb3.o@gmail.com' then 'admin'::public.app_role
    when 'jannat@undergraduatehub.com' then 'admin'::public.app_role
    when 'janant@undergraduatehub.com' then 'admin'::public.app_role
    when 'nishuthetomlover@gmail.com' then 'admin'::public.app_role
    when 'rider@undergraduatehub.com' then 'rider'::public.app_role
    when 'rider@saga.local' then 'rider'::public.app_role
    when 'rider@spudblocks.com' then 'rider'::public.app_role
    when 'mod@undergraduatehub.com' then 'moderator'::public.app_role
    when 'mod@spudblocks.com' then 'moderator'::public.app_role
    when 'moderator@saga.local' then 'moderator'::public.app_role
    else null::public.app_role
  end;
$$;

revoke all on function public.authorized_role_for_email(text)
  from public, anon, authenticated, service_role;

-- Prevent a linked Auth identity from changing to an email that would make an
-- existing membership unauthorized or role-incompatible.
create or replace function public.enforce_auth_email_membership_role()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if new.email is distinct from old.email and exists (
    select 1
    from public.memberships m
    where m.user_id = old.id
      and public.authorized_role_for_email(new.email) is distinct from m.role
  ) then
    raise exception using
      errcode = '23514',
      message = 'Auth email change would invalidate an existing SAGA membership';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_auth_email_membership_role()
  from public, anon, authenticated, service_role;

drop trigger if exists auth_users_membership_role_guard on auth.users;
create trigger auth_users_membership_role_guard
before update of email on auth.users
for each row execute function public.enforce_auth_email_membership_role();

-- Serialize the preflight with membership writes so no row can enter between
-- checking existing data and replacing the enforcement function.
lock table public.memberships in share row exclusive mode;

do $$
declare
  invalid_memberships bigint;
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where t.tgrelid = 'public.memberships'::regclass
      and t.tgname = 'memberships_admin_safety'
      and not t.tgisinternal
      and n.nspname = 'public'
      and p.proname = 'enforce_membership_admin_safety'
  ) then
    raise exception 'Expected memberships_admin_safety trigger/function is missing; migration aborted';
  end if;

  select count(*) into invalid_memberships
  from public.memberships m
  left join auth.users u on u.id = m.user_id
  where public.authorized_role_for_email(u.email) is distinct from m.role;

  if invalid_memberships > 0 then
    raise exception 'Migration aborted: % existing memberships have an unapproved or mismatched Auth email; review them before retrying', invalid_memberships;
  end if;
end;
$$;

-- Migration 026 granted DML on every public table after migration 025 revoked
-- it. RLS still denies direct writes, but restore the intended table privilege
-- boundary while preserving SELECT for organization-scoped membership reads.
revoke insert, update, delete on public.memberships from public, anon, authenticated;

-- Reuse the existing trigger and retain its self-lockout / last-Admin checks.
-- auth.users is queried rather than profile fields or JWT/user metadata.
create or replace function public.enforce_membership_admin_safety()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  remaining_admins integer;
  authorized_role public.app_role;
begin
  select public.authorized_role_for_email(u.email)
    into authorized_role
  from auth.users u
  where u.id = new.user_id;

  if authorized_role is null then
    raise exception using
      errcode = '23514',
      message = 'Membership email is not approved for SAGA access';
  end if;

  if new.role is distinct from authorized_role then
    raise exception using
      errcode = '23514',
      message = 'Membership role does not match the approved Auth email role';
  end if;

  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.user_id is distinct from old.user_id then
      raise exception 'Membership ownership cannot be changed';
    end if;
    if new.role is distinct from old.role or new.is_active is distinct from old.is_active then
      if auth.uid() is not null and not public.is_admin(old.organization_id) then
        raise exception 'Only an organization admin may change membership access';
      end if;
      if auth.uid() = old.user_id and (new.role is distinct from old.role or (old.is_active and not new.is_active)) then
        raise exception 'Admins cannot demote or deactivate their own account';
      end if;
      if old.role = 'admin' and old.is_active and (new.role <> 'admin' or not new.is_active) then
        select count(*) into remaining_admins
        from public.memberships m
        where m.organization_id = old.organization_id
          and m.role = 'admin'
          and m.is_active
          and m.id <> old.id;
        if remaining_admins = 0 then
          raise exception 'The organization must retain one active Admin';
        end if;
      end if;
    end if;
    if new.role <> 'rider' or not new.is_active then new.rider_eligible := false; end if;
    return new;
  end if;

  if new.rider_eligible and (new.role <> 'rider' or not new.is_active) then
    raise exception 'Only active Riders can be eligible for delivery assignment';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_membership_admin_safety()
  from public, anon, authenticated, service_role;