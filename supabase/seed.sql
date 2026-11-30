-- Starter data for a fresh project. Safe to run more than once.
insert into public.plans (name, visits_per_week, monthly_price_inr, extra_visit_price_inr)
select * from (values
  ('Basic: 1 visit a week', 1, 4999.00, 900.00),
  ('Standard: 2 visits a week', 2, 7999.00, 900.00),
  ('Plus: 3 visits a week', 3, 10999.00, 900.00)
) as v(name, visits_per_week, monthly_price_inr, extra_visit_price_inr)
where not exists (select 1 from public.plans);

-- First admin: replace the phone number below with the owner's mobile, then sign in with it.
-- insert into public.invitations (role, full_name, phone) values ('admin', 'Owner', '+919800000000');
