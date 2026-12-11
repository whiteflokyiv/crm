-- Імпорт фото з вивантаження Telegram: перевірка ключа (ключ синхронізації Flora24) і статистика сховища
create or replace function public.check_import_key(k text) returns boolean language sql security definer set search_path = public, private as $$
  select exists (select 1 from private.app_secrets where key = 'flora' and value = k);
$$;
revoke all on function public.check_import_key(text) from public, anon, authenticated;
create or replace function public.import_stats() returns jsonb language sql security definer set search_path = public, storage as $$
  select jsonb_build_object(
    'storage_mb', (select round(sum((metadata->>'size')::bigint)/1e6) from storage.objects where bucket_id = 'photos'),
    'tgx', (select count(*) from public.photos where external_ref like 'tgx:%'),
    'folders', (select jsonb_agg(jsonb_build_object('name', f.name, 'ref', f.external_ref, 'n', (select count(*) from public.photos p where p.folder_id = f.id))) from public.photo_folders f where f.source = 'telegram'));
$$;
revoke all on function public.import_stats() from public, anon, authenticated;
select 'tgimport-ok' as r, public.import_stats() as s;
