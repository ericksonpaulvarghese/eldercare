-- Milestone 2: visit schedule, nurse visit submission, missed visits, vitals and stock alerts.
-- Stories: US-08, US-09, US-11, US-12, US-14, US-15, US-17, US-18, US-20 (alert creation only).

-- ---------------------------------------------------------------------------
-- Vital ranges. Must match DEFAULT_VITAL_RANGES in packages/shared/src/vitals.ts
-- (a test checks both). Placeholders until the on-call doctor confirms them.
-- ---------------------------------------------------------------------------
create or replace function public.default_vital_ranges() returns jsonb
language sql immutable as $$
  select '{
    "bp_systolic":   {"min": 90,   "max": 150,  "urgentMin": 80, "urgentMax": 180},
    "bp_diastolic":  {"min": 60,   "max": 95,   "urgentMin": 50, "urgentMax": 110},
    "pulse":         {"min": 55,   "max": 100,  "urgentMin": 45, "urgentMax": 130},
    "spo2":          {"min": 94,                "urgentMin": 90},
    "blood_sugar":   {"min": 80,   "max": 200,  "urgentMin": 60, "urgentMax": 350},
    "temperature_c": {"min": 35.5, "max": 37.8, "urgentMin": 35, "urgentMax": 39}
  }'::jsonb
$$;

-- Returns one row per out-of-range value: key, value, severity, direction.
create or replace function public.evaluate_vitals(p_reading jsonb, p_custom jsonb default null)
returns table (key text, value numeric, severity public.alert_severity, direction text)
language plpgsql immutable as $$
declare
  k text;
  r jsonb;
  v numeric;
begin
  for k, r in select * from jsonb_each(public.default_vital_ranges()) loop
    r := r || coalesce(p_custom -> k, '{}'::jsonb);
    if p_reading ? k and jsonb_typeof(p_reading -> k) = 'number' then
      v := (p_reading ->> k)::numeric;
      key := k; value := v;
      if r ? 'urgentMin' and v < (r ->> 'urgentMin')::numeric then severity := 'urgent'; direction := 'low'; return next;
      elsif r ? 'urgentMax' and v > (r ->> 'urgentMax')::numeric then severity := 'urgent'; direction := 'high'; return next;
      elsif r ? 'min' and v < (r ->> 'min')::numeric then severity := 'watch'; direction := 'low'; return next;
      elsif r ? 'max' and v > (r ->> 'max')::numeric then severity := 'watch'; direction := 'high'; return next;
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Schedule generation (US-08)
-- ---------------------------------------------------------------------------
-- Days used when the client has no preferred days: spread across the week.
create or replace function public.default_visit_days(p_per_week int) returns int[]
language sql immutable as $$
  select case least(greatest(p_per_week, 1), 7)
    when 1 then array[3]
    when 2 then array[2, 5]
    when 3 then array[1, 3, 5]
    when 4 then array[1, 2, 4, 6]
    when 5 then array[1, 2, 3, 4, 5]
    when 6 then array[1, 2, 3, 4, 5, 6]
    else array[1, 2, 3, 4, 5, 6, 7] end
$$;

