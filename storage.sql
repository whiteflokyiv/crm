-- Бакет для фото товаров, букетов и фотоотчётов (запустить после schema.sql)
insert into storage.buckets (id, name, public) values ('photos', 'photos', true) on conflict (id) do nothing;
drop policy if exists photos_staff_upload on storage.objects;
create policy photos_staff_upload on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.is_staff());
drop policy if exists photos_staff_update on storage.objects;
create policy photos_staff_update on storage.objects for update to authenticated using (bucket_id = 'photos' and public.is_staff());
