-- ZELFX Evergreen: database update 4 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- Fixes from the full QA sweep: the schedule follows changed visit days, a late check-in closes
-- its 'Visit not started' alert, and a sent invoice always gives at least 7 days to pay.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

-- ---------------------------------------------------------------------------
-- 1. Changing an active client's visit days, visit time or plan left the old visits in place:
--    the nurse kept going on the old days (and on the new ones once the schedule was filled
--    again), at the old time. Now the regular visits from tomorrow on are cancelled and the
--    next 4 weeks are scheduled again with the new days, time and plan. One-off visits stay.
-- ---------------------------------------------------------------------------
create or replace function public.follow_primary_nurse() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tomorrow timestamptz := (((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp) at time zone 'Asia/Kolkata';
begin
  if new.primary_nurse_id is distinct from old.primary_nurse_id then
    update public.visits set nurse_id = new.primary_nurse_id
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status in ('paused', 'ended') and old.status = 'active' then
    update public.visits set status = 'cancelled', cancelled_reason = 'Client ' || new.status
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status = 'active' and old.status = 'active'
     and (new.preferred_days is distinct from old.preferred_days
          or new.preferred_time is distinct from old.preferred_time
          or new.plan_id is distinct from old.plan_id) then
    -- "Client ..." reasons free the day again for generate_visits().
    update public.visits set status = 'cancelled', cancelled_reason = 'Client schedule changed'
     where client_id = new.id and status = 'scheduled' and not is_extra and scheduled_at >= tomorrow;
    perform public.generate_visits(new.id, 4);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. A late check-in left the "Visit not started" alert open for ever, so the dashboard kept
--    counting it. It now closes itself with the time the nurse arrived.
-- ---------------------------------------------------------------------------
create or replace function public.close_missed_visit_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.check_in_at is not null and old.check_in_at is null then
    update public.alerts set
      status = 'handled', handled_at = now(),
      outcome = 'The nurse checked in at ' || to_char(new.check_in_at at time zone 'Asia/Kolkata', 'HH24:MI') || ' IST.',
      acknowledged_at = coalesce(acknowledged_at, now())
     where visit_id = new.id and kind = 'missed_visit' and status <> 'handled';
  end if;
  return new;
end $$;

drop trigger if exists visits_close_missed_alert on public.visits;
create trigger visits_close_missed_alert after update of check_in_at on public.visits
  for each row execute function public.close_missed_visit_alert();

-- ---------------------------------------------------------------------------
-- 3. An invoice raised or sent after the 7th was already past its due date (due = 8th of the
--    month), so it went straight to "overdue" and the family got a reminder the next morning.
--    When an invoice is first sent, the family now gets at least 7 days to pay.
-- ---------------------------------------------------------------------------
create or replace function public.mark_invoice_sent(p_invoice uuid, p_link_id text default null, p_link_url text default null)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set
         due_on = case when status = 'draft' then greatest(due_on, today + 7) else due_on end,
         status = 'sent',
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
