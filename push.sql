-- =====================================================================
-- Пуш-сповіщення на телефон / комп'ютер (Web Push)
-- ---------------------------------------------------------------------
-- Кожен пристрій, де в CRM натиснули «Увімкнути пуш», записує сюди свою адресу доставки.
-- Функція inbox-poll щохвилини бере нові вхідні повідомлення клієнтів і надсилає пуш
-- усім співробітникам (крім кур'єрів). Ключі VAPID створює сама функція при першому запуску
-- і тримає в private.app_secrets — у браузер віддається лише відкрита частина.
-- Файл можна запускати повторно.
-- =====================================================================
create table if not exists push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now(),
  last_ok timestamptz,
  fails int not null default 0
);
alter table push_subs enable row level security;
drop policy if exists own_read on push_subs;
drop policy if exists own_write on push_subs;
drop policy if exists own_delete on push_subs;
create policy own_read on push_subs for select to authenticated using (user_id = auth.uid());
create policy own_write on push_subs for insert to authenticated with check (user_id = auth.uid() and is_staff());
create policy own_delete on push_subs for delete to authenticated using (user_id = auth.uid());
-- той самий пристрій міг бути підписаний іншим співробітником — переписуємо на поточного
create or replace function push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into push_subs (endpoint, user_id, p256dh, auth, ua) values (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_ua, 200))
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, fails = 0;
end $$;
revoke all on function push_subscribe(text, text, text, text) from public, anon;
grant execute on function push_subscribe(text, text, text, text) to authenticated;

-- відкритий ключ для підписки в браузері
create or replace function push_public_key() returns text language sql stable security definer set search_path = public as $$
  select value from private.app_secrets where key = 'vapid_public' $$;
revoke all on function push_public_key() from public, anon;
grant execute on function push_public_key() to authenticated;

-- службові функції для inbox-poll (лише service_role)
create or replace function push_state() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('pub', (select value from private.app_secrets where key = 'vapid_public'),
                            'priv', (select value from private.app_secrets where key = 'vapid_private'),
                            'last', (select value from private.app_secrets where key = 'push_last')) $$;
create or replace function push_state_set(p_pub text, p_priv text, p_last text) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_pub is not null and p_priv is not null then
    insert into private.app_secrets (key, value) values ('vapid_public', p_pub), ('vapid_private', p_priv) on conflict (key) do nothing;
  end if;
  if p_last is not null then insert into private.app_secrets (key, value) values ('push_last', p_last) on conflict (key) do update set value = excluded.value; end if;
end $$;
revoke all on function push_state() from public, anon, authenticated;
revoke all on function push_state_set(text, text, text) from public, anon, authenticated;
grant execute on function push_state() to service_role;
grant execute on function push_state_set(text, text, text) to service_role;
