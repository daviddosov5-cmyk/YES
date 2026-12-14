-- Shared data for the 6B class portal.
-- Run once in Supabase SQL Editor after creating a project.

create table if not exists public.class_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.class_admins enable row level security;
revoke all on table public.class_admins from anon, authenticated;

create or replace function public.is_class_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.class_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_class_admin() from public, anon;
grant execute on function public.is_class_admin() to authenticated;

create table if not exists public.class_ideas (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 70),
  details text not null default '' check (char_length(details) <= 500),
  category text not null check (category in ('15 минутка', 'Набор карточек')),
  author_name text not null check (char_length(author_name) between 1 and 20),
  author_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved')),
  votes integer not null default 0 check (votes >= 0),
  created_at timestamptz not null default now()
);

alter table public.class_ideas enable row level security;
grant select, insert, update, delete on public.class_ideas to authenticated;

drop policy if exists "Class members can read ideas" on public.class_ideas;
create policy "Class members can read ideas"
  on public.class_ideas for select to authenticated using (true);

drop policy if exists "Members can suggest ideas" on public.class_ideas;
create policy "Members can suggest ideas"
  on public.class_ideas for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and status = 'pending'
    and votes = 0
  );

drop policy if exists "Admins can moderate ideas" on public.class_ideas;
create policy "Admins can moderate ideas"
  on public.class_ideas for update to authenticated
  using ((select public.is_class_admin()))
  with check ((select public.is_class_admin()));

drop policy if exists "Admins can remove ideas" on public.class_ideas;
create policy "Admins can remove ideas"
  on public.class_ideas for delete to authenticated
  using ((select public.is_class_admin()));

create table if not exists public.class_idea_votes (
  idea_id uuid not null references public.class_ideas (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, user_id)
);

alter table public.class_idea_votes enable row level security;
grant select, insert, delete on public.class_idea_votes to authenticated;

drop policy if exists "Members can see their votes" on public.class_idea_votes;
create policy "Members can see their votes"
  on public.class_idea_votes for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Members can vote once" on public.class_idea_votes;
create policy "Members can vote once"
  on public.class_idea_votes for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Members can remove their vote" on public.class_idea_votes;
create policy "Members can remove their vote"
  on public.class_idea_votes for delete to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.update_class_idea_vote_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.class_ideas set votes = votes + 1 where id = new.idea_id;
    return new;
  end if;

  update public.class_ideas set votes = greatest(votes - 1, 0) where id = old.idea_id;
  return old;
end;
$$;

drop trigger if exists class_idea_vote_count on public.class_idea_votes;
create trigger class_idea_vote_count
  after insert or delete on public.class_idea_votes
  for each row execute function public.update_class_idea_vote_count();

create table if not exists public.flashcard_sets (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  subject text not null check (char_length(subject) between 1 and 80),
  grade smallint not null default 6 check (grade = 6),
  city text not null default 'Астана',
  published boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

alter table public.flashcard_sets enable row level security;
grant select, insert, update, delete on public.flashcard_sets to authenticated;

drop policy if exists "Members can read published card sets" on public.flashcard_sets;
create policy "Members can read published card sets"
  on public.flashcard_sets for select to authenticated
  using (published or (select public.is_class_admin()));

drop policy if exists "Admins manage card sets" on public.flashcard_sets;
create policy "Admins manage card sets"
  on public.flashcard_sets for all to authenticated
  using ((select public.is_class_admin()))
  with check ((select public.is_class_admin()));

create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.flashcard_sets (id) on delete cascade,
  position integer not null check (position >= 0),
  prompt text not null check (char_length(prompt) between 1 and 1000),
  options text[] not null check (cardinality(options) between 2 and 6),
  answer_index integer not null check (answer_index >= 0 and answer_index < cardinality(options)),
  explanation text not null default '' check (char_length(explanation) <= 1500),
  unique (set_id, position)
);

alter table public.flashcards enable row level security;
grant select, insert, update, delete on public.flashcards to authenticated;

drop policy if exists "Members can read published flashcards" on public.flashcards;
create policy "Members can read published flashcards"
  on public.flashcards for select to authenticated
  using (
    exists (
      select 1 from public.flashcard_sets s
      where s.id = set_id and (s.published or (select public.is_class_admin()))
    )
  );

drop policy if exists "Admins manage flashcards" on public.flashcards;
create policy "Admins manage flashcards"
  on public.flashcards for all to authenticated
  using ((select public.is_class_admin()))
  with check ((select public.is_class_admin()));

create table if not exists public.class_books (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  subject text not null check (char_length(subject) between 1 and 80),
  storage_path text not null unique,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references auth.users (id) on delete set null
);

alter table public.class_books enable row level security;
grant select, insert, update, delete on public.class_books to authenticated;

drop policy if exists "Members can list class books" on public.class_books;
create policy "Members can list class books"
  on public.class_books for select to authenticated using (true);

drop policy if exists "Admins manage class books" on public.class_books;
create policy "Admins manage class books"
  on public.class_books for all to authenticated
  using ((select public.is_class_admin()))
  with check ((select public.is_class_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('class-books', 'class-books', false, 26214400, array['application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Class members can read book files" on storage.objects;
create policy "Class members can read book files"
  on storage.objects for select to authenticated
  using (bucket_id = 'class-books');

drop policy if exists "Admins can upload book files" on storage.objects;
create policy "Admins can upload book files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'class-books' and (select public.is_class_admin()));

drop policy if exists "Admins can update book files" on storage.objects;
create policy "Admins can update book files"
  on storage.objects for update to authenticated
  using (bucket_id = 'class-books' and (select public.is_class_admin()))
  with check (bucket_id = 'class-books' and (select public.is_class_admin()));

drop policy if exists "Admins can delete book files" on storage.objects;
create policy "Admins can delete book files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'class-books' and (select public.is_class_admin()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'class_ideas'
     ) then
    alter publication supabase_realtime add table public.class_ideas;
  end if;
end;
$$;

-- Promote the intended admin after the admin device signs in once:
--   select id, created_at from auth.users where is_anonymous order by created_at desc;
--   insert into public.class_admins (user_id) values ('<that-user-uuid>');
