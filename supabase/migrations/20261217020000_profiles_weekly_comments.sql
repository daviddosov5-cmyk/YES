-- Member profiles, weekly leaderboard and comments on approved ideas.

create table if not exists public.class_idea_comments (
  id uuid primary key default gen_random_uuid(),
  idea_id uuid not null references public.class_ideas(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 32),
  body text not null check (char_length(btrim(body)) between 1 and 300),
  created_at timestamptz not null default now()
);

create index if not exists class_idea_comments_idea_created_idx
  on public.class_idea_comments (idea_id, created_at);

alter table public.class_idea_comments enable row level security;
revoke all on table public.class_idea_comments from public, anon, authenticated;
grant select, insert, delete on table public.class_idea_comments to authenticated;

drop policy if exists "Members can read comments on visible ideas" on public.class_idea_comments;
create policy "Members can read comments on visible ideas"
  on public.class_idea_comments for select to authenticated
  using (
    exists (
      select 1
      from public.class_ideas as idea
      where idea.id = idea_id
        and (
          idea.status = 'approved'
          or idea.author_id = (select auth.uid())
          or (select public.is_class_admin())
        )
    )
  );

drop policy if exists "Members can comment on approved ideas" on public.class_idea_comments;
create policy "Members can comment on approved ideas"
  on public.class_idea_comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and char_length(btrim(body)) between 1 and 300
    and exists (
      select 1
      from public.class_ideas as idea
      where idea.id = idea_id
        and idea.status = 'approved'
    )
  );

drop policy if exists "Authors and admins can remove comments" on public.class_idea_comments;
create policy "Authors and admins can remove comments"
  on public.class_idea_comments for delete to authenticated
  using (
    author_id = (select auth.uid())
    or (select public.is_class_admin())
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'class_idea_comments'
     ) then
    alter publication supabase_realtime add table public.class_idea_comments;
  end if;
end;
$$;

create index if not exists class_card_attempts_account_created_idx
  on public.class_card_attempts (account_login, created_at desc);
create index if not exists class_card_attempts_user_created_idx
  on public.class_card_attempts (user_id, created_at desc);

drop function if exists public.get_class_card_leaderboard();

create or replace function public.get_class_card_leaderboard()
returns table(rank_position bigint, user_id uuid, display_name text, points integer, is_current_user boolean)
language sql stable security definer set search_path = ''
as $$
  with caller as (
    select d.login as account_login
    from public.portal_account_devices as d
    where d.auth_user_id = (select auth.uid())
    order by d.created_at desc, d.login
    limit 1
  ), all_scores as (
    select
      a.account_login::text as score_key,
      (
        select d.auth_user_id
        from public.portal_account_devices as d
        where d.login = a.account_login
        order by d.created_at desc, d.auth_user_id
        limit 1
      ) as profile_user_id,
      a.nickname as display_name,
      greatest(0, a.points) as points,
      a.account_login = (select c.account_login from caller as c) as is_current_user
    from public.class_card_account_scores as a
    union all
    select
      'device:' || s.user_id::text as score_key,
      s.user_id as profile_user_id,
      s.nickname as display_name,
      greatest(0, s.points) as points,
      s.user_id = (select auth.uid()) as is_current_user
    from public.class_card_scores as s
    where not exists (
      select 1 from public.portal_account_devices as d where d.auth_user_id = s.user_id
    )
  ), ranked as (
    select
      row_number() over (order by a.points desc, a.display_name asc, a.score_key asc) as position,
      a.profile_user_id,
      a.display_name,
      a.points,
      a.is_current_user
    from all_scores as a
  )
  select r.position, r.profile_user_id, r.display_name, r.points, r.is_current_user
  from ranked as r
  where r.position <= 10 or r.is_current_user
  order by r.position;
$$;

