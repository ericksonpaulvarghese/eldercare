-- A person who signed in before the database was set up (or before a reset) has a login but no
-- profile, and was sent back to the sign-in page in a loop. ensure_profile() creates the missing
-- profile on the next sign-in, with the same invitation matching as handle_new_user().

create or replace function public.create_profile_for(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  u auth.users;
  inv public.invitations;
begin
  if exists (select 1 from public.profiles where id = p_user) then return; end if;
  select * into u from auth.users where id = p_user;
  if u.id is null then return; end if;

  select * into inv from public.invitations i
   where i.status = 'pending' and i.expires_at > now()
     and ((u.phone is not null and u.phone <> '' and public.normalize_phone(i.phone) = public.normalize_phone(u.phone))
       or (u.email is not null and u.email <> '' and lower(i.email) = lower(u.email)))
   order by i.created_at desc limit 1;

  insert into public.profiles (id, role, full_name, phone, email)
  values (u.id, coalesce(inv.role, 'family'), coalesce(inv.full_name, ''),
          coalesce(nullif(u.phone, ''), inv.phone), coalesce(nullif(u.email, ''), inv.email))
  on conflict (id) do nothing;

  if inv.id is not null then
    update public.invitations set status = 'accepted', accepted_by = u.id, accepted_at = now() where id = inv.id;
    if inv.role = 'family' and inv.client_id is not null then
      insert into public.family_links (client_id, family_member_id, is_billing_contact)
      values (inv.client_id, u.id, inv.is_billing_contact) on conflict do nothing;
    end if;
  end if;
end $$;
revoke all on function public.create_profile_for(uuid) from public, anon, authenticated;

-- Called by the app right after sign-in when the profile is missing.
create or replace function public.ensure_profile() returns void
language sql security definer set search_path = public as $$
  select public.create_profile_for(auth.uid()) where auth.uid() is not null
$$;
revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;

-- Fix anyone already stuck.
select public.create_profile_for(u.id) from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id);
