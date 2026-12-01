-- ZELFX Nursly: database update 5 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- Invite links: the sign-in code goes to the invited email (no email box), only invited people
-- can sign in, and an invite sent to someone who already has an account is accepted when they sign in.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.


-- The full email of a pending invite, for its own invite page. Whoever has the link was sent it
-- at that address, so showing it there tells them nothing new. Nothing for a used or old link.
create or replace function public.invitation_email(p_token text) returns text
language sql stable security definer set search_path = public as $$
  select i.email from public.invitations i
   where i.token = p_token and i.status = 'pending' and i.expires_at > now() and i.email is not null
$$;
revoke all on function public.invitation_email(text) from public;
grant execute on function public.invitation_email(text) to anon, authenticated;

-- Before sending a sign-in code: is this email (or mobile) someone the care team knows?
-- True for an existing account or a pending invite. Anyone else is told to ask for an invite,
-- instead of getting an empty account.
create or replace function public.can_sign_in(p_email text default null, p_phone text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(trim(p_email), '') is not null then
      exists (select 1 from public.profiles p where lower(p.email) = lower(trim(p_email)))
      or exists (select 1 from auth.users u where lower(u.email) = lower(trim(p_email)))
      or exists (select 1 from public.invitations i where lower(i.email) = lower(trim(p_email))
                   and i.status = 'pending' and i.expires_at > now())
    when public.normalize_phone(p_phone) is not null then
      exists (select 1 from public.profiles p where public.normalize_phone(p.phone) = public.normalize_phone(p_phone))
      or exists (select 1 from auth.users u where public.normalize_phone(u.phone) = public.normalize_phone(p_phone))
      or exists (select 1 from public.invitations i where public.normalize_phone(i.phone) = public.normalize_phone(p_phone)
                   and i.status = 'pending' and i.expires_at > now())
    else false
  end
$$;
revoke all on function public.can_sign_in(text, text) from public;
grant execute on function public.can_sign_in(text, text) to anon, authenticated;

-- After sign-in: accept pending invites for this person's email or mobile that were sent after
-- their account already existed (a family member invited for a second parent, or someone who
-- tried to sign in before being invited). A family invite links the client. A staff invite
-- sets the role only on an account that has never been used for anything: a family account
-- with no client linked. Returns how many invites were accepted.
create or replace function public.claim_invitations() returns int
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  u auth.users;
  inv public.invitations;
  n int := 0;
begin
  if auth.uid() is null then return 0; end if;
  perform public.create_profile_for(auth.uid());
  select * into me from public.profiles where id = auth.uid();
  select * into u from auth.users where id = auth.uid();
  if me.id is null or u.id is null then return 0; end if;

  for inv in
    select * from public.invitations i
     where i.status = 'pending' and i.expires_at > now()
       and ((nullif(u.email, '') is not null and lower(i.email) = lower(u.email))
         or (nullif(u.phone, '') is not null and public.normalize_phone(i.phone) = public.normalize_phone(u.phone)))
     order by i.created_at
  loop
    if inv.role = 'family' then
      if me.role <> 'family' then continue; end if;
      if inv.client_id is not null then
        insert into public.family_links (client_id, family_member_id, is_billing_contact)
        values (inv.client_id, me.id, inv.is_billing_contact) on conflict do nothing;
      end if;
    elsif me.role <> inv.role then
      -- Never change the role of an account that is in use.
      if me.role <> 'family' or exists (select 1 from public.family_links where family_member_id = me.id) then continue; end if;
      update public.profiles set role = inv.role where id = me.id;
      me.role := inv.role;
    end if;
    update public.profiles set full_name = inv.full_name where id = me.id and coalesce(full_name, '') = '';
    update public.invitations set status = 'accepted', accepted_by = me.id, accepted_at = now() where id = inv.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.claim_invitations() from public, anon;
grant execute on function public.claim_invitations() to authenticated;

select 'Update 5 finished.' as result;
