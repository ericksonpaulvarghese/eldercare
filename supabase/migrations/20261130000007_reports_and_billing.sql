-- Milestone 4: monthly reports, invoices, payment reminders. Stories US-29, US-30, US-31.

-- ---------------------------------------------------------------------------
-- Monthly report (US-29). Builds (or rebuilds while still draft) the summary for one client.
-- p_month is any date in the month; times are grouped by IST month.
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
        and scheduled_at >= t_from and scheduled_at < t_to), '[]'::jsonb)
  ) into s;

  insert into public.monthly_reports (client_id, month, summary)
  values (p_client, m_start, s)
  on conflict (client_id, month) do update set summary = excluded.summary
    where public.monthly_reports.status = 'draft'
  returning * into r;
  if r.id is null then select * into r from public.monthly_reports where client_id = p_client and month = m_start; end if;
  return r;
end $$;

-- Admin approves and sends; the family is notified (US-29).
create or replace function public.send_monthly_report(p_report uuid, p_nurse_summary text default null)
returns public.monthly_reports language plpgsql security definer set search_path = public as $$
declare
  r public.monthly_reports;
  cname text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.monthly_reports set
    nurse_summary = coalesce(nullif(trim(p_nurse_summary), ''), nurse_summary),
    status = 'sent', approved_by = auth.uid(), approved_at = coalesce(approved_at, now()), sent_at = now()
  where id = p_report returning * into r;
  if r.id is null then raise exception 'report not found'; end if;
  select full_name into cname from public.clients where id = r.client_id;
  perform public.queue_notification(f.family_member_id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
          'Monthly care report for ' || cname || ' (' || to_char(r.month, 'Mon YYYY') || ')',
          'The report is ready to view.', r.client_id, null, null, '/family/reports/' || r.id)
     from public.family_links f where f.client_id = r.client_id;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Invoices (US-30)
-- ---------------------------------------------------------------------------
create sequence if not exists public.invoice_seq;

-- Raise this month's invoice for a client: plan fee + extra visits done last month, plus GST.
-- p_month is the billing month (any date in it). Idempotent while draft.
create or replace function public.build_invoice(p_client uuid, p_month date)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  m_start date := date_trunc('month', p_month)::date;
  prev_from timestamptz := (m_start - interval '1 month')::timestamp at time zone 'Asia/Kolkata';
  prev_to timestamptz := m_start::timestamp at time zone 'Asia/Kolkata';
  extras int;
  inv public.invoices;
  sub numeric;
  payer uuid;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.plan_id is null then return null; end if;
  select * into p from public.plans where id = c.plan_id;
  select family_member_id into payer from public.family_links where client_id = p_client and is_billing_contact limit 1;

  select * into inv from public.invoices where client_id = p_client and period_month = m_start;
  if inv.id is not null and inv.status <> 'draft' then return inv; end if;
  if inv.id is null then
    insert into public.invoices (number, client_id, billed_to, period_month, due_on)
    values ('INV-' || to_char(m_start, 'YYMM') || '-' || lpad(nextval('public.invoice_seq')::text, 4, '0'),
            p_client, payer, m_start, m_start + 7)
    returning * into inv;
  end if;

  delete from public.invoice_lines where invoice_id = inv.id;
  insert into public.invoice_lines (invoice_id, description, quantity, unit_price_inr)
  values (inv.id, p.name || ' (' || to_char(m_start, 'Mon YYYY') || ')', 1, p.monthly_price_inr);

  select count(*) into extras from public.visits
   where client_id = p_client and is_extra and status = 'completed' and scheduled_at >= prev_from and scheduled_at < prev_to;
  if extras > 0 and p.extra_visit_price_inr > 0 then
    insert into public.invoice_lines (invoice_id, description, quantity, unit_price_inr)
    values (inv.id, 'Extra visits in ' || to_char(m_start - interval '1 month', 'Mon YYYY'), extras, p.extra_visit_price_inr);
  end if;

  select coalesce(sum(amount_inr), 0) into sub from public.invoice_lines where invoice_id = inv.id;
  update public.invoices set subtotal_inr = sub, gst_inr = round(sub * p.gst_percent / 100, 2),
         total_inr = sub + round(sub * p.gst_percent / 100, 2), billed_to = payer
   where id = inv.id returning * into inv;
  return inv;
end $$;

-- Mark an invoice sent (after the payment link is created) and tell the billing contact.
create or replace function public.mark_invoice_sent(p_invoice uuid, p_link_id text default null, p_link_url text default null)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set status = 'sent',
         razorpay_payment_link_id = coalesce(p_link_id, razorpay_payment_link_id),
         razorpay_payment_link_url = coalesce(p_link_url, razorpay_payment_link_url)
   where id = p_invoice and status in ('draft', 'sent') returning * into inv;
  if inv.id is null then raise exception 'invoice not found or already paid'; end if;
  if inv.billed_to is not null then
    perform public.queue_notification(inv.billed_to, array['in_app', 'whatsapp']::public.notify_channel[],
      'Invoice ' || inv.number || ': ₹' || to_char(inv.total_inr, 'FM99,99,999.00'),
      'Due ' || to_char(inv.due_on, 'DD Mon') || '. ' || coalesce('Pay here: ' || inv.razorpay_payment_link_url, 'Open the portal to pay.'),
      inv.client_id, null, null, '/family/invoices');
  end if;
  return inv;
end $$;

