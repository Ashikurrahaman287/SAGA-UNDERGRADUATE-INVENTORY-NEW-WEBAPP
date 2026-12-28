begin;
select plan(42);

-- All eleven approved users must already exist in Supabase Auth. The unapproved test
-- identity is created manually in the isolated test project, never by SQL.
do $$
declare
  missing_email text;
begin
  select approved.email into missing_email
  from (values
    ('ashik@undergraduatehub.com'),
    ('ashikweb3.o@gmail.com'),
    ('jannat@undergraduatehub.com'),
    ('janant@undergraduatehub.com'),
    ('nishuthetomlover@gmail.com'),
    ('rider@undergraduatehub.com'),
    ('rider@saga.local'),
    ('rider@spudblocks.com'),
    ('mod@undergraduatehub.com'),
    ('mod@spudblocks.com'),
    ('moderator@saga.local')
  ) as approved(email)
  where not exists (
    select 1 from auth.users u
    where lower(regexp_replace(u.email, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = approved.email
  )
  limit 1;

  if missing_email is not null then
    raise exception 'Missing approved Auth user: %. Create it through Supabase Authentication before running this test.', missing_email;
  end if;

  if not exists (
    select 1
    from auth.users u
    where public.authorized_role_for_email(u.email) is null
      and not exists (select 1 from public.memberships m where m.user_id = u.id)
  ) then
    raise exception 'Create one controlled, unapproved Auth identity with no memberships through Supabase Authentication before running this test.';
  end if;
end;
$$;

select set_config('saga_test.org', gen_random_uuid()::text, true);
select set_config('saga_test.admin_ashik', (select id::text from auth.users where lower(btrim(email)) = 'ashik@undergraduatehub.com'), true);
select set_config('saga_test.admin_ashik_legacy', (select id::text from auth.users where lower(btrim(email)) = 'ashikweb3.o@gmail.com'), true);
select set_config('saga_test.admin_jannat', (select id::text from auth.users where lower(btrim(email)) = 'jannat@undergraduatehub.com'), true);
select set_config('saga_test.admin_janant_legacy', (select id::text from auth.users where lower(btrim(email)) = 'janant@undergraduatehub.com'), true);
select set_config('saga_test.admin_nishu', (select id::text from auth.users where lower(btrim(email)) = 'nishuthetomlover@gmail.com'), true);
select set_config('saga_test.rider', (select id::text from auth.users where lower(btrim(email)) = 'rider@undergraduatehub.com'), true);
select set_config('saga_test.rider_saga_legacy', (select id::text from auth.users where lower(btrim(email)) = 'rider@saga.local'), true);
select set_config('saga_test.rider_spudblocks_legacy', (select id::text from auth.users where lower(btrim(email)) = 'rider@spudblocks.com'), true);
select set_config('saga_test.mod_hub', (select id::text from auth.users where lower(btrim(email)) = 'mod@undergraduatehub.com'), true);
select set_config('saga_test.mod_spud', (select id::text from auth.users where lower(btrim(email)) = 'mod@spudblocks.com'), true);
select set_config('saga_test.mod_saga_legacy', (select id::text from auth.users where lower(btrim(email)) = 'moderator@saga.local'), true);
select set_config('saga_test.unapproved', (
  select u.id::text from auth.users u
  where public.authorized_role_for_email(u.email) is null
    and not exists (select 1 from public.memberships m where m.user_id = u.id)
  order by u.created_at desc limit 1
), true);

insert into public.organizations (id, name, slug)
values (
  current_setting('saga_test.org')::uuid,
  'Authorized membership guard test',
  'auth-role-guard-' || replace(current_setting('saga_test.org'), '-', '')
);

select is(public.authorized_role_for_email('ashik@undergraduatehub.com')::text, 'admin', 'Ashik is mapped to Admin');
select is(public.authorized_role_for_email('ashikweb3.o@gmail.com')::text, 'admin', 'Ashik legacy address is mapped to Admin');
select is(public.authorized_role_for_email('jannat@undergraduatehub.com')::text, 'admin', 'Jannat is mapped to Admin');
select is(public.authorized_role_for_email('janant@undergraduatehub.com')::text, 'admin', 'Jannat legacy address is mapped to Admin');
select is(public.authorized_role_for_email('nishuthetomlover@gmail.com')::text, 'admin', 'Nishu is mapped to Admin');
select is(public.authorized_role_for_email('rider@undergraduatehub.com')::text, 'rider', 'Rider identity is mapped to Rider');
select is(public.authorized_role_for_email('rider@saga.local')::text, 'rider', 'Rider legacy local address is mapped to Rider');
select is(public.authorized_role_for_email('rider@spudblocks.com')::text, 'rider', 'Rider Spudblocks address is mapped to Rider');
select is(public.authorized_role_for_email('mod@undergraduatehub.com')::text, 'moderator', 'Undergraduate Hub moderator is mapped to Moderator');
select is(public.authorized_role_for_email('mod@spudblocks.com')::text, 'moderator', 'Spudblocks moderator is mapped to Moderator');
select is(public.authorized_role_for_email('moderator@saga.local')::text, 'moderator', 'Moderator legacy local address is mapped to Moderator');
select is(public.authorized_role_for_email(E'  MOD@UNDERGRADUATEHUB.COM\t')::text, 'moderator', 'Email comparison trims whitespace and ignores case');
select is(public.authorized_role_for_email('unknown@example.invalid')::text, null, 'Unlisted email has no approved role');

select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik'), 'admin'
), 'Approved Admin identity may receive Admin');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik_legacy'), 'admin'
), 'Approved Ashik legacy identity may receive Admin');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_jannat'), 'admin'
), 'Second approved Admin identity may receive Admin');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_janant_legacy'), 'admin'
), 'Approved Jannat legacy identity may receive Admin');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_nishu'), 'admin'
), 'Third approved Admin identity may receive Admin');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.rider'), 'rider'
), 'Approved Rider identity may receive Rider');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.rider_saga_legacy'), 'rider'
), 'Approved Rider legacy local identity may receive Rider');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.rider_spudblocks_legacy'), 'rider'
), 'Approved Rider Spudblocks identity may receive Rider');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.mod_hub'), 'moderator'
), 'Approved Hub identity may receive Moderator');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.mod_spud'), 'moderator'
), 'Approved Spudblocks identity may receive Moderator');
select lives_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, %L::public.app_role)',
  current_setting('saga_test.org'), current_setting('saga_test.mod_saga_legacy'), 'moderator'
), 'Approved Moderator legacy local identity may receive Moderator');

