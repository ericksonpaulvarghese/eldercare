-- ZELFX Evergreen: database update 3 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- Adds lab results (report uploads with key values) and family questions that the nurse answers.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

-- Lab results can raise alerts. Added in its own migration: a new enum value can only be used
-- after the transaction that adds it has committed.
alter type public.alert_kind add value if not exists 'lab_result';

-- Lab results with report uploads, and family questions about a visit or a result that the
-- assigned nurse and the admin answer in the client's message thread.

-- ---------------------------------------------------------------------------
-- Lab results
-- ---------------------------------------------------------------------------
create table if not exists public.lab_results (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  visit_id uuid references public.visits (id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 200),   -- e.g. "Blood test", "Kidney function"
  lab_name text,
  tested_on date not null,
  notes text,
  abnormal_count int not null default 0,
  uploaded_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  client_ref text unique                                                -- makes nurse-app resends safe
);
create index if not exists lab_results_client_date on public.lab_results (client_id, tested_on desc);

create table if not exists public.lab_result_files (
  id uuid primary key default gen_random_uuid(),
  lab_result_id uuid not null references public.lab_results (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  storage_path text not null unique,
  file_name text,
  mime_type text,
  created_at timestamptz not null default now()
);

create table if not exists public.lab_result_values (
  id uuid primary key default gen_random_uuid(),
  lab_result_id uuid not null references public.lab_results (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  position int not null default 0,
  test_key text,
  test_name text not null,
  value numeric not null,
  unit text,
  ref_min numeric,
  ref_max numeric,
  flag text not null default 'normal' check (flag in ('normal', 'low', 'high')),
  severity public.alert_severity
);
create index if not exists lab_result_values_result on public.lab_result_values (lab_result_id, position);

alter table public.lab_results enable row level security;
alter table public.lab_result_files enable row level security;
alter table public.lab_result_values enable row level security;

-- Everyone who can see the client can read; writes go through save_lab_result(); admin can delete.
drop policy if exists lab_results_select on public.lab_results;
create policy lab_results_select on public.lab_results for select using (public.can_see_client(client_id));
drop policy if exists lab_results_delete on public.lab_results;
create policy lab_results_delete on public.lab_results for delete using (public.is_admin());
drop policy if exists lab_result_files_select on public.lab_result_files;
create policy lab_result_files_select on public.lab_result_files for select using (public.can_see_client(client_id));
drop policy if exists lab_result_values_select on public.lab_result_values;
create policy lab_result_values_select on public.lab_result_values for select using (public.can_see_client(client_id));
grant select, delete on public.lab_results to authenticated;
grant select on public.lab_result_files, public.lab_result_values to authenticated;
revoke insert, update on public.lab_results from authenticated;
revoke insert, update, delete on public.lab_result_files, public.lab_result_values from authenticated;

drop trigger if exists lab_results_audit on public.lab_results;
create trigger lab_results_audit after insert or update or delete on public.lab_results
  for each row execute function public.audit_row();

-- Private bucket; paths start with the client id like the others.
insert into storage.buckets (id, name, public) values ('lab-reports', 'lab-reports', false)
on conflict (id) do nothing;
drop policy if exists lab_reports_read on storage.objects;
create policy lab_reports_read on storage.objects for select using (
  bucket_id = 'lab-reports' and public.can_see_client(public.path_client_id(name)));
drop policy if exists lab_reports_insert on storage.objects;
create policy lab_reports_insert on storage.objects for insert with check (
  bucket_id = 'lab-reports' and public.is_care_team_of(public.path_client_id(name)));
drop policy if exists lab_reports_delete on storage.objects;
create policy lab_reports_delete on storage.objects for delete using (
  bucket_id = 'lab-reports' and public.is_admin());

-- PLACEHOLDER ranges for the doctor to confirm. Kept identical to LAB_TESTS in
-- packages/shared/src/labs.ts.
create or replace function public.lab_test_catalogue() returns jsonb
language sql immutable as $$
  select '{
    "hba1c": {"name": "HbA1c", "unit": "%", "min": 4, "max": 7, "urgentMax": 10},
    "fasting_glucose": {"name": "Fasting blood sugar", "unit": "mg/dL", "min": 70, "max": 110, "urgentMin": 60, "urgentMax": 300},
    "pp_glucose": {"name": "Post-meal blood sugar", "unit": "mg/dL", "min": 70, "max": 180, "urgentMin": 60, "urgentMax": 350},
    "hemoglobin": {"name": "Haemoglobin", "unit": "g/dL", "min": 11.5, "max": 16.5, "urgentMin": 7},
    "wbc": {"name": "White cell count", "unit": "x10³/µL", "min": 4, "max": 11, "urgentMin": 2, "urgentMax": 25},
    "platelets": {"name": "Platelets", "unit": "x10³/µL", "min": 150, "max": 450, "urgentMin": 50},
    "creatinine": {"name": "Creatinine", "unit": "mg/dL", "min": 0.6, "max": 1.3, "urgentMax": 4},
    "urea": {"name": "Urea", "unit": "mg/dL", "min": 15, "max": 45, "urgentMax": 150},
    "sodium": {"name": "Sodium", "unit": "mmol/L", "min": 135, "max": 145, "urgentMin": 125, "urgentMax": 155},
    "potassium": {"name": "Potassium", "unit": "mmol/L", "min": 3.5, "max": 5.1, "urgentMin": 3, "urgentMax": 6},
    "total_cholesterol": {"name": "Total cholesterol", "unit": "mg/dL", "max": 200},
    "ldl": {"name": "LDL cholesterol", "unit": "mg/dL", "max": 130},
    "hdl": {"name": "HDL cholesterol", "unit": "mg/dL", "min": 40},
    "triglycerides": {"name": "Triglycerides", "unit": "mg/dL", "max": 150},
    "tsh": {"name": "TSH (thyroid)", "unit": "mIU/L", "min": 0.4, "max": 4.5},
    "vitamin_d": {"name": "Vitamin D", "unit": "ng/mL", "min": 30, "max": 100},
    "vitamin_b12": {"name": "Vitamin B12", "unit": "pg/mL", "min": 200, "max": 900}
  }'::jsonb
$$;

-- Mirrors evaluateLabValue() in packages/shared/src/labs.ts.
create or replace function public.evaluate_lab_value(p_key text, p_value numeric, p_ref_min numeric, p_ref_max numeric,
  out flag text, out severity public.alert_severity)
language plpgsql immutable as $$
declare
  t jsonb := public.lab_test_catalogue() -> p_key;
  lo numeric := coalesce(p_ref_min, (t ->> 'min')::numeric);
  hi numeric := coalesce(p_ref_max, (t ->> 'max')::numeric);
begin
  flag := 'normal'; severity := null;
  if t ? 'urgentMin' and p_value < (t ->> 'urgentMin')::numeric then flag := 'low'; severity := 'urgent';
  elsif t ? 'urgentMax' and p_value > (t ->> 'urgentMax')::numeric then flag := 'high'; severity := 'urgent';
  elsif lo is not null and p_value < lo then flag := 'low'; severity := 'watch';
  elsif hi is not null and p_value > hi then flag := 'high'; severity := 'watch';
  end if;
end $$;

-- Save a lab result with its files and key values (nurse app, admin and doctor web).
-- p: {ref?, client_id, visit_id?, title, lab_name?, tested_on, notes?,
--     files: [{path, name?, mime?}], values: [{key?, name?, value, unit?, ref_min?, ref_max?}]}
-- Files must already be uploaded to the lab-reports bucket under "<client_id>/".
-- Sending the same ref again returns the saved result unchanged.
create or replace function public.save_lab_result(p jsonb)
returns public.lab_results language plpgsql security definer set search_path = public as $$
declare
  cid uuid := (p ->> 'client_id')::uuid;
  vid uuid := nullif(p ->> 'visit_id', '')::uuid;
  r public.lab_results;
  f jsonb;
  v jsonb;
  t jsonb;
  ev record;
  i int := 0;
  n_abn int := 0;
  worst public.alert_severity;
  details text := '';
begin
  if cid is null or not public.is_care_team_of(cid) then raise exception 'not allowed'; end if;
  if nullif(p ->> 'ref', '') is not null then
    select * into r from public.lab_results where client_ref = p ->> 'ref';
    if r.id is not null then
      if r.client_id <> cid then raise exception 'not allowed'; end if;
      return r;
    end if;
  end if;
  if vid is not null and not exists (select 1 from public.visits where id = vid and client_id = cid) then
    raise exception 'visit is for another client';
  end if;
  if coalesce(trim(p ->> 'title'), '') = '' then raise exception 'Give the result a title, for example Blood test.'; end if;
  if nullif(p ->> 'tested_on', '') is null then raise exception 'Enter the date the test was done.'; end if;
  if (p ->> 'tested_on')::date > (now() at time zone 'Asia/Kolkata')::date + 1 then raise exception 'The test date is in the future.'; end if;
  if jsonb_array_length(coalesce(p -> 'files', '[]')) = 0 and jsonb_array_length(coalesce(p -> 'values', '[]')) = 0 then
    raise exception 'Attach the report or enter at least one value.';
  end if;
  if jsonb_array_length(coalesce(p -> 'files', '[]')) > 5 then raise exception 'At most 5 files per result.'; end if;

  insert into public.lab_results (client_id, visit_id, title, lab_name, tested_on, notes, uploaded_by, client_ref)
  values (cid, vid, left(trim(p ->> 'title'), 200), nullif(trim(coalesce(p ->> 'lab_name', '')), ''), (p ->> 'tested_on')::date,
          nullif(trim(coalesce(p ->> 'notes', '')), ''), auth.uid(), nullif(p ->> 'ref', ''))
  returning * into r;

  for f in select * from jsonb_array_elements(coalesce(p -> 'files', '[]')) loop
    if public.path_client_id(f ->> 'path') is distinct from cid then raise exception 'file is not in this client''s folder'; end if;
    insert into public.lab_result_files (lab_result_id, client_id, storage_path, file_name, mime_type)
    values (r.id, cid, f ->> 'path', left(f ->> 'name', 200), f ->> 'mime');
  end loop;

  for v in select * from jsonb_array_elements(coalesce(p -> 'values', '[]')) loop
    if jsonb_typeof(v -> 'value') <> 'number' then raise exception 'Every value must be a number.'; end if;
    t := public.lab_test_catalogue() -> (v ->> 'key');
    select * into ev from public.evaluate_lab_value(v ->> 'key', (v ->> 'value')::numeric,
      (v ->> 'ref_min')::numeric, (v ->> 'ref_max')::numeric);
    insert into public.lab_result_values (lab_result_id, client_id, position, test_key, test_name, value, unit,
                                          ref_min, ref_max, flag, severity)
    values (r.id, cid, i, case when t is null then null else v ->> 'key' end,
            coalesce(nullif(trim(coalesce(v ->> 'name', '')), ''), t ->> 'name', 'Test'),
            (v ->> 'value')::numeric, coalesce(nullif(v ->> 'unit', ''), t ->> 'unit'),
            coalesce((v ->> 'ref_min')::numeric, (t ->> 'min')::numeric),
            coalesce((v ->> 'ref_max')::numeric, (t ->> 'max')::numeric), ev.flag, ev.severity);
    if ev.flag <> 'normal' then
      n_abn := n_abn + 1;
      details := details || case when details = '' then '' else ', ' end
        || coalesce(nullif(trim(coalesce(v ->> 'name', '')), ''), t ->> 'name', 'Test') || ' ' || (v ->> 'value')
        || coalesce(' ' || coalesce(nullif(v ->> 'unit', ''), t ->> 'unit'), '') || ' (' || ev.flag || ')';
      if ev.severity = 'urgent' then worst := 'urgent'; elsif worst is null then worst := 'watch'; end if;
    end if;
    i := i + 1;
  end loop;

  update public.lab_results set abnormal_count = n_abn where id = r.id returning * into r;

  if n_abn > 0 then
    insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
    values (cid, vid, 'lab_result', worst, 'Lab result outside normal range: ' || r.title, details, auth.uid());
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Questions about a visit or a lab result (US-26 extended)
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists visit_id uuid references public.visits (id) on delete set null,
  add column if not exists lab_result_id uuid references public.lab_results (id) on delete set null,
  add column if not exists read_by_nurse_at timestamptz;

-- A question can only point at a visit or result of the same client.
create or replace function public.check_message_topic() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visit_id is not null and not exists (select 1 from public.visits where id = new.visit_id and client_id = new.client_id) then
    raise exception 'visit is for another client';
  end if;
  if new.lab_result_id is not null and not exists (select 1 from public.lab_results where id = new.lab_result_id and client_id = new.client_id) then
    raise exception 'lab result is for another client';
  end if;
  return new;
end $$;
drop trigger if exists messages_topic on public.messages;
create trigger messages_topic before insert on public.messages
  for each row execute function public.check_message_topic();

-- Family questions now reach the client's nurse as well as the admins.
create or replace function public.fan_out_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender public.profiles;
  cname text;
  nurse uuid;
  about text := '';
  r record;
begin
  select * into sender from public.profiles where id = new.sender_id;
  select full_name, primary_nurse_id into cname, nurse from public.clients where id = new.client_id;
  if new.lab_result_id is not null then
    select ' (about lab result: ' || title || ')' into about from public.lab_results where id = new.lab_result_id;
  elsif new.visit_id is not null then
    about := ' (about a visit)';
  end if;
  if sender.role = 'family' then
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['in_app', 'push']::public.notify_channel[],
        'Question from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname || about,
        left(new.body, 200), new.client_id, null, new.id, '/admin/messages?client=' || new.client_id);
    end loop;
    if nurse is not null and exists (select 1 from public.profiles where id = nurse and is_active) then
      perform public.queue_notification(nurse, array['in_app', 'push']::public.notify_channel[],
        'Question from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname || about,
        left(new.body, 200), new.client_id, null, new.id, '/nurse/messages?client=' || new.client_id);
    end if;
  else
    for r in select f.family_member_id as id from public.family_links f where f.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
        'Reply from the care team about ' || cname, left(new.body, 200), new.client_id, null, new.id,
        '/family/messages?client=' || new.client_id);
    end loop;
  end if;
  return new;
