-- Invite links and who may sign in.
begin;

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function pg_temp.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function pg_temp.act_as_system() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

-- Owner and a client.
insert into public.invitations (role, full_name, email) values ('admin', 'Owner', 'owner@example.com');
insert into auth.users (id, email) values ('b0000000-0000-0000-0000-000000000001', 'owner@example.com');
insert into public.clients (id, full_name, status) values ('c1000000-0000-0000-0000-000000000001', 'Mary', 'draft');
insert into public.clients (id, full_name, status) values ('c1000000-0000-0000-0000-000000000002', 'Joseph', 'draft');

insert into public.invitations (role, full_name, email, token) values ('nurse', 'Anu', 'Anu@Example.com', 'tok-nurse');
insert into public.invitations (role, full_name, email, token, status) values ('nurse', 'Old', 'old@example.com', 'tok-used', 'accepted');

select pg_temp.act_as_anon();
select pg_temp.expect(public.invitation_email('tok-nurse') = 'Anu@Example.com', 'invite page gets the invited email');
select pg_temp.expect(public.invitation_email('tok-used') is null, 'a used invite gives no email');
select pg_temp.expect(public.invitation_email('nope') is null, 'a wrong link gives no email');
select pg_temp.expect(public.can_sign_in('anu@example.com'), 'an invited email may sign in (any letter case)');
select pg_temp.expect(public.can_sign_in('owner@example.com'), 'an existing account may sign in');
select pg_temp.expect(not public.can_sign_in('stranger@example.com'), 'an unknown email may not sign in');
select pg_temp.expect(not public.can_sign_in('', ''), 'nothing typed may not sign in');

-- Someone signs in with an uninvited email anyway (for example straight through the API): empty family account.
select pg_temp.act_as_system();
insert into auth.users (id, email) values ('b0000000-0000-0000-0000-000000000002', 'late@example.com');
select pg_temp.expect((select role from public.profiles where id = 'b0000000-0000-0000-0000-000000000002') = 'family', 'uninvited sign-up gets an empty family account');
-- Then the admin invites that email as a nurse, and they sign in again.
insert into public.invitations (role, full_name, email) values ('nurse', 'Late Nurse', 'late@example.com');
select pg_temp.act_as('b0000000-0000-0000-0000-000000000002');
select pg_temp.expect(public.claim_invitations() = 1, 'signing in again accepts the new invite');
select pg_temp.act_as_system();
select pg_temp.expect((select role from public.profiles where id = 'b0000000-0000-0000-0000-000000000002') = 'nurse', 'the unused account becomes a nurse');
select pg_temp.expect((select full_name from public.profiles where id = 'b0000000-0000-0000-0000-000000000002') = 'Late Nurse', 'and gets the invited name');

-- A family member already linked to Mary is invited for Joseph too.
insert into public.invitations (role, full_name, email, client_id) values ('family', 'Son', 'son@example.com', 'c1000000-0000-0000-0000-000000000001');
insert into auth.users (id, email) values ('b0000000-0000-0000-0000-000000000003', 'son@example.com');
select pg_temp.expect(exists (select 1 from public.family_links where family_member_id = 'b0000000-0000-0000-0000-000000000003' and client_id = 'c1000000-0000-0000-0000-000000000001'), 'invited family member is linked to the first parent');
insert into public.invitations (role, full_name, email, client_id) values ('family', 'Son', 'son@example.com', 'c1000000-0000-0000-0000-000000000002');
-- And as an admin, which must NOT change the role of an account in use.
insert into public.invitations (role, full_name, email, token) values ('admin', 'Son', 'son@example.com', 'tok-escalate');
select pg_temp.act_as('b0000000-0000-0000-0000-000000000003');
select pg_temp.expect(public.claim_invitations() = 1, 'only the family invite is accepted');
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.family_links where family_member_id = 'b0000000-0000-0000-0000-000000000003' and client_id = 'c1000000-0000-0000-0000-000000000002'), 'the second parent is linked');
select pg_temp.expect((select role from public.profiles where id = 'b0000000-0000-0000-0000-000000000003') = 'family', 'an account in use keeps its role');
select pg_temp.expect((select status from public.invitations where token = 'tok-escalate') = 'pending', 'the staff invite stays pending');

-- Anonymous callers can't claim.
select pg_temp.act_as_anon();
do $$ begin
  perform public.claim_invitations();
  raise exception 'FAILED: anon could claim invites';
exception when insufficient_privilege then raise notice 'ok - anonymous callers cannot claim invites';
end $$;

rollback;
