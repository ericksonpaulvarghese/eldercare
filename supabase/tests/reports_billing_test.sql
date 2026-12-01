-- Reports, invoices, reminders, dashboard (US-29, US-30, US-31).
begin;

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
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

insert into public.invitations (role, full_name, phone) values ('admin', 'Owner', '+919800000001'), ('nurse', 'Anu', '+919800000002');
insert into public.clients (id, full_name, status, consent_document_path, plan_id)
select 'c0000000-0000-0000-0000-000000000001', 'Mary Joseph', 'active', 'x.pdf', id from public.plans where visits_per_week = 2;
insert into public.invitations (role, full_name, phone, client_id, is_billing_contact)
values ('family', 'Son', '+971500000005', 'c0000000-0000-0000-0000-000000000001', true);
insert into auth.users (id, phone) values
  ('a0000000-0000-0000-0000-000000000001', '919800000001'),
  ('a0000000-0000-0000-0000-000000000002', '919800000002'),
  ('a0000000-0000-0000-0000-000000000005', '971500000005');
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000002';

-- October 2026 activity (IST)
insert into public.visits (id, client_id, nurse_id, scheduled_at, status, check_in_at, check_out_at, nurse_summary, is_extra) values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   '2026-10-05 10:00+05:30', 'completed', '2026-10-05 10:02+05:30', '2026-10-05 10:32+05:30', 'Stable', false),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   '2026-10-12 10:00+05:30', 'completed', '2026-10-12 10:00+05:30', '2026-10-12 10:20+05:30', 'Good appetite', true),
  ('d0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   '2026-10-19 10:00+05:30', 'missed', null, null, null, false),
  ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
   '2026-11-01 00:10+05:30', 'completed', '2026-11-01 00:10+05:30', '2026-11-01 00:30+05:30', 'November visit', false);
insert into public.vitals (client_id, visit_id, recorded_at, bp_systolic, bp_diastolic, weight_kg, out_of_range) values
  ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', '2026-10-05 10:05+05:30', 130, 80, 62.0, '{}'),
  ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', '2026-10-12 10:05+05:30', 160, 90, 61.5, '{bp_systolic}');
insert into public.medicines (id, client_id, name) values ('b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'Metformin');
insert into public.medicine_checks (visit_id, medicine_id, client_id, status) values
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'taken'),
  ('d0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'missed');

-- US-29 report
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.build_monthly_report('c0000000-0000-0000-0000-000000000001', '2026-10-01');
  raise exception 'FAILED: nurse built report';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - only admins build reports';
end $$;

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select (public.build_monthly_report('c0000000-0000-0000-0000-000000000001', '2026-10-20')).id as rep \gset
select summary as s from public.monthly_reports where id = :'rep' \gset
select pg_temp.expect((:'s'::jsonb #>> '{visits,planned}')::int = 3, 'report counts October visits by IST (not the 1 Nov 00:10 one)');
select pg_temp.expect((:'s'::jsonb #>> '{visits,completed}')::int = 2 and (:'s'::jsonb #>> '{visits,missed}')::int = 1, 'completed and missed counted');
select pg_temp.expect((:'s'::jsonb #>> '{visits,avg_minutes}')::int = 25, 'average visit length 25 min');
select pg_temp.expect((:'s'::jsonb #>> '{adherence,percent}')::int = 50, 'adherence 50%');
select pg_temp.expect((:'s'::jsonb #>> '{vitals,bp_systolic,max}')::int = 160, 'vitals max included');
select pg_temp.expect((:'s'::jsonb #>> '{vitals,weight_kg,last}')::numeric = 61.5, 'weight change included');
select pg_temp.expect(jsonb_array_length(:'s'::jsonb -> 'nurse_summaries') = 2, 'nurse summaries included');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select count(*) from public.monthly_reports) = 0, 'family cannot see a draft report');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select public.send_monthly_report(:'rep', 'A good month overall.');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select nurse_summary from public.monthly_reports where id = :'rep') = 'A good month overall.', 'family sees the sent report');
select pg_temp.expect(exists (select 1 from public.notifications where title like 'Monthly care report%'), 'family is notified of the report');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select public.build_monthly_report('c0000000-0000-0000-0000-000000000001', '2026-10-01');
select pg_temp.expect((select nurse_summary from public.monthly_reports where id = :'rep') = 'A good month overall.', 'a sent report is not rebuilt');

-- US-30 invoice for November: plan + 1 extra visit in October + 18% GST
select (public.build_invoice('c0000000-0000-0000-0000-000000000001', '2026-11-01')).id as inv \gset
select pg_temp.expect((select subtotal_inr from public.invoices where id = :'inv') = 7999 + 900, 'invoice = plan + extra visit');
select pg_temp.expect((select gst_inr from public.invoices where id = :'inv') = 1601.82, 'GST 18%');
select pg_temp.expect((select total_inr from public.invoices where id = :'inv') = 10500.82, 'total with GST');
select pg_temp.expect((select billed_to from public.invoices where id = :'inv') = 'a0000000-0000-0000-0000-000000000005', 'billed to the billing contact');
select public.build_invoice('c0000000-0000-0000-0000-000000000001', '2026-11-15');
select pg_temp.expect((select count(*) from public.invoices) = 1 and (select count(*) from public.invoice_lines) = 2, 'rebuilding does not duplicate');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select count(*) from public.invoices) = 0, 'family cannot see a draft invoice');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select public.mark_invoice_sent(:'inv', 'plink_123', 'https://rzp.io/i/abc');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select count(*) from public.invoices) = 1 and (select count(*) from public.invoice_lines) = 2, 'family sees the sent invoice and lines');
do $$ begin
  perform public.mark_invoice_paid((select id from public.invoices limit 1));
  raise exception 'FAILED: family marked paid';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - family cannot mark an invoice paid';
end $$;

-- Reminders day 5 and 10, overdue after due date (due 8 Nov, as if it was sent on 1 Nov)
select pg_temp.act_as_system();
update public.invoices set due_on = '2026-11-08' where id = :'inv';
select pg_temp.expect(public.invoice_reminders('2026-11-03') = 0, 'no reminder before day 5');
select pg_temp.expect(public.invoice_reminders('2026-11-05') = 1, 'reminder on day 5');
select pg_temp.expect(public.invoice_reminders('2026-11-06') = 0, 'only one reminder until day 10');
select pg_temp.expect(public.invoice_reminders('2026-11-10') = 1, 'second reminder on day 10');
select pg_temp.expect((select status from public.invoices where id = :'inv') = 'overdue', 'overdue after the due date');
select public.mark_invoice_paid(:'inv');
select pg_temp.expect((select status from public.invoices where id = :'inv') = 'paid', 'payment marks it paid');
select pg_temp.expect(public.invoice_reminders('2026-11-20') = 0, 'no reminders once paid');

-- Month start job
select pg_temp.expect((public.run_month_start('2026-12-01') ->> 'invoices')::int = 1, 'month start raises invoices for active clients');
select pg_temp.expect(exists (select 1 from public.monthly_reports where month = '2026-11-01'), 'month start builds last month''s report');

-- US-31 dashboard
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select pg_temp.expect((public.owner_dashboard() #>> '{clients,active}')::int = 1, 'dashboard counts active clients');
select pg_temp.expect(jsonb_array_length(public.owner_dashboard() -> 'nurses') = 1, 'dashboard lists nurse load');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
do $$ begin
  perform public.owner_dashboard();
  raise exception 'FAILED: family read dashboard';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - dashboard is admin only';
end $$;

rollback;
