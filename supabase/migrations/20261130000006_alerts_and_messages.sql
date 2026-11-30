-- Milestone 3: alert fan-out, escalation, emergency button, doctor handling, messages.
-- Stories: US-20, US-21, US-22, US-26, US-28.

create type public.notify_channel as enum ('in_app', 'push', 'sms', 'whatsapp', 'call');
create type public.notify_status as enum ('pending', 'sent', 'failed', 'skipped');

-- One row per person per channel. The app shows in_app rows; the `notify` edge function
-- delivers the rest (push, SMS, WhatsApp, phone call) and records the result.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  alert_id uuid references public.alerts (id) on delete cascade,
  message_id uuid references public.messages (id) on delete cascade,
  channel public.notify_channel not null,
  title text not null,
  body text not null default '',
  link text,
  status public.notify_status not null default 'pending',
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz
);
create index notifications_recipient on public.notifications (recipient_id, created_at desc);
create index notifications_pending on public.notifications (status, created_at) where status = 'pending';

alter table public.notifications enable row level security;
create policy notifications_own on public.notifications for select using (recipient_id = auth.uid());
create policy notifications_mark_read on public.notifications for update using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Queue a notification on each channel for a person.
create or replace function public.queue_notification(
  p_recipient uuid, p_channels public.notify_channel[], p_title text, p_body text,
  p_client uuid default null, p_alert uuid default null, p_message uuid default null, p_link text default null
) returns void language sql security definer set search_path = public as $$
  insert into public.notifications (recipient_id, client_id, alert_id, message_id, channel, title, body, link, status)
  select p_recipient, p_client, p_alert, p_message, ch, p_title, p_body, p_link,
         case when ch = 'in_app' then 'sent'::public.notify_status else 'pending' end
    from unnest(p_channels) ch
$$;

-- Who hears about an alert (US-20):
--   Watch  -> family + admins (in-app, push, WhatsApp for family)
--   Urgent -> doctors + admins + family (in-app, push, SMS; WhatsApp for family)
create or replace function public.fan_out_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cname text;
  r record;
  title text;
begin
  select full_name into cname from public.clients where id = new.client_id;
  title := cname || ': ' || new.title;

  for r in select id from public.profiles where role = 'admin' and is_active loop
    perform public.queue_notification(r.id,
      case when new.severity = 'urgent' then array['in_app', 'push', 'sms']::public.notify_channel[]
           else array['in_app', 'push']::public.notify_channel[] end,
      title, coalesce(new.details, ''), new.client_id, new.id, null, '/admin/alerts/' || new.id);
  end loop;

  -- Low-stock and missed-visit alerts are operational: admin first, family gets low-stock only.
  if new.kind <> 'missed_visit' then
    for r in select f.family_member_id as id from public.family_links f
              join public.profiles p on p.id = f.family_member_id and p.is_active
             where f.client_id = new.client_id loop
      perform public.queue_notification(r.id,
        case when new.severity = 'urgent' then array['in_app', 'push', 'sms', 'whatsapp']::public.notify_channel[]
             else array['in_app', 'push', 'whatsapp']::public.notify_channel[] end,
        title, coalesce(new.details, ''), new.client_id, new.id, null, '/family/alerts/' || new.id);
    end loop;
  end if;

  if new.severity = 'urgent' then
    for r in select d.doctor_id as id from public.client_doctors d
              join public.profiles p on p.id = d.doctor_id and p.is_active
             where d.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'sms']::public.notify_channel[],
        title, coalesce(new.details, ''), new.client_id, new.id, null, '/doctor/alerts/' || new.id);
    end loop;
  end if;
  return new;
end $$;

create trigger alerts_fan_out after insert on public.alerts
  for each row execute function public.fan_out_alert();

-- ---------------------------------------------------------------------------
-- Escalation (US-20): an Urgent alert nobody acknowledged in 15 minutes rings the owner.
-- Run every minute or two from pg_cron.
-- ---------------------------------------------------------------------------
create or replace function public.escalate_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare
  a record;
  r record;
  n int := 0;
begin
  for a in
    update public.alerts set escalated_at = now()
     where severity = 'urgent' and status = 'open' and escalated_at is null
       and raised_at < now() - interval '15 minutes'
    returning id, client_id, title
  loop
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['call', 'sms']::public.notify_channel[],
        'ESCALATED: ' || (select full_name from public.clients where id = a.client_id) || ': ' || a.title,
        'No one has acknowledged this urgent alert for 15 minutes.', a.client_id, a.id, null, '/admin/alerts/' || a.id);
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Emergency button (US-21)
-- ---------------------------------------------------------------------------
create or replace function public.raise_emergency(p_client uuid, p_lat double precision default null,
                                                  p_lng double precision default null, p_note text default null)
