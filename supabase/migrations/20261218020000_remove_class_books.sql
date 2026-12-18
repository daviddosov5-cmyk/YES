-- The separate PDF textbook library is no longer part of the app: the 150 new
-- card questions are stored in public.class_card_questions instead.
-- Remove the unused class_books table, storage policies and the class-books bucket.

drop policy if exists "Class members can read book files" on storage.objects;
drop policy if exists "Admins can upload book files" on storage.objects;
drop policy if exists "Admins can update book files" on storage.objects;
drop policy if exists "Admins can delete book files" on storage.objects;

delete from storage.buckets where id = 'class-books';

drop table if exists public.class_books;