-- Payment confirmed (Razorpay webhook, server side) or recorded by admin.
create or replace function public.mark_invoice_paid(p_invoice uuid, p_paid_at timestamptz default now())
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set status = 'paid', paid_at = coalesce(paid_at, p_paid_at)
   where id = p_invoice and status in ('sent', 'overdue', 'draft') returning * into inv;
  if inv.id is null then select * into inv from public.invoices where id = p_invoice; end if;
  return inv;
end $$;

-- Reminders on day 5 and day 10 after sending (counted from the 1st), overdue after the due date.
-- Run daily.
create or replace function public.invoice_reminders(p_today date default (now() at time zone 'Asia/Kolkata')::date)
returns int language plpgsql security definer set search_path = public as $$
declare
  inv record;
  n int := 0;
  day int;
begin
  update public.invoices set status = 'overdue' where status = 'sent' and due_on < p_today;
  for inv in select * from public.invoices where status in ('sent', 'overdue') and billed_to is not null loop
    day := p_today - inv.period_month + 1;
    if (day >= 5 and inv.reminders_sent = 0) or (day >= 10 and inv.reminders_sent = 1) then
      perform public.queue_notification(inv.billed_to, array['in_app', 'whatsapp', 'sms']::public.notify_channel[],
        'Reminder: invoice ' || inv.number || ' is unpaid',
        '₹' || to_char(inv.total_inr, 'FM99,99,999.00') || ' was due ' || to_char(inv.due_on, 'DD Mon') || '. '
          || coalesce('Pay here: ' || inv.razorpay_payment_link_url, 'Open the portal to pay.'),
        inv.client_id, null, null, '/family/invoices');
      update public.invoices set reminders_sent = reminders_sent + 1 where id = inv.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 1st of the month: reports for last month and invoices for this month, for every active client.
create or replace function public.run_month_start(p_today date default (now() at time zone 'Asia/Kolkata')::date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cid uuid;
  reports int := 0;
  invoices int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  for cid in select id from public.clients where status in ('active', 'paused') loop
    perform public.build_monthly_report(cid, (date_trunc('month', p_today) - interval '1 day')::date);
    reports := reports + 1;
    if (select status from public.clients where id = cid) = 'active' and (public.build_invoice(cid, p_today)).id is not null then
      invoices := invoices + 1;
    end if;
  end loop;
  return jsonb_build_object('reports', reports, 'invoices', invoices);
end $$;

-- ---------------------------------------------------------------------------
-- Owner dashboard (US-31)
-- ---------------------------------------------------------------------------
create or replace function public.owner_dashboard()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d0 timestamptz := ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  d1 timestamptz := d0 + interval '1 day';
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'today', (select jsonb_build_object(
        'total', count(*), 'completed', count(*) filter (where status = 'completed'),
        'in_progress', count(*) filter (where status = 'in_progress'),
        'late', count(*) filter (where status = 'scheduled' and scheduled_at < now() - interval '60 minutes'),
        'upcoming', count(*) filter (where status = 'scheduled' and scheduled_at >= now() - interval '60 minutes'))
      from public.visits where scheduled_at >= d0 and scheduled_at < d1 and status <> 'cancelled'),
    'missed_7d', (select count(*) from public.visits where status = 'missed' and scheduled_at >= d0 - interval '7 days'),
    'alerts', (select jsonb_build_object(
        'urgent_open', count(*) filter (where severity = 'urgent' and status <> 'handled'),
        'open', count(*) filter (where status <> 'handled'),
        'escalated_open', count(*) filter (where escalated_at is not null and status <> 'handled'))
      from public.alerts),
    'invoices', (select jsonb_build_object(
        'overdue_count', count(*) filter (where status = 'overdue'),
        'overdue_inr', coalesce(sum(total_inr) filter (where status = 'overdue'), 0),
        'unpaid_inr', coalesce(sum(total_inr) filter (where status in ('sent', 'overdue')), 0),
        'paid_this_month_inr', coalesce(sum(total_inr) filter (where status = 'paid' and paid_at >= date_trunc('month', d0)), 0))
      from public.invoices),
    'clients', (select jsonb_build_object('active', count(*) filter (where status = 'active'),
                                          'draft', count(*) filter (where status = 'draft'))
      from public.clients),
    'nurses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.nurse_id, 'name', l.full_name, 'active_clients', l.active_clients, 'cap', l.max_active_clients,
        'today_total', (select count(*) from public.visits v where v.nurse_id = l.nurse_id and v.scheduled_at >= d0 and v.scheduled_at < d1 and v.status <> 'cancelled'),
        'today_done', (select count(*) from public.visits v where v.nurse_id = l.nurse_id and v.scheduled_at >= d0 and v.scheduled_at < d1 and v.status = 'completed'))
        order by l.full_name)
      from public.nurse_load l join public.profiles p on p.id = l.nurse_id and p.is_active), '[]'::jsonb),
    'unread_messages', (select count(*) from public.messages m join public.profiles p on p.id = m.sender_id
                         where m.read_by_admin_at is null and p.role = 'family')
  );
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    -- 06:00 IST on the 1st = 00:30 UTC.
    perform cron.schedule('month-start', '30 0 1 * *', 'select public.run_month_start()');
    -- 09:00 IST daily = 03:30 UTC.
    perform cron.schedule('invoice-reminders', '30 3 * * *', 'select public.invoice_reminders()');
  end if;
end $$;
