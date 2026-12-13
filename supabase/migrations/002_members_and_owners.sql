-- Adds sign-in: family members per user, and every document owned by a user.
-- Run once in Supabase → SQL Editor → New query → Run.

create table if not exists public.members (
  id          text primary key,
  owner_id    uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  relation    text not null,
  created_at  timestamptz not null default now()
);

-- Old test documents had no owner; clear them before owners become required.
delete from public.documents;

alter table public.documents
  add column if not exists owner_id uuid not null references auth.users (id) on delete cascade;

alter table public.documents
  drop constraint if exists documents_member_fk,
  add constraint documents_member_fk foreign key (member_id) references public.members (id) on delete cascade;

create index if not exists members_owner_idx on public.members (owner_id, created_at);
create index if not exists documents_owner_idx on public.documents (owner_id, created_at desc);

alter table public.members enable row level security;

grant select, insert, update, delete on public.members to service_role;
revoke all on public.members from anon, authenticated;
