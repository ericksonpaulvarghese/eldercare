-- Lets the admin fill in the name of someone who signed in before they were invited
-- (their account was created without a name).
create or replace function public.admin_set_profile_name(p_id uuid, p_full_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.profiles set full_name = left(trim(p_full_name), 120) where id = p_id and trim(p_full_name) <> '';
end $$;
revoke all on function public.admin_set_profile_name(uuid, text) from public, anon;
grant execute on function public.admin_set_profile_name(uuid, text) to authenticated;
