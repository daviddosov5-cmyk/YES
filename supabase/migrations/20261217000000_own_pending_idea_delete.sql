-- Allow authors to delete their own ideas while they are still pending review.
-- Admins can still delete any idea through the existing admin policy.

drop policy if exists "Authors can remove their pending ideas" on public.class_ideas;
create policy "Authors can remove their pending ideas"
  on public.class_ideas for delete to authenticated
  using (
    author_id = (select auth.uid())
    and status = 'pending'
  );
