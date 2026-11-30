-- Fasting blood sugar is judged on a tighter range than a random reading (found in end-to-end
-- testing: a fasting 182 mg/dL raised no flag). PLACEHOLDER range for the doctor to confirm.
-- Kept identical to FASTING_SUGAR_RANGE in packages/shared/src/vitals.ts.
create or replace function public.fasting_sugar_range() returns jsonb
language sql immutable as $$
  select '{"min": 70, "max": 130, "urgentMin": 60, "urgentMax": 300}'::jsonb
$$;

create or replace function public.evaluate_vitals(p_reading jsonb, p_custom jsonb default null)
returns table (key text, value numeric, severity public.alert_severity, direction text)
language plpgsql immutable as $$
declare
  k text;
  r jsonb;
  v numeric;
begin
  for k, r in select * from jsonb_each(public.default_vital_ranges()) loop
    if k = 'blood_sugar' and coalesce((p_reading ->> 'blood_sugar_fasting')::boolean, false) then
      r := public.fasting_sugar_range();
    else
      r := r || coalesce(p_custom -> k, '{}'::jsonb);
    end if;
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