select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''rider'')',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik')
), '23514', 'Membership role does not match the approved Auth email role', 'Approved Admin cannot receive Rider');
select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''admin'')',
  current_setting('saga_test.org'), current_setting('saga_test.rider')
), '23514', 'Membership role does not match the approved Auth email role', 'Approved Rider cannot receive Admin');
select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''admin'')',
  current_setting('saga_test.org'), current_setting('saga_test.mod_hub')
), '23514', 'Membership role does not match the approved Auth email role', 'Approved Moderator cannot receive Admin');

select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''admin'')',
  current_setting('saga_test.org'), current_setting('saga_test.unapproved')
), '23514', 'Membership email is not approved for SAGA access', 'Unapproved email cannot receive Admin');
select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''moderator'')',
  current_setting('saga_test.org'), current_setting('saga_test.unapproved')
), '23514', 'Membership email is not approved for SAGA access', 'Unapproved email cannot receive Moderator');
select throws_ok(format(
  'insert into public.memberships (organization_id, user_id, role) values (%L::uuid, %L::uuid, ''rider'')',
  current_setting('saga_test.org'), current_setting('saga_test.unapproved')
), '23514', 'Membership email is not approved for SAGA access', 'Unapproved email cannot receive Rider');

select throws_ok(format(
  'update public.memberships set user_id = %L::uuid where organization_id = %L::uuid and user_id = %L::uuid',
  current_setting('saga_test.unapproved'), current_setting('saga_test.org'), current_setting('saga_test.admin_ashik')
), '23514', 'Membership email is not approved for SAGA access', 'Changing membership user_id to an unapproved identity is rejected');
select throws_ok(format(
  'update public.memberships set role = ''rider'' where organization_id = %L::uuid and user_id = %L::uuid',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik')
), '23514', 'Membership role does not match the approved Auth email role', 'Changing an approved Admin role is rejected');
select throws_ok(format(
  'update auth.users set email = %L where id = %L::uuid',
  'no-longer-approved@example.invalid', current_setting('saga_test.admin_ashik')
), '23514', 'Auth email change would invalidate an existing SAGA membership', 'Changing a linked Auth email cannot invalidate its membership authorization');

