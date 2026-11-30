-- Private storage buckets. Object paths start with the client id: "<client_id>/<file>".
-- Families view photos through short-lived signed URLs only (US-13).

insert into storage.buckets (id, name, public)
values ('consent-forms', 'consent-forms', false),
       ('client-photos', 'client-photos', false),
       ('visit-photos', 'visit-photos', false),
       ('reports', 'reports', false)
on conflict (id) do nothing;

create or replace function public.path_client_id(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;

create policy storage_read on storage.objects for select using (
  bucket_id in ('consent-forms', 'client-photos', 'visit-photos', 'reports')
  and (
    (bucket_id = 'consent-forms' and public.is_admin())
    or (bucket_id in ('client-photos', 'visit-photos') and public.can_see_client(public.path_client_id(name)))
    or (bucket_id = 'reports' and public.can_see_client(public.path_client_id(name)))
  )
);

create policy storage_insert on storage.objects for insert with check (
  (bucket_id in ('consent-forms', 'client-photos', 'reports') and public.is_admin())
  or (bucket_id = 'visit-photos' and public.is_care_team_of(public.path_client_id(name)))
);

create policy storage_delete on storage.objects for delete using (
  bucket_id in ('consent-forms', 'client-photos', 'visit-photos', 'reports') and public.is_admin()
);
