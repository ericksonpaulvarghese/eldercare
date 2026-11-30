-- New accounts start in a time zone guessed from the phone's country code, so a son in Dubai
-- sees Dubai times without visiting Settings (found in end-to-end testing). Countries that span
-- several zones (US, Canada) keep India time until the person picks theirs in Settings.
create or replace function public.timezone_for_phone(p_phone text) returns text
language sql immutable as $$
  select case
    when d like '91%'  then 'Asia/Kolkata'
    when d like '971%' then 'Asia/Dubai'
    when d like '966%' then 'Asia/Riyadh'
    when d like '974%' then 'Asia/Qatar'
    when d like '965%' then 'Asia/Kuwait'
    when d like '968%' then 'Asia/Muscat'
    when d like '973%' then 'Asia/Bahrain'
    when d like '65%'  then 'Asia/Singapore'
    when d like '44%'  then 'Europe/London'
    when d like '353%' then 'Europe/Dublin'
    when d like '49%'  then 'Europe/Berlin'
    when d like '64%'  then 'Pacific/Auckland'
    else null end
  from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as d) x
$$;

create or replace function public.guess_profile_timezone() returns trigger
language plpgsql as $$
begin
  if new.timezone = 'Asia/Kolkata' then
    new.timezone := coalesce(public.timezone_for_phone(new.phone), new.timezone);
  end if;
  return new;
end $$;

create trigger profiles_guess_timezone before insert on public.profiles
  for each row execute function public.guess_profile_timezone();