select lives_ok(format(
  'update public.memberships set is_active = false where organization_id = %L::uuid and user_id = %L::uuid',
  current_setting('saga_test.org'), current_setting('saga_test.rider')
), 'Approved Rider membership may be deactivated');
select lives_ok(format(
  'update public.memberships set is_active = true where organization_id = %L::uuid and user_id = %L::uuid',
  current_setting('saga_test.org'), current_setting('saga_test.rider')
), 'Reactivation rechecks and accepts the matching approved role');
select is((
  select count(*)::integer from public.memberships
  where organization_id = current_setting('saga_test.org')::uuid
    and user_id = current_setting('saga_test.unapproved')::uuid
), 0, 'Rejected attempts leave no unauthorized membership row');

select ok(
  not has_function_privilege('anon', 'public.authorized_role_for_email(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.authorized_role_for_email(text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.authorized_role_for_email(text)', 'EXECUTE'),
  'Email-role mapping is not exposed as an RPC'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'public.memberships'::regclass
      and t.tgname = 'memberships_admin_safety'
      and not t.tgisinternal
      and p.proname = 'enforce_membership_admin_safety'
      and p.prosecdef
      and p.proconfig @> array['search_path=pg_catalog']
  ),
  'Existing membership trigger enforces the guard with a restricted definer search_path'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid = t.tgfoid
    where t.tgrelid = 'auth.users'::regclass
      and t.tgname = 'auth_users_membership_role_guard'
      and not t.tgisinternal
      and p.proname = 'enforce_auth_email_membership_role'
      and p.prosecdef
      and p.proconfig @> array['search_path=pg_catalog']
  ),
  'Auth email changes cannot invalidate an existing membership'
);
select ok(
  not has_table_privilege('anon', 'public.memberships', 'INSERT')
  and not has_table_privilege('authenticated', 'public.memberships', 'INSERT')
  and not has_table_privilege('authenticated', 'public.memberships', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.memberships', 'DELETE')
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'memberships'
      and cmd in ('INSERT', 'UPDATE', 'ALL')
  ),
  'Direct membership writes remain unavailable to application roles'
);

select throws_ok(format(
  'select public.admin_create_membership(%L::uuid, %L::uuid, %L::uuid, ''admin'', %L)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik'), current_setting('saga_test.unapproved'), 'auth-role-guard-test'
), '23514', 'Membership email is not approved for SAGA access', 'Service-role membership creation RPC cannot add an unapproved identity');
select throws_ok(format(
  'select public.admin_update_membership(%L::uuid, %L::uuid, (select id from public.memberships where organization_id = %L::uuid and user_id = %L::uuid), ''admin'', null, null, %L)',
  current_setting('saga_test.org'), current_setting('saga_test.admin_ashik'), current_setting('saga_test.org'), current_setting('saga_test.mod_hub'), 'auth-role-guard-test'
), '23514', 'Membership role does not match the approved Auth email role', 'Service-role membership update RPC cannot escalate an approved Moderator');

select * from finish();
rollback;