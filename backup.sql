-- =====================================================================
-- Нічна резервна копія CRM
-- ---------------------------------------------------------------------
-- backup_export(ключ) віддає весь вміст бази одним JSON: усі таблиці схеми public, перелік
-- співробітників (лише id та email) і опис будови бази (колонки, функції, правила доступу, індекси).
-- Щоночі її викликає GitHub Actions із закритого репозиторію й складає файл туди ж.
--
-- Чого в копії НЕМАЄ навмисно:
--   • токенів каналів (таблиця channel_secrets) — після відновлення канали підключаються заново;
--   • запрошень персоналу (staff_invites) — невикористане запрошення є ключем доступу;
--   • ключів Checkbox (legal_entities.checkbox_pin, checkbox_license_key) та будь-яких колонок
--     з назвою на кшталт token / secret / password / api_key;
--   • службових ключів (схема private) і паролів співробітників;
--   • самих фото: вони лежать у сховищі окремо, у копії лише посилання на них.
-- Перед віддачею функція перевіряє, що жодне значення ключа чи токена не потрапило в текст копії.
--
-- Ключ лежить у private.app_secrets ('backup'); без нього функція нічого не віддає.
-- Файл можна запускати повторно.
-- =====================================================================

create or replace function public.backup_export(p_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set statement_timeout = '120s' as $$
declare
  skip_tables constant text[] := array['channel_secrets', 'staff_invites'];
  secret_col  constant text := '(token|secret|passw|_pin$|^pin$|api_?key|license_key)';
  t record; drop_cols text[]; rws jsonb; n bigint;
  tables jsonb := '{}'; counts jsonb := '{}'; dropped jsonb := '{}'; total bigint := 0;
  res jsonb; txt text; leaked int;
begin
  if p_key is null or length(p_key) < 32
     or not exists (select 1 from private.app_secrets where key = 'backup' and value = p_key) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  for t in select c.relname as name from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
            where ns.nspname = 'public' and c.relkind = 'r' and c.relname <> all (skip_tables) order by 1 loop
    select coalesce(array_agg(column_name::text), '{}') into drop_cols from information_schema.columns
     where table_schema = 'public' and table_name = t.name and column_name ~* secret_col;
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - $1), ''[]''::jsonb), count(*) from public.%I x', t.name)
      into rws, n using drop_cols;
    tables := tables || jsonb_build_object(t.name, rws);
    counts := counts || jsonb_build_object(t.name, n);
    if cardinality(drop_cols) > 0 then dropped := dropped || jsonb_build_object(t.name, to_jsonb(drop_cols)); end if;
    total := total + n;
  end loop;

  res := jsonb_build_object(
    'meta', jsonb_build_object('app', 'White Flo CRM', 'format', 1, 'at', now(), 'rows', total, 'counts', counts,
                               'skipped_tables', to_jsonb(skip_tables), 'skipped_columns', dropped),
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'created_at', created_at) order by created_at), '[]') from auth.users),
    'schema', jsonb_build_object(
      'columns', (select jsonb_object_agg(table_name, cols) from (
          select table_name::text, jsonb_agg(jsonb_build_object('name', column_name, 'type', udt_name, 'null', is_nullable = 'YES',
                   'default', column_default, 'identity', is_identity = 'YES', 'generated', is_generated <> 'NEVER') order by ordinal_position) cols
            from information_schema.columns where table_schema = 'public' group by table_name) c),
      'constraints', (select coalesce(jsonb_agg(jsonb_build_object('table', cl.relname, 'name', co.conname, 'def', pg_get_constraintdef(co.oid)) order by cl.relname, co.conname), '[]')
            from pg_constraint co join pg_class cl on cl.oid = co.conrelid join pg_namespace ns on ns.oid = cl.relnamespace where ns.nspname = 'public'),
      'indexes', (select coalesce(jsonb_agg(indexdef order by indexname), '[]') from pg_indexes where schemaname = 'public'),
      'policies', (select coalesce(jsonb_agg(to_jsonb(p) order by tablename, policyname), '[]') from pg_policies p where schemaname in ('public', 'storage')),
      'triggers', (select coalesce(jsonb_agg(pg_get_triggerdef(tg.oid) order by tg.tgname), '[]')
            from pg_trigger tg join pg_class cl on cl.oid = tg.tgrelid join pg_namespace ns on ns.oid = cl.relnamespace
           where not tg.tgisinternal and ns.nspname in ('public', 'auth')),
      'functions', (select coalesce(jsonb_agg(pg_get_functiondef(pr.oid) order by pr.proname, pr.oid), '[]')
            from pg_proc pr join pg_namespace ns on ns.oid = pr.pronamespace
           where ns.nspname in ('public', 'private') and pr.prokind in ('f', 'p')
             and not exists (select 1 from pg_depend d where d.objid = pr.oid and d.deptype = 'e'))),
    'tables', tables);

  -- розклад фонових завдань (якщо pg_cron увімкнено)
  if to_regclass('cron.job') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''name'', jobname, ''schedule'', schedule, ''command'', command, ''active'', active) order by jobname), ''[]'') from cron.job' into rws;
    res := jsonb_set(res, '{schema,cron}', rws);
  end if;

  -- запобіжник: жодне значення ключа чи токена не має опинитися в копії
  txt := res::text;
  select count(*) into leaked from (
      select value as v from private.app_secrets
      union all select token from channel_secrets
      union all select webhook_secret from channel_secrets
      union all select verify_token from channel_secrets
      union all select token from staff_invites where used_at is null) s
   where v is not null and length(v) >= 12 and position(v in txt) > 0;
  if leaked > 0 then
    insert into sync_log (kind, ok, summary) values ('backup', false, jsonb_build_object('error', 'у копію потрапило значення ключа або токена — копію не віддано'));
    return jsonb_build_object('error', 'secret value found in export');
  end if;

  insert into sync_log (kind, ok, summary) values ('backup', true,
    jsonb_build_object('tables', (select count(*) from jsonb_object_keys(counts)), 'rows', total, 'kb', octet_length(txt) / 1024));
  return res;
end $$;

revoke all on function public.backup_export(text) from public;
grant execute on function public.backup_export(text) to anon, authenticated;