-- Creates scheduled visits for the next p_weeks weeks. Skips dates that already have a
-- non-extra visit, so it is safe to run every day. Returns how many visits were created.
create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;

  for d in select generate_series(today + 1, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;

create or replace function public.generate_all_visits(p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  total int := 0;
  cid uuid;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  for cid in select id from public.clients where status = 'active' loop
    total := total + public.generate_visits(cid, p_weeks);
  end loop;
  return total;
end $$;

-- When a client's nurse changes, move their future scheduled visits to the new nurse.
create or replace function public.follow_primary_nurse() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.primary_nurse_id is distinct from old.primary_nurse_id then
    update public.visits set nurse_id = new.primary_nurse_id
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status in ('paused', 'ended') and old.status = 'active' then
    update public.visits set status = 'cancelled', cancelled_reason = 'Client ' || new.status
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  return new;
end $$;

create trigger clients_follow_nurse after update on public.clients
  for each row execute function public.follow_primary_nurse();

-- ---------------------------------------------------------------------------
-- Missed visits (US-15): alert at +60 min, mark Missed after the day ends (IST).
-- Run every 10-15 minutes from a scheduled job.
-- ---------------------------------------------------------------------------
create or replace function public.check_missed_visits()
returns table (alerts_raised int, marked_missed int)
language plpgsql security definer set search_path = public as $$
declare
  a int;
  m int;
begin
  with late as (
    select v.id, v.client_id, v.scheduled_at from public.visits v
     where v.status = 'scheduled' and v.check_in_at is null
       and v.scheduled_at < now() - interval '60 minutes'
       and not exists (select 1 from public.alerts x where x.visit_id = v.id and x.kind = 'missed_visit')
  ), ins as (
    insert into public.alerts (client_id, visit_id, kind, severity, title, details)
    select l.client_id, l.id, 'missed_visit', 'watch', 'Visit not started',
           'No check-in 60 minutes after the scheduled time ('
             || to_char(l.scheduled_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST).'
      from late l
    returning 1
  )
  select count(*) into a from ins;

  with upd as (
    update public.visits set status = 'missed'
     where status = 'scheduled' and check_in_at is null
       and (scheduled_at at time zone 'Asia/Kolkata')::date < (now() at time zone 'Asia/Kolkata')::date
    returning 1
  )
  select count(*) into m from upd;

  alerts_raised := a; marked_missed := m;
  return next;
end $$;

-- ---------------------------------------------------------------------------
-- Nurse visit submission (US-11, 12, 14, 17, 18). One idempotent call per visit, so the
-- offline app can retry safely. Payload:
-- {
--   "visit_id": uuid,
--   "check_in":  {"at": ts, "lat": n, "lng": n, "distance_m": n, "reason": text},
--   "check_out": {"at": ts},                       -- optional (visit still in progress)
--   "vitals":    {"ref": text, "recorded_at": ts, "bp_systolic": n, ...},   -- optional
--   "medicines": [{"medicine_id": uuid, "status": "taken|missed|refused", "remaining_count": n, "note": text}],
--   "notes": text, "nurse_summary": text
-- }
-- ---------------------------------------------------------------------------
create or replace function public.submit_visit(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.visits;
  c public.clients;
  vit jsonb := p -> 'vitals';
  vitals_id uuid;
  flags jsonb := '[]'::jsonb;
  worst public.alert_severity;
  med jsonb;
  m public.medicines;
  days_left numeric;
  alerts_created int := 0;
begin
  select * into v from public.visits where id = (p ->> 'visit_id')::uuid for update;
  if v.id is null then raise exception 'visit not found'; end if;
  if not (public.is_admin() or (v.nurse_id = auth.uid() and public.my_role() = 'nurse')) then
    raise exception 'not allowed';
  end if;
  if v.status in ('cancelled') then raise exception 'visit was cancelled'; end if;
  select * into c from public.clients where id = v.client_id;

  -- Check in (first one wins; resubmits don't move it)
  if p ? 'check_in' and v.check_in_at is null then
    update public.visits set
      check_in_at = coalesce((p #>> '{check_in,at}')::timestamptz, now()),
      check_in_lat = (p #>> '{check_in,lat}')::double precision,
      check_in_lng = (p #>> '{check_in,lng}')::double precision,
      check_in_distance_m = (p #>> '{check_in,distance_m}')::int,
      check_in_reason = nullif(p #>> '{check_in,reason}', ''),
      status = 'in_progress'
    where id = v.id returning * into v;
  end if;

  -- Vitals (idempotent by ref)
  if vit is not null and jsonb_typeof(vit) = 'object'
     and not exists (select 1 from public.vitals where client_ref = vit ->> 'ref') then
    select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb) into flags
      from public.evaluate_vitals(vit, c.vital_ranges) e;
    insert into public.vitals (visit_id, client_id, recorded_by, recorded_at, bp_systolic, bp_diastolic, pulse, spo2,
                               blood_sugar, blood_sugar_fasting, temperature_c, weight_kg, out_of_range, client_ref)
    values (v.id, v.client_id, auth.uid(), coalesce((vit ->> 'recorded_at')::timestamptz, now()),
            (vit ->> 'bp_systolic')::int, (vit ->> 'bp_diastolic')::int, (vit ->> 'pulse')::int, (vit ->> 'spo2')::int,
            (vit ->> 'blood_sugar')::numeric, (vit ->> 'blood_sugar_fasting')::boolean,
            (vit ->> 'temperature_c')::numeric, (vit ->> 'weight_kg')::numeric,
            array(select f ->> 'key' from jsonb_array_elements(flags) f), vit ->> 'ref')
    returning id into vitals_id;

    if jsonb_array_length(flags) > 0 then
      worst := case when flags @> '[{"severity":"urgent"}]' then 'urgent' else 'watch' end;
      insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
      values (v.client_id, v.id, 'vitals', worst,
              case when worst = 'urgent' then 'Urgent: vitals out of range' else 'Vitals outside normal range' end,
              (select string_agg(replace(f ->> 'key', '_', ' ') || ' ' || (f ->> 'value') || ' (' || (f ->> 'direction') || ')', ', ')
                 from jsonb_array_elements(flags) f),
              auth.uid());
      alerts_created := alerts_created + 1;
    end if;
  end if;

  -- Medicines: adherence + stock (US-17, US-18)
  for med in select * from jsonb_array_elements(coalesce(p -> 'medicines', '[]'::jsonb)) loop
    select * into m from public.medicines
     where id = (med ->> 'medicine_id')::uuid and client_id = v.client_id;
    continue when m.id is null;
    insert into public.medicine_checks (visit_id, medicine_id, client_id, status, remaining_count, note)
    values (v.id, m.id, v.client_id, (med ->> 'status')::public.medicine_check_status,
            (med ->> 'remaining_count')::int, nullif(med ->> 'note', ''))
    on conflict (visit_id, medicine_id) do update
      set status = excluded.status, remaining_count = excluded.remaining_count, note = excluded.note;

    if med ? 'remaining_count' and jsonb_typeof(med -> 'remaining_count') = 'number' then
      update public.medicines set current_stock = (med ->> 'remaining_count')::int where id = m.id;
      days_left := (med ->> 'remaining_count')::numeric / greatest(m.doses_per_day, 0.1);
      if days_left < 7 and not exists (
        select 1 from public.alerts a where a.client_id = v.client_id and a.kind = 'low_stock'
           and a.status <> 'handled' and a.details like m.name || ':%') then
        insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
        values (v.client_id, v.id, 'low_stock', 'watch', 'Medicine running low',
                m.name || ': about ' || floor(days_left)::int || ' day(s) left. Please arrange a refill.', auth.uid());
        alerts_created := alerts_created + 1;
      end if;
    end if;
  end loop;

  update public.visits set
    notes = coalesce(nullif(p ->> 'notes', ''), notes),
    nurse_summary = coalesce(nullif(p ->> 'nurse_summary', ''), nurse_summary)
  where id = v.id;

  if p ? 'check_out' and v.check_out_at is null then
    update public.visits set check_out_at = coalesce((p #>> '{check_out,at}')::timestamptz, now()), status = 'completed'
     where id = v.id;
  end if;

  select * into v from public.visits where id = v.id;
  return jsonb_build_object('visit_id', v.id, 'status', v.status, 'flags', flags, 'alerts_created', alerts_created);
end $$;

-- Nurse's list for a day (US-09). Ordered by time; the app re-orders by distance when it has GPS.
create or replace view public.nurse_day_visits with (security_invoker = true) as
  select v.id, v.client_id, v.nurse_id, v.scheduled_at, v.status, v.check_in_at, v.check_out_at, v.is_extra,
         c.full_name, c.address_line, c.locality, c.latitude, c.longitude, c.allergies, c.conditions,
         c.ambulance_phone, c.nearest_hospital, c.nearest_hospital_phone, c.vital_ranges
    from public.visits v join public.clients c on c.id = v.client_id;

-- ---------------------------------------------------------------------------
-- Admin schedule edits (US-08): move, cancel, add one-off visits.
-- ---------------------------------------------------------------------------
create or replace function public.add_extra_visit(p_client uuid, p_at timestamptz, p_nurse uuid default null)
returns public.visits language plpgsql security definer set search_path = public as $$
declare
  v public.visits;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  insert into public.visits (client_id, nurse_id, scheduled_at, is_extra)
  values (p_client, coalesce(p_nurse, (select primary_nurse_id from public.clients where id = p_client)), p_at, true)
  returning * into v;
  return v;
end $$;

-- Offline photo uploads retry safely (US-13, US-14).
alter table public.visit_photos add constraint visit_photos_path_unique unique (storage_path);