end $$;

-- Opening a thread marks it read for the admin or the client's nurse.
create or replace function public.mark_messages_read(p_client uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() then
    update public.messages set read_by_admin_at = now() where client_id = p_client and read_by_admin_at is null;
  elsif public.is_nurse_of(p_client) then
    update public.messages set read_by_nurse_at = now() where client_id = p_client and read_by_nurse_at is null;
  end if;
end $$;

-- Thread list for a nurse: their clients, last message, and unread family questions.
create or replace function public.nurse_message_threads()
returns table (client_id uuid, full_name text, last_at timestamptz, last_body text, unread int)
language sql stable security definer set search_path = public as $$
  select c.id, c.full_name, lm.created_at, lm.body,
         (select count(*)::int from public.messages m join public.profiles p on p.id = m.sender_id
           where m.client_id = c.id and p.role = 'family' and m.read_by_nurse_at is null)
    from public.clients c
    left join lateral (select created_at, body from public.messages m where m.client_id = c.id
                        order by created_at desc limit 1) lm on true
   where public.my_role() = 'nurse' and c.primary_nurse_id = auth.uid() and c.status <> 'ended'
   order by lm.created_at desc nulls last, c.full_name
$$;

-- ---------------------------------------------------------------------------
-- Monthly report now lists the month's lab results (US-29)
-- ---------------------------------------------------------------------------
create or replace function public.build_monthly_report(p_client uuid, p_month date)
returns public.monthly_reports language plpgsql security definer set search_path = public as $$
declare
  m_start date := date_trunc('month', p_month)::date;
  m_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  t_from timestamptz := m_start::timestamp at time zone 'Asia/Kolkata';
  t_to timestamptz := m_end::timestamp at time zone 'Asia/Kolkata';
  s jsonb;
  r public.monthly_reports;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;

  select jsonb_build_object(
    'month', to_char(m_start, 'YYYY-MM'),
    'visits', (select jsonb_build_object(
        'planned', count(*) filter (where status <> 'cancelled'),
        'completed', count(*) filter (where status = 'completed'),
        'missed', count(*) filter (where status = 'missed'),
        'extra', count(*) filter (where is_extra and status = 'completed'),
        'avg_minutes', round(avg(extract(epoch from (check_out_at - check_in_at)) / 60) filter (where status = 'completed'))::int)
      from public.visits where client_id = p_client and scheduled_at >= t_from and scheduled_at < t_to),
    'adherence', (select jsonb_build_object(
        'taken', count(*) filter (where mc.status = 'taken'),
        'missed', count(*) filter (where mc.status = 'missed'),
        'refused', count(*) filter (where mc.status = 'refused'),
        'percent', case when count(*) > 0 then round(100.0 * count(*) filter (where mc.status = 'taken') / count(*)) end)
      from public.medicine_checks mc join public.visits v on v.id = mc.visit_id
      where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to),
    'adherence_by_medicine', coalesce((select jsonb_agg(x order by x ->> 'name') from (
        select jsonb_build_object('name', m.name,
          'percent', round(100.0 * count(*) filter (where mc.status = 'taken') / count(*))) as x
          from public.medicine_checks mc join public.medicines m on m.id = mc.medicine_id
          join public.visits v on v.id = mc.visit_id
         where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to
         group by m.name) q), '[]'::jsonb),
    'vitals', (select jsonb_build_object(
        'readings', count(*),
        'bp_systolic', jsonb_build_object('avg', round(avg(bp_systolic)), 'min', min(bp_systolic), 'max', max(bp_systolic)),
        'bp_diastolic', jsonb_build_object('avg', round(avg(bp_diastolic)), 'min', min(bp_diastolic), 'max', max(bp_diastolic)),
        'pulse', jsonb_build_object('avg', round(avg(pulse)), 'min', min(pulse), 'max', max(pulse)),
        'spo2', jsonb_build_object('avg', round(avg(spo2)), 'min', min(spo2), 'max', max(spo2)),
        'blood_sugar', jsonb_build_object('avg', round(avg(blood_sugar)), 'min', min(blood_sugar), 'max', max(blood_sugar)),
        'weight_kg', jsonb_build_object('first', (array_agg(weight_kg order by recorded_at) filter (where weight_kg is not null))[1],
                                        'last', (array_agg(weight_kg order by recorded_at desc) filter (where weight_kg is not null))[1]),
        'out_of_range', count(*) filter (where cardinality(out_of_range) > 0))
      from public.vitals where client_id = p_client and recorded_at >= t_from and recorded_at < t_to),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('raised_at', raised_at, 'title', title, 'severity', severity,
                          'status', status, 'outcome', outcome) order by raised_at)
      from public.alerts where client_id = p_client and kind <> 'missed_visit' and raised_at >= t_from and raised_at < t_to), '[]'::jsonb),
    'doctor_notes', coalesce((select jsonb_agg(jsonb_build_object('at', dn.created_at, 'doctor', p.full_name,
                          'advice', dn.advice, 'prescription_change', dn.prescription_change) order by dn.created_at)
      from public.doctor_notes dn left join public.profiles p on p.id = dn.doctor_id
      where dn.client_id = p_client and dn.created_at >= t_from and dn.created_at < t_to), '[]'::jsonb),
    'nurse_summaries', coalesce((select jsonb_agg(jsonb_build_object('at', check_in_at, 'summary', nurse_summary) order by check_in_at)
      from public.visits where client_id = p_client and status = 'completed' and nullif(nurse_summary, '') is not null
        and scheduled_at >= t_from and scheduled_at < t_to), '[]'::jsonb),
    'lab_results', coalesce((select jsonb_agg(jsonb_build_object(
          'tested_on', lr.tested_on, 'title', lr.title, 'lab_name', lr.lab_name, 'abnormal', lr.abnormal_count,
          'values', coalesce((select jsonb_agg(jsonb_build_object('name', lv.test_name, 'value', lv.value, 'unit', lv.unit,
                       'ref_min', lv.ref_min, 'ref_max', lv.ref_max, 'flag', lv.flag) order by lv.position)
                     from public.lab_result_values lv where lv.lab_result_id = lr.id), '[]'::jsonb))
        order by lr.tested_on, lr.created_at)
      from public.lab_results lr
      where lr.client_id = p_client and lr.tested_on >= m_start and lr.tested_on < m_end), '[]'::jsonb)
  ) into s;

  insert into public.monthly_reports (client_id, month, summary)
  values (p_client, m_start, s)
  on conflict (client_id, month) do update set summary = excluded.summary
    where public.monthly_reports.status = 'draft'
  returning * into r;
  if r.id is null then select * into r from public.monthly_reports where client_id = p_client and month = m_start; end if;
  return r;
end $$;
