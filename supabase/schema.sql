-- CareKagaz database schema (fresh project). Run once in
-- Supabase → SQL Editor → New query → Run.
-- Already ran the first version? Run migrations/002_members_and_owners.sql instead.

create table if not exists public.members (
  id          text primary key,
  owner_id    uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  relation    text not null,
  info        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create table if not exists public.documents (
  id            text primary key,
  owner_id      uuid not null references auth.users (id) on delete cascade,
  member_id     text not null references public.members (id) on delete cascade,
  category      text not null,
  title         text not null,
  issuer        text,
  document_date text,
  expiry_date   text,
  amount        double precision,
  mime_type     text not null,
  data          jsonb not null,
  created_at    timestamptz not null default now()
);

create index if not exists members_owner_idx on public.members (owner_id, created_at);
create index if not exists documents_owner_idx on public.documents (owner_id, created_at desc);
create index if not exists documents_member_idx on public.documents (member_id, created_at desc);
create index if not exists documents_expiry_idx on public.documents (expiry_date);

-- Only the backend (service role key) can touch these tables. The app talks
-- to the backend, never to the tables directly, so no public policies exist.
alter table public.members enable row level security;
alter table public.documents enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on public.members, public.documents to service_role;
revoke all on public.members, public.documents from anon, authenticated;

-- Private bucket for the original photos and PDFs (stored as <owner>/<id>.<ext>).
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;