create or replace function public.get_class_card_weekly_leaderboard()
returns table(rank_position bigint, user_id uuid, display_name text, points integer, is_current_user boolean)
language sql stable security definer set search_path = ''
as $$
  with caller as (
    select d.login as account_login
    from public.portal_account_devices as d
    where d.auth_user_id = (select auth.uid())
    order by d.created_at desc, d.login
    limit 1
  ), recent_attempts as (
    select a.account_login, a.user_id, a.points_delta
    from public.class_card_attempts as a
    where a.created_at >= now() - interval '7 days'
  ), account_totals as (
    select
      r.account_login::text as score_key,
      (
        select d.auth_user_id
        from public.portal_account_devices as d
        where d.login = r.account_login
        order by d.created_at desc, d.auth_user_id
        limit 1
      ) as profile_user_id,
      coalesce(
        (
          select nullif(btrim(s.nickname), '')
          from public.class_card_account_scores as s
          where s.account_login = r.account_login
        ),
        r.account_login
      ) as display_name,
      greatest(0, sum(r.points_delta))::integer as points,
      r.account_login = (select c.account_login from caller as c) as is_current_user
    from recent_attempts as r
    where r.account_login is not null
    group by r.account_login
  ), device_totals as (
    select
      'device:' || r.user_id::text as score_key,
      r.user_id as profile_user_id,
      coalesce(
        (
          select nullif(btrim(s.nickname), '')
          from public.class_card_scores as s
          where s.user_id = r.user_id
        ),
        'Ученик'
      ) as display_name,
      greatest(0, sum(r.points_delta))::integer as points,
      r.user_id = (select auth.uid()) as is_current_user
    from recent_attempts as r
    where r.account_login is null
      and not exists (
        select 1 from public.portal_account_devices as d where d.auth_user_id = r.user_id
      )
    group by r.user_id
  ), all_scores as (
    select * from account_totals
    union all
    select * from device_totals
  ), ranked as (
    select
      row_number() over (order by a.points desc, a.display_name asc, a.score_key asc) as position,
      a.profile_user_id,
      a.display_name,
      a.points,
      a.is_current_user
    from all_scores as a
  )
  select r.position, r.profile_user_id, r.display_name, r.points, r.is_current_user
  from ranked as r
  where r.position <= 10 or r.is_current_user
  order by r.position;
$$;

create or replace function public.get_class_member_profile(target_user_id uuid)
returns table(
  user_id uuid,
  display_name text,
  author_ids uuid[],
  ideas_count bigint,
  reputation bigint,
  card_points integer,
  weekly_points integer,
  is_current_user boolean
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  target_login text;
  member_ids uuid[];
  member_name text;
  total_ideas bigint := 0;
  total_reputation bigint := 0;
  total_points integer;
  week_points integer := 0;
begin
  if target_user_id is null then
    raise exception 'Member id is required' using errcode = '22023';
  end if;

  select d.login into target_login
  from public.portal_account_devices as d
  where d.auth_user_id = target_user_id
  order by d.created_at desc, d.login
  limit 1;

  if target_login is not null then
    select coalesce(array_agg(distinct d.auth_user_id), array[]::uuid[])
    into member_ids
    from public.portal_account_devices as d
    where d.login = target_login;
    if not (target_user_id = any(member_ids)) then
      member_ids := array_append(member_ids, target_user_id);
    end if;
  else
    member_ids := array[target_user_id];
  end if;

  select count(*)::bigint, coalesce(sum(i.votes), 0)::bigint
  into total_ideas, total_reputation
  from public.class_ideas as i
  where i.author_id = any(member_ids)
    and i.status = 'approved';

  if target_login is not null then
    select s.points into total_points
    from public.class_card_account_scores as s
    where s.account_login = target_login;

    select coalesce(sum(a.points_delta), 0)::integer into week_points
    from public.class_card_attempts as a
    where a.account_login = target_login
      and a.created_at >= now() - interval '7 days';

    select nullif(btrim(s.nickname), '') into member_name
    from public.class_card_account_scores as s
    where s.account_login = target_login;
  end if;

  if total_points is null then
    select s.points into total_points
    from public.class_card_scores as s
    where s.user_id = target_user_id;
  end if;

  if target_login is null then
    select coalesce(sum(a.points_delta), 0)::integer into week_points
    from public.class_card_attempts as a
    where a.user_id = target_user_id
      and a.created_at >= now() - interval '7 days';
  end if;

  if member_name is null then
    select nullif(btrim(i.author_name), '') into member_name
    from public.class_ideas as i
    where i.author_id = any(member_ids)
    order by i.created_at desc
    limit 1;
  end if;

  if member_name is null then
    member_name := coalesce(nullif(btrim(target_login), ''), 'Ученик');
  end if;

  return query
    select
      target_user_id,
      member_name,
      member_ids,
      coalesce(total_ideas, 0),
      coalesce(total_reputation, 0),
      greatest(0, least(100000, coalesce(total_points, 0))),
      greatest(0, coalesce(week_points, 0)),
      target_user_id = (select auth.uid());
end;
$$;

revoke all on function public.get_class_card_leaderboard() from public, anon;
revoke all on function public.get_class_card_weekly_leaderboard() from public, anon;
revoke all on function public.get_class_member_profile(uuid) from public, anon;
grant execute on function public.get_class_card_leaderboard() to authenticated;
grant execute on function public.get_class_card_weekly_leaderboard() to authenticated;
grant execute on function public.get_class_member_profile(uuid) to authenticated;
