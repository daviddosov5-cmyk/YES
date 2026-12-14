-- Notify a deleted anonymous class account so its open devices can clear local credentials.
-- Run once in the Supabase SQL Editor after the account-tools migration.

create table if not exists public.class_account_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  created_at timestamptz not null default now()
);

alter table public.class_account_events enable row level security;
revoke all on table public.class_account_events from public, anon;
grant select, delete on table public.class_account_events to authenticated;

drop policy if exists "Members can receive their account events" on public.class_account_events;
create policy "Members can receive their account events"
  on public.class_account_events for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Members can clear their account events" on public.class_account_events;
create policy "Members can clear their account events"
  on public.class_account_events for delete to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.notify_deleted_class_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_anonymous is true then
    insert into public.class_account_events (user_id) values (old.id);
  end if;
  return old;
end;
$$;

revoke all on function public.notify_deleted_class_account() from public, anon, authenticated;

drop trigger if exists notify_deleted_class_account on auth.users;
create trigger notify_deleted_class_account
  after delete on auth.users
  for each row execute function public.notify_deleted_class_account();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'class_account_events'
     ) then
    alter publication supabase_realtime add table public.class_account_events;
  end if;
end;
$$;
