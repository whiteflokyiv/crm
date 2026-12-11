-- =====================================================================
-- Архів Flora24
-- ---------------------------------------------------------------------
-- Перед відмовою від Flora24 у CRM зберігається все, що там є, «як є»:
-- кожна картка замовлення з усіма вкладками (доставка, клієнт, виконавці),
-- клієнти, інвентаризації, зміни, співробітники, знижки, бонуси, рахунки,
-- зарплата, графік, історія руху складу, звіти тощо.
-- Записує скрипт flora-archive.js зі сторінок Flora24 (лише те, що бачить
-- залогінений користувач). Ключ — той самий, що й для синхронізації.
-- Читати можуть власник і директор. Таблиця в схемі public, тому
-- потрапляє в нічну резервну копію. Файл можна запускати повторно.
-- =====================================================================

create table if not exists flora_archive (
  kind text not null,                 -- order, customer, list, page, doc ...
  key  text not null,                 -- номер замовлення, адреса сторінки тощо
  data jsonb not null,
  at   timestamptz not null default now(),
  primary key (kind, key)
);
alter table flora_archive enable row level security;
drop policy if exists manager_read on flora_archive;
create policy manager_read on flora_archive for select to authenticated using (is_manager());
revoke insert, update, delete on flora_archive from anon, authenticated;

create or replace function flora_archive_put(p_key text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from private.app_secrets where key = 'flora' and value = p_key) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into flora_archive (kind, key, data, at)
  select x->>'kind', x->>'key', x->'data', now() from jsonb_array_elements(p_items) x
   where coalesce(x->>'kind', '') <> '' and coalesce(x->>'key', '') <> '' and x->'data' is not null
  on conflict (kind, key) do update set data = excluded.data, at = excluded.at;
  get diagnostics n = row_count;
  return jsonb_build_object('saved', n, 'total', (select count(*) from flora_archive));
end $$;
revoke all on function flora_archive_put(text, jsonb) from public;
grant execute on function flora_archive_put(text, jsonb) to anon, authenticated;

-- фото з архіву (storage.flora24.online): список, який по черзі копіює функція inbox-poll у сховище CRM (photos/flora-archive/…)
create table if not exists flora_archive_files (
  src text primary key,                -- адреса у Flora24
  url text,                            -- копія в CRM (порожньо — ще не скопійовано)
  bytes int, tries int not null default 0, note text,
  at timestamptz not null default now()
);
alter table flora_archive_files enable row level security;
drop policy if exists manager_read on flora_archive_files;
create policy manager_read on flora_archive_files for select to authenticated using (is_manager());
create or replace function flora_archive_file_try(p_src text) returns void language sql security definer set search_path = public as $$
  update flora_archive_files set tries = tries + 1 where src = p_src $$;
revoke all on function flora_archive_file_try(text) from public, anon, authenticated;
-- заповнити список усіма фото з архіву (можна запускати повторно)
create or replace function flora_archive_files_fill() returns int language sql security definer set search_path = public as $$
  with u as (
    select distinct x as src from flora_archive, jsonb_array_elements_text(coalesce(data->'images', '[]')) x where x ~ '^https://storage\.flora24\.online/'
  ), ins as (
    insert into flora_archive_files (src, url)
    select u.src, (select photo_url from products where photo_src = u.src and photo_url like '%supabase.co/%' union all select photo_url from bouquets where photo_src = u.src and photo_url like '%supabase.co/%' limit 1)
    from u on conflict (src) do nothing returning 1)
  select count(*)::int from ins $$;
revoke all on function flora_archive_files_fill() from public, anon, authenticated;
grant execute on function flora_archive_file_try(text) to service_role;

-- які сторінки вже є в архіві (щоб після перерви продовжити, а не почати спочатку)
create or replace function flora_archive_paths(p_key text, p_kind text) returns text[]
language plpgsql security definer stable set search_path = public as $$
begin
  if not exists (select 1 from private.app_secrets where key = 'flora' and value = p_key) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (select coalesce(array_agg(data->>'path'), '{}') from flora_archive where kind = p_kind and data ? 'path');
end $$;
revoke all on function flora_archive_paths(text, text) from public;
grant execute on function flora_archive_paths(text, text) to anon, authenticated;
