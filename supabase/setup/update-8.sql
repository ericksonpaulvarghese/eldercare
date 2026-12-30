-- ZELFX Nursly: database update 8 (30 Dec 2026). Safe to run more than once. Deletes nothing.
-- Lets people send an enquiry from the public page, for admins to read. Run update 7 first.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  phone text not null,
  place text not null,                                  -- where in Kerala the parent lives
  message text,
  source text,                                          -- utm_source of the link, e.g. "instagram"
  language text not null default 'ml',
  status text not null default 'new' check (status in ('new', 'contacted', 'customer', 'closed')),
  handled_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create index if not exists enquiries_status on public.enquiries (status, created_at desc);

-- Only admins read or change enquiries. Visitors can't touch the table: they go through
-- submit_enquiry(), which returns nothing about what is stored.
alter table public.enquiries enable row level security;
drop policy if exists enquiries_admin on public.enquiries;
create policy enquiries_admin on public.enquiries for all using (public.is_admin()) with check (public.is_admin());
revoke all on public.enquiries from anon, authenticated;
grant select, delete, update (status, handled_by) on public.enquiries to authenticated;
grant all on public.enquiries to service_role;
drop trigger if exists enquiries_touch on public.enquiries;
create trigger enquiries_touch before update on public.enquiries
  for each row execute function public.touch_updated_at();

create or replace function public.submit_enquiry(
  p_name text, p_phone text, p_place text, p_message text default null, p_source text default null, p_language text default 'ml'
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := public.normalize_phone(p_phone);
  v_place text := trim(coalesce(p_place, ''));
begin
  if length(v_name) not between 2 and 120 then raise exception 'invalid name'; end if;
  if v_phone is null or length(v_phone) not between 8 and 15 then raise exception 'invalid phone'; end if;
  if length(v_place) not between 2 and 120 then raise exception 'invalid place'; end if;
  if length(coalesce(p_message, '')) > 1000 then raise exception 'message too long'; end if;
  -- Sending twice in ten minutes (a double tap, or going back) is the same enquiry.
  if exists (select 1 from public.enquiries where phone = '+' || v_phone and created_at > now() - interval '10 minutes') then
    return;
  end if;
  -- A flood of fake enquiries stops here instead of filling the database.
  if (select count(*) from public.enquiries where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'too many enquiries, try later';
  end if;
  insert into public.enquiries (name, phone, place, message, source, language)
  values (v_name, '+' || v_phone, v_place, nullif(trim(coalesce(p_message, '')), ''),
          nullif(left(trim(coalesce(p_source, '')), 60), ''), case when p_language = 'en' then 'en' else 'ml' end);
end $$;
revoke all on function public.submit_enquiry(text, text, text, text, text, text) from public;
grant execute on function public.submit_enquiry(text, text, text, text, text, text) to anon, authenticated, service_role;
