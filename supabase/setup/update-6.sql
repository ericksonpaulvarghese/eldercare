-- ZELFX Nursly: database update 6 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- A client activated in the morning now gets today's visit (if the visit time is still more than
-- 30 minutes away), so the nurse sees it in her app straight away instead of tomorrow.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  first_day date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;
  first_day := case when ((today + c.preferred_time) at time zone 'Asia/Kolkata') > now() + interval '30 minutes'
                    then today else today + 1 end;

  for d in select generate_series(first_day, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d
                          and not (v.status = 'cancelled' and v.cancelled_reason like 'Client %')) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;
