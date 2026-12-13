-- Emergency card: blood group, allergies, contact and so on, per family member.
alter table public.members add column if not exists info jsonb not null default '{}'::jsonb;
