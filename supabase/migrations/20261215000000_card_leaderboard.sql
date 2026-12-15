create table if not exists public.class_card_scores (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 32),
  points integer not null default 0 check (points between -10000 and 100000),
  updated_at timestamptz not null default now()
);

alter table public.class_card_scores enable row level security;
revoke all on table public.class_card_scores from public, anon, authenticated;

create or replace function public.save_class_card_score(target_points integer, target_nickname text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  clean_nickname text;
begin
  if caller_id is null then
    raise exception 'Authentication required';
  end if;

  if target_points is null or target_points < -10000 or target_points > 100000 then
    raise exception 'Invalid score';
  end if;

  clean_nickname := left(regexp_replace(btrim(coalesce(target_nickname, '')), '\s+', ' ', 'g'), 32);
  if clean_nickname = '' then
    clean_nickname := 'Без ника';
  end if;

  insert into public.class_card_scores (user_id, nickname, points, updated_at)
  values (caller_id, clean_nickname, target_points, now())
  on conflict (user_id) do update
    set nickname = excluded.nickname,
        points = excluded.points,
        updated_at = now();
end;
$$;

create or replace function public.get_class_card_leaderboard()
returns table(rank_position bigint, display_name text, points integer, is_current_user boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with ranked as (
    select
      row_number() over (order by s.points desc, s.nickname asc, s.user_id asc) as position,
      s.user_id,
      s.nickname,
      s.points
    from public.class_card_scores as s
  )
  select
    ranked.position,
    ranked.nickname,
    ranked.points,
    ranked.user_id = (select auth.uid())
  from ranked
  where ranked.position <= 10 or ranked.user_id = (select auth.uid())
  order by ranked.position;
$$;

revoke all on function public.save_class_card_score(integer, text) from public, anon;
revoke all on function public.get_class_card_leaderboard() from public, anon;
grant execute on function public.save_class_card_score(integer, text) to authenticated;
grant execute on function public.get_class_card_leaderboard() to authenticated;