returns public.alerts language plpgsql security definer set search_path = public as $$
declare
  a public.alerts;
  v uuid;
begin
  if not public.is_care_team_of(p_client) then raise exception 'not allowed'; end if;
  select id into v from public.visits
   where client_id = p_client and nurse_id = auth.uid() and status = 'in_progress'
   order by check_in_at desc limit 1;
  insert into public.alerts (client_id, visit_id, kind, severity, title, details, latitude, longitude, raised_by)
  values (p_client, v, 'emergency', 'urgent', 'EMERGENCY raised by nurse',
          coalesce(nullif(p_note, ''), 'Nurse pressed the emergency button.')
            || case when p_lat is not null then ' Location: https://maps.google.com/?q=' || p_lat || ',' || p_lng else '' end,
          p_lat, p_lng, auth.uid())
  returning * into a;
  return a;
end $$;

-- ---------------------------------------------------------------------------
-- Handle an alert (US-22, US-28): admin or the client's doctor.
-- ---------------------------------------------------------------------------
create or replace function public.handle_alert(p_alert uuid, p_outcome text, p_advice text default null,
                                               p_prescription_change text default null)
returns public.alerts language plpgsql security definer set search_path = public as $$
declare
  a public.alerts;
begin
  select * into a from public.alerts where id = p_alert;
  if a.id is null or not (public.is_admin() or public.is_doctor_of(a.client_id)) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_outcome), '') = '' then raise exception 'outcome is required'; end if;
  if coalesce(trim(p_advice), '') <> '' then
    insert into public.doctor_notes (client_id, alert_id, doctor_id, advice, prescription_change)
    values (a.client_id, a.id, auth.uid(), trim(p_advice), nullif(trim(coalesce(p_prescription_change, '')), ''));
  end if;
  update public.alerts set
    status = 'handled', handled_by = auth.uid(), handled_at = now(), outcome = trim(p_outcome),
    acknowledged_by = coalesce(acknowledged_by, auth.uid()), acknowledged_at = coalesce(acknowledged_at, now())
  where id = p_alert returning * into a;

  -- Tell the family and the nurse what happened.
  perform public.queue_notification(f.family_member_id, array['in_app', 'push']::public.notify_channel[],
          'Update: ' || a.title, a.outcome, a.client_id, a.id, null, '/family/alerts/' || a.id)
     from public.family_links f where f.client_id = a.client_id;
  if a.raised_by is not null and a.raised_by <> auth.uid() then
    perform public.queue_notification(a.raised_by, array['in_app', 'push']::public.notify_channel[],
            'Handled: ' || a.title, a.outcome || coalesce(' Advice: ' || p_advice, ''), a.client_id, a.id, null, null);
  end if;
  return a;
end $$;

-- ---------------------------------------------------------------------------
-- Messages (US-26): family <-> care team, per client.
-- ---------------------------------------------------------------------------
create or replace function public.fan_out_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender public.profiles;
  cname text;
  r record;
begin
  select * into sender from public.profiles where id = new.sender_id;
  select full_name into cname from public.clients where id = new.client_id;
  if sender.role = 'family' then
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['in_app', 'push']::public.notify_channel[],
        'Message from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname,
        left(new.body, 200), new.client_id, null, new.id, '/admin/messages?client=' || new.client_id);
    end loop;
  else
    for r in select f.family_member_id as id from public.family_links f where f.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
        'Reply from the care team about ' || cname, left(new.body, 200), new.client_id, null, new.id, '/family/messages');
    end loop;
  end if;
  return new;
end $$;

create trigger messages_fan_out after insert on public.messages
  for each row execute function public.fan_out_message();

-- Family can't send on behalf of staff, and staff messages mark the thread read.
create or replace function public.mark_messages_read(p_client uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set read_by_admin_at = now()
   where client_id = p_client and read_by_admin_at is null and public.is_admin()
$$;

-- ---------------------------------------------------------------------------
-- Notification delivery bookkeeping for the edge function (service role only).
-- ---------------------------------------------------------------------------
create or replace view public.pending_notifications with (security_invoker = true) as
  select n.*, p.phone, p.email, p.full_name as recipient_name, p.timezone
    from public.notifications n join public.profiles p on p.id = n.recipient_id
   where n.status = 'pending' and n.attempts < 5;
revoke all on public.pending_notifications from anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    perform cron.schedule('escalate-alerts', '* * * * *', 'select public.escalate_alerts()');
  end if;
end $$;
