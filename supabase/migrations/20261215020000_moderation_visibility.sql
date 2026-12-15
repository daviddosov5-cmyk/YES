-- Hide unapproved suggestions from other class members and block voting until approval.

drop policy if exists "Class members can read ideas" on public.class_ideas;
drop policy if exists "Members can read approved or own ideas" on public.class_ideas;
create policy "Members can read approved or own ideas"
  on public.class_ideas for select to authenticated
  using (
    status = 'approved'
    or author_id = (select auth.uid())
    or (select public.is_class_admin())
  );

drop policy if exists "Members can vote once" on public.class_idea_votes;
drop policy if exists "Members can vote once on approved ideas" on public.class_idea_votes;
create policy "Members can vote once on approved ideas"
  on public.class_idea_votes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.class_ideas as idea
      where idea.id = class_idea_votes.idea_id
        and idea.status = 'approved'
    )
  );

-- Remove any old votes cast while suggestions were pending and reconcile totals.
delete from public.class_idea_votes as vote
using public.class_ideas as idea
where vote.idea_id = idea.id and idea.status = 'pending';

update public.class_ideas as idea
set votes = (
  select count(*)::integer
  from public.class_idea_votes as vote
  where vote.idea_id = idea.id
);
