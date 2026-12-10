-- =====================================================================
-- Переписки (Instagram, Telegram, Viber, Facebook) + помічник Claude
-- Запускати після schema.sql
-- =====================================================================
set client_min_messages = warning;

create table if not exists channels (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('instagram','telegram','viber','facebook')),
  name text not null,                       -- «Instagram White Flo»
  brand text,                               -- White Flo / Broom Room Flowers
  shop_id uuid references shops(id) on delete set null,
  external_id text,                         -- id акаунта IG / сторінки FB / бота
  username text,
  active boolean not null default true,
  connected_at timestamptz,
  last_error text,
  created_at timestamptz default now()
);

-- Секрети каналів: власник може записати, але ніхто не може прочитати з браузера
create table if not exists channel_secrets (
  channel_id uuid primary key references channels(id) on delete cascade,
  token text,
  webhook_secret text not null default encode(gen_random_bytes(24), 'hex'),
  verify_token text not null default encode(gen_random_bytes(12), 'hex')
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references channels(id) on delete cascade,
  external_user_id text not null,
  name text,
  username text,
  avatar_url text,
  client_id uuid references clients(id) on delete set null,
  status text not null default 'open' check (status in ('open','waiting','done')),
  urgent boolean not null default false,
  urgent_reason text,
  ai_summary text,
  unread int not null default 0,
  last_message_at timestamptz,
  last_message_text text,
  last_direction text,
  last_in_at timestamptz,                   -- останнє вхідне
  last_out_at timestamptz,                  -- остання наша відповідь
  assigned_to uuid references profiles(id) on delete set null,
  created_at timestamptz default now(),
  unique (channel_id, external_user_id)
);
create index if not exists conv_last on conversations (last_message_at desc);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  direction text not null check (direction in ('in','out','note')),
  text text,
  attachments jsonb default '[]',
  external_id text,
  status text default 'ok',                 -- ok / sending / error
  error text,
  sent_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);
create index if not exists msg_conv on messages (conversation_id, created_at);

-- оновлення розмови при новому повідомленні
create or replace function trg_message_conv() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'note' then return new; end if;
  update conversations set
    last_message_at = new.created_at,
    last_message_text = left(coalesce(new.text, '[вкладення]'), 200),
    last_direction = new.direction,
    last_in_at = case when new.direction = 'in' then new.created_at else last_in_at end,
    last_out_at = case when new.direction = 'out' then new.created_at else last_out_at end,
    unread = case when new.direction = 'in' then unread + 1 else 0 end,
    status = case when new.direction = 'in' then 'open' else 'waiting' end,
    urgent = case when new.direction = 'out' then false else urgent end
  where id = new.conversation_id;
  return new;
end $$;
drop trigger if exists message_conv on messages;
create trigger message_conv after insert on messages for each row execute function trg_message_conv();

alter table channels enable row level security;
alter table channel_secrets enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;

drop policy if exists staff_read on channels;
create policy staff_read on channels for select to authenticated using (is_staff());
drop policy if exists owner_write on channels;
create policy owner_write on channels for all to authenticated using (is_owner()) with check (is_owner());

-- секрети: тільки запис власником, читання — лише сервісна роль (Edge Functions)
drop policy if exists owner_insert on channel_secrets;
create policy owner_insert on channel_secrets for insert to authenticated with check (is_owner());
drop policy if exists owner_update on channel_secrets;
create policy owner_update on channel_secrets for update to authenticated using (is_owner()) with check (is_owner());
revoke select on channel_secrets from authenticated, anon;

drop policy if exists staff_all on conversations;
create policy staff_all on conversations for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists staff_all on messages;
create policy staff_all on messages for all to authenticated using (is_staff()) with check (is_staff());

-- живі оновлення в CRM
do $$ begin
  begin alter publication supabase_realtime add table conversations; exception when others then null; end;
  begin alter publication supabase_realtime add table messages; exception when others then null; end;
end $$;

-- налаштування помічника та сповіщень
insert into settings (key, value) values
  ('assistant', jsonb_build_object(
     'urgent_minutes', 10,
     'prompt', 'Ти — помічник адміністраторів квіткових магазинів White Flo (преміальний бренд) і Broom Room Flowers (простіший) у Києві. Відповідай клієнтам українською, коротко, тепло, з 1–2 емодзі 🌷. Магазин працює до 21:00. Доставка в нічний/ранковий час (21:00–01:00 і 5:30–9:00) можлива, якщо замовлення оформлене до 20:30 напередодні. Якщо зараз не встигаємо — запропонуй доставку наступного ранку або самовивіз. Не вигадуй ціни та наявність: якщо їх немає в даних — запропонуй уточнити у флориста. Для оплати пропонуй посилання на оплату по IBAN.'
  ))
on conflict (key) do nothing;

-- Посилання на оплату: короткі посилання на сайти магазинів (як на сторінці оплати)
alter table legal_entities add column if not exists pay_code text;   -- літера для короткого посилання: y / k
update legal_entities set pay_code = 'y' where iban = 'UA223220010000026001320071047' and pay_code is null;
insert into legal_entities (shop_id, name, tax_id, iban, bank, pay_code)
select (select id from shops order by created_at limit 1), 'ФОП Хараджа Маргарита Вікторівна', '3464300265', 'UA763220010000026005330089360', 'АТ «УНІВЕРСАЛ БАНК»', 'k'
where not exists (select 1 from legal_entities where iban = 'UA763220010000026005330089360');
grant select (pay_code) on legal_entities to authenticated;
insert into settings (key, value) values ('payment_sites', '[{"label":"White Flo","site":"https://whiteflokyiv.github.io/","contact":"@white_flo_kyiv"},{"label":"Broom Room Flowers","site":"https://broomroomflowers.github.io/","contact":"@broom_room_flowers"}]')
on conflict (key) do nothing;
