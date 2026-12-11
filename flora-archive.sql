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
