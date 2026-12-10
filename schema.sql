-- =====================================================================
-- FlowerCRM — собственная CRM для цветочных магазинов
-- Запускать целиком в Supabase → SQL Editor (один раз).
-- =====================================================================
set client_min_messages = warning;
create extension if not exists pgcrypto;

-- ---------- Справочники ----------
create table if not exists shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  phone text,
  instagram text,
  work_hours text,
  created_at timestamptz default now()
);

create table if not exists legal_entities (           -- ФОП / юрлица
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references shops(id) on delete set null,
  name text not null,                                  -- ФОП Юдін Олександр Юрійович
  tax_id text,                                         -- ІПН / ЄДРПОУ
  iban text,
  bank text,
  checkbox_license_key text,                           -- для фискализации (необязательно)
  checkbox_pin text,
  is_default boolean default false,
  created_at timestamptz default now()
);

create table if not exists profiles (
  id uuid primary key,                                 -- = auth.users.id
  email text,
  full_name text,
  phone text,
  role text not null default 'florist' check (role in ('owner','admin','florist','courier')),
  shop_id uuid references shops(id) on delete set null,
  active boolean not null default false,
  created_at timestamptz default now()
);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null default 'flower' check (kind in ('flower','decor','packaging','pot','service','gift','other')),
  sort int default 0
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  sku text,
  name text not null,
  category_id uuid references categories(id) on delete set null,
  kind text not null default 'flower' check (kind in ('flower','decor','packaging','pot','service','gift','other')),
  unit text not null default 'шт',
  cost_price numeric(12,2) not null default 0,         -- себестоимость (средневзвешенная)
  sale_price numeric(12,2) not null default 0,
  min_stock numeric(12,3) not null default 0,
  is_active boolean not null default true,
  show_in_store boolean not null default false,        -- показывать на онлайн-витрине
  photo_url text,
  description text,
  barcode text,
  created_at timestamptz default now()
);
create index if not exists products_name_idx on products (lower(name));

create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country text,
  phone text,
  order_days text,                                     -- «пн–вт, приезд чт–пт»
  notes text,
  created_at timestamptz default now()
);

-- ---------- Склад ----------
create table if not exists stock (
  shop_id uuid references shops(id) on delete cascade,
  product_id uuid references products(id) on delete cascade,
  qty numeric(12,3) not null default 0,
  primary key (shop_id, product_id)
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade,
  qty numeric(12,3) not null,                          -- + приход / − расход
  type text not null check (type in ('receipt','sale','return','writeoff','transfer_in','transfer_out','adjust','bouquet_build','bouquet_return')),
  unit_cost numeric(12,2) default 0,
  ref_id uuid,
  note text,
  user_id uuid,
  created_at timestamptz default now()
);
create index if not exists sm_product_date on stock_movements (product_id, created_at);
create index if not exists sm_shop_date on stock_movements (shop_id, created_at);

create or replace function trg_apply_movement() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into stock (shop_id, product_id, qty) values (new.shop_id, new.product_id, new.qty)
  on conflict (shop_id, product_id) do update set qty = stock.qty + excluded.qty;
  return new;
end $$;
drop trigger if exists apply_movement on stock_movements;
create trigger apply_movement after insert on stock_movements for each row execute function trg_apply_movement();

create table if not exists receipts (                  -- приходы от поставщиков
  id uuid primary key default gen_random_uuid(),
  number bigserial,
  shop_id uuid not null references shops(id),
  supplier_id uuid references suppliers(id) on delete set null,
  doc_date date not null default current_date,
  doc_number text,
  currency text not null default 'UAH',
  rate numeric(12,4) not null default 1,               -- курс к гривне
  extra_costs numeric(12,2) not null default 0,        -- доставка/налог, грн — распределяется на себестоимость
  total numeric(12,2) not null default 0,              -- итог в грн
  note text,
  created_by uuid,
  created_at timestamptz default now()
);
create table if not exists receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references receipts(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(12,3) not null,
  unit_cost numeric(12,4) not null,                    -- в валюте документа
  unit_cost_uah numeric(12,2) not null default 0,      -- с учётом курса и доп.расходов
  sale_price numeric(12,2)
);

create table if not exists writeoffs (
  id uuid primary key default gen_random_uuid(),
  number bigserial,
  shop_id uuid not null references shops(id),
  reason text not null default 'В''янення',
  note text,
  total_cost numeric(12,2) default 0,
  created_by uuid,
  created_at timestamptz default now()
);
create table if not exists writeoff_items (
  id uuid primary key default gen_random_uuid(),
  writeoff_id uuid not null references writeoffs(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(12,3) not null,
  unit_cost numeric(12,2) not null default 0
);

create table if not exists transfers (
  id uuid primary key default gen_random_uuid(),
  from_shop uuid not null references shops(id),
  to_shop uuid not null references shops(id),
  note text,
  created_by uuid,
  created_at timestamptz default now()
);
create table if not exists transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references transfers(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(12,3) not null
);

create table if not exists inventories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id),
  note text,
  diff_cost numeric(12,2) default 0,
  created_by uuid,
  created_at timestamptz default now()
);
create table if not exists inventory_items (
  id uuid primary key default gen_random_uuid(),
  inventory_id uuid not null references inventories(id) on delete cascade,
  product_id uuid not null references products(id),
  expected_qty numeric(12,3),
  actual_qty numeric(12,3),
  unit_cost numeric(12,2)
);

-- ---------- Клиенты и лояльность ----------
create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  name text,
  phone text unique,
  email text,
  instagram text,
  birthday date,
  discount_pct numeric(5,2) not null default 0,
  bonus_balance numeric(12,2) not null default 0,
  tags text[] default '{}',
  source text,
  notes text,
  sms_opt_out boolean default false,
  created_at timestamptz default now()
);
create table if not exists client_dates (              -- важные даты (годовщина, ДР мамы…)
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  title text not null,
  date date not null,
  note text
);
create table if not exists bonus_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  amount numeric(12,2) not null,
  reason text,
  sale_id uuid,
  created_at timestamptz default now()
);
create table if not exists promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  discount_pct numeric(5,2) default 0,
  discount_amount numeric(12,2) default 0,
  valid_until date,
  max_uses int,
  uses int not null default 0,
  active boolean not null default true
);

-- ---------- Букеты (витрина) ----------
create table if not exists bouquets (
  id uuid primary key default gen_random_uuid(),
  number bigserial,
  shop_id uuid not null references shops(id),
  name text not null,
  price numeric(12,2) not null default 0,
  cost numeric(12,2) not null default 0,
  photo_url text,
  description text,
  status text not null default 'showcase' check (status in ('showcase','reserved','sold','writeoff','disassembled')),
  show_in_store boolean not null default false,
  created_by uuid,
  created_at timestamptz default now()
);
create table if not exists bouquet_items (
  id uuid primary key default gen_random_uuid(),
  bouquet_id uuid not null references bouquets(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(12,3) not null,
  unit_cost numeric(12,2) not null default 0,
  unit_price numeric(12,2) not null default 0
);

-- ---------- Заказы ----------
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  number bigserial,
  shop_id uuid not null references shops(id),
  legal_entity_id uuid references legal_entities(id) on delete set null,
  client_id uuid references clients(id) on delete set null,
  channel text not null default 'instagram' check (channel in ('instagram','viber','telegram','phone','offline','site','second_flowers','other')),
  status text not null default 'new' check (status in ('new','confirmed','assembling','ready','delivering','done','cancelled')),
  delivery_type text not null default 'delivery' check (delivery_type in ('delivery','pickup')),
  due_date date,
  due_time text,
  recipient_name text,
  recipient_phone text,
  address text,
  card_text text,
  comment text,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  delivery_fee numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  courier_id uuid references profiles(id) on delete set null,
  courier_note text,
  photo_url text,                                      -- фотоотчёт
  sale_id uuid,
  created_by uuid,
  created_at timestamptz default now(),
  completed_at timestamptz
);
create index if not exists orders_due on orders (due_date);
create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  product_id uuid references products(id),
  bouquet_id uuid references bouquets(id),
  name text not null,
  qty numeric(12,3) not null default 1,
  price numeric(12,2) not null default 0
);

-- ---------- Продажи и деньги ----------
create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  number bigserial,
  shop_id uuid not null references shops(id),
  legal_entity_id uuid references legal_entities(id) on delete set null,
  client_id uuid references clients(id) on delete set null,
  order_id uuid references orders(id) on delete set null,
  channel text default 'offline',
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  bonus_used numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  cost_total numeric(12,2) not null default 0,
  payment_method text not null default 'cash' check (payment_method in ('cash','card','iban','terminal','mixed','other')),
  promo_code text,
  status text not null default 'completed' check (status in ('completed','refunded')),
  fiscal_id text,
  fiscal_url text,
  created_by uuid,
  created_at timestamptz default now()
);
create index if not exists sales_date on sales (created_at);
create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  product_id uuid references products(id),
  bouquet_id uuid references bouquets(id),
  name text not null,
  qty numeric(12,3) not null,
  price numeric(12,2) not null,
  cost numeric(12,2) not null default 0                 -- себестоимость за единицу
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references shops(id),
  legal_entity_id uuid references legal_entities(id) on delete set null,
  order_id uuid references orders(id) on delete set null,
  sale_id uuid references sales(id) on delete set null,
  amount numeric(12,2) not null,
  method text not null default 'cash',
  note text,
  created_by uuid,
  created_at timestamptz default now()
);

create table if not exists expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references shops(id),
  category_id uuid references expense_categories(id) on delete set null,
  amount numeric(12,2) not null,
  date date not null default current_date,
  method text default 'cash',
  note text,
  created_by uuid,
  created_at timestamptz default now()
);

create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  text text not null,
  segment jsonb,
  recipients int default 0,
  status text default 'draft',
  created_by uuid,
  created_at timestamptz default now()
);

alter table legal_entities add column if not exists checkbox_pin text;

create table if not exists settings (
  key text primary key,
  value jsonb not null
);

-- =====================================================================
-- Права доступа
-- =====================================================================
create or replace function is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active);
$$;
create or replace function is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and role in ('owner','admin'));
$$;

-- Первый зарегистрированный пользователь — владелец; остальных активирует владелец.
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name, role, active)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.email),
          case when exists (select 1 from profiles) then 'florist' else 'owner' end,
          not exists (select 1 from profiles));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

do $$
declare t text;
begin
  foreach t in array array['shops','legal_entities','categories','products','suppliers','stock','stock_movements',
    'receipts','receipt_items','writeoffs','writeoff_items','transfers','transfer_items','inventories','inventory_items',
    'clients','client_dates','bonus_log','promo_codes','bouquets','bouquet_items','orders','order_items',
    'sales','sale_items','payments','expense_categories','expenses','campaigns','settings','profiles']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists staff_read on %I', t);
    execute format('create policy staff_read on %I for select to authenticated using (is_staff())', t);
  end loop;
  -- запись: весь персонал
  foreach t in array array['categories','products','suppliers','stock_movements','receipts','receipt_items',
    'writeoffs','writeoff_items','transfers','transfer_items','inventories','inventory_items','clients','client_dates',
    'bonus_log','promo_codes','bouquets','bouquet_items','orders','order_items','sales','sale_items','payments',
    'expense_categories','expenses','campaigns']
  loop
    execute format('drop policy if exists staff_write on %I', t);
    execute format('create policy staff_write on %I for all to authenticated using (is_staff()) with check (is_staff())', t);
  end loop;
  -- запись: только владелец/админ
  foreach t in array array['shops','legal_entities','settings','profiles']
  loop
    execute format('drop policy if exists owner_write on %I', t);
    execute format('create policy owner_write on %I for all to authenticated using (is_owner()) with check (is_owner())', t);
  end loop;
end $$;

-- свой профиль видно всегда (чтобы неактивный видел «ожидает подтверждения»)
drop policy if exists own_profile on profiles;
create policy own_profile on profiles for select to authenticated using (id = auth.uid());

-- публичная витрина
drop policy if exists public_shops on shops;
create policy public_shops on shops for select to anon using (true);
drop policy if exists public_products on products;
create policy public_products on products for select to anon using (show_in_store and is_active);
drop policy if exists public_bouquets on bouquets;
create policy public_bouquets on bouquets for select to anon using (show_in_store and status = 'showcase');
drop policy if exists public_settings on settings;
create policy public_settings on settings for select to anon using (key = 'store');

-- legal_entities: ключ Checkbox не должен утекать флористам через select * — храните его только у владельца
revoke select on legal_entities from authenticated, anon;
grant select (id, shop_id, name, tax_id, iban, bank, is_default, created_at) on legal_entities to authenticated;

-- =====================================================================
-- Бизнес-операции (атомарные RPC)
-- =====================================================================
create or replace function _need_staff() returns void language plpgsql as $$
begin
  if not is_staff() then raise exception 'Немає доступу'; end if;
end $$;

-- Приход товара
create or replace function post_receipt(p jsonb) returns uuid language plpgsql as $$
declare
  r_id uuid; it jsonb; v_rate numeric; v_extra numeric; v_base numeric := 0; v_cost numeric;
  v_shop uuid := (p->>'shop_id')::uuid; v_total numeric := 0; v_old_qty numeric; v_old_cost numeric;
begin
  perform _need_staff();
  v_rate := coalesce(nullif(p->>'rate','')::numeric, 1);
  v_extra := coalesce(nullif(p->>'extra_costs','')::numeric, 0);
  select coalesce(sum((i->>'qty')::numeric * (i->>'unit_cost')::numeric), 0) * v_rate into v_base
    from jsonb_array_elements(p->'items') i;

  insert into receipts (shop_id, supplier_id, doc_date, doc_number, currency, rate, extra_costs, note, created_by)
  values (v_shop, nullif(p->>'supplier_id','')::uuid, coalesce(nullif(p->>'doc_date','')::date, current_date),
          p->>'doc_number', coalesce(p->>'currency','UAH'), v_rate, v_extra, p->>'note', auth.uid())
  returning id into r_id;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_cost := (it->>'unit_cost')::numeric * v_rate;
    if v_base > 0 then v_cost := v_cost * (1 + v_extra / v_base); end if;   -- доп. расходы пропорционально стоимости
    v_cost := round(v_cost, 2);
    insert into receipt_items (receipt_id, product_id, qty, unit_cost, unit_cost_uah, sale_price)
    values (r_id, (it->>'product_id')::uuid, (it->>'qty')::numeric, (it->>'unit_cost')::numeric, v_cost, nullif(it->>'sale_price','')::numeric);

    select coalesce(sum(qty),0) into v_old_qty from stock where product_id = (it->>'product_id')::uuid and qty > 0;
    select cost_price into v_old_cost from products where id = (it->>'product_id')::uuid;
    update products set
      cost_price = case when v_old_qty + (it->>'qty')::numeric > 0
        then round((v_old_qty * coalesce(v_old_cost,0) + (it->>'qty')::numeric * v_cost) / (v_old_qty + (it->>'qty')::numeric), 2)
        else v_cost end,
      sale_price = coalesce(nullif(it->>'sale_price','')::numeric, sale_price)
    where id = (it->>'product_id')::uuid;

    insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
    values (v_shop, (it->>'product_id')::uuid, (it->>'qty')::numeric, 'receipt', v_cost, r_id, auth.uid());
    v_total := v_total + v_cost * (it->>'qty')::numeric;
  end loop;
  update receipts set total = round(v_total, 2) where id = r_id;
  return r_id;
end $$;

-- Списание
create or replace function post_writeoff(p jsonb) returns uuid language plpgsql as $$
declare w_id uuid; it jsonb; v_cost numeric; v_total numeric := 0; v_shop uuid := (p->>'shop_id')::uuid;
begin
  perform _need_staff();
  insert into writeoffs (shop_id, reason, note, created_by)
  values (v_shop, coalesce(nullif(p->>'reason',''),'В''янення'), p->>'note', auth.uid()) returning id into w_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    select cost_price into v_cost from products where id = (it->>'product_id')::uuid;
    insert into writeoff_items (writeoff_id, product_id, qty, unit_cost) values (w_id, (it->>'product_id')::uuid, (it->>'qty')::numeric, coalesce(v_cost,0));
    insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
    values (v_shop, (it->>'product_id')::uuid, -(it->>'qty')::numeric, 'writeoff', coalesce(v_cost,0), w_id, auth.uid());
    v_total := v_total + coalesce(v_cost,0) * (it->>'qty')::numeric;
  end loop;
  update writeoffs set total_cost = round(v_total,2) where id = w_id;
  return w_id;
end $$;

-- Перемещение между магазинами
create or replace function transfer_stock(p jsonb) returns uuid language plpgsql as $$
declare t_id uuid; it jsonb; v_from uuid := (p->>'from_shop')::uuid; v_to uuid := (p->>'to_shop')::uuid;
begin
  perform _need_staff();
  if v_from = v_to then raise exception 'Магазини співпадають'; end if;
  insert into transfers (from_shop, to_shop, note, created_by) values (v_from, v_to, p->>'note', auth.uid()) returning id into t_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    insert into transfer_items (transfer_id, product_id, qty) values (t_id, (it->>'product_id')::uuid, (it->>'qty')::numeric);
    insert into stock_movements (shop_id, product_id, qty, type, ref_id, user_id) values
      (v_from, (it->>'product_id')::uuid, -(it->>'qty')::numeric, 'transfer_out', t_id, auth.uid()),
      (v_to,   (it->>'product_id')::uuid,  (it->>'qty')::numeric, 'transfer_in',  t_id, auth.uid());
  end loop;
  return t_id;
end $$;

-- Инвентаризация: фактические остатки → корректировки
create or replace function apply_inventory(p jsonb) returns uuid language plpgsql as $$
declare i_id uuid; it jsonb; v_exp numeric; v_cost numeric; v_diff numeric; v_sum numeric := 0; v_shop uuid := (p->>'shop_id')::uuid;
begin
  perform _need_staff();
  insert into inventories (shop_id, note, created_by) values (v_shop, p->>'note', auth.uid()) returning id into i_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    select coalesce(qty,0) into v_exp from stock where shop_id = v_shop and product_id = (it->>'product_id')::uuid;
    v_exp := coalesce(v_exp, 0);
    select cost_price into v_cost from products where id = (it->>'product_id')::uuid;
    v_diff := (it->>'actual_qty')::numeric - v_exp;
    insert into inventory_items (inventory_id, product_id, expected_qty, actual_qty, unit_cost)
    values (i_id, (it->>'product_id')::uuid, v_exp, (it->>'actual_qty')::numeric, v_cost);
    if v_diff <> 0 then
      insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, note, user_id)
      values (v_shop, (it->>'product_id')::uuid, v_diff, 'adjust', v_cost, i_id, 'Инвентаризация', auth.uid());
      v_sum := v_sum + v_diff * coalesce(v_cost,0);
    end if;
  end loop;
  update inventories set diff_cost = round(v_sum,2) where id = i_id;
  return i_id;
end $$;

-- Сборка букета на витрину (цветы списываются со склада)
create or replace function build_bouquet(p jsonb) returns uuid language plpgsql as $$
declare b_id uuid; it jsonb; v_cost numeric; v_price numeric; v_total numeric := 0; v_shop uuid := (p->>'shop_id')::uuid;
begin
  perform _need_staff();
  insert into bouquets (shop_id, name, price, photo_url, description, show_in_store, created_by)
  values (v_shop, p->>'name', coalesce(nullif(p->>'price','')::numeric,0), p->>'photo_url', p->>'description',
          coalesce((p->>'show_in_store')::boolean, false), auth.uid())
  returning id into b_id;
  for it in select * from jsonb_array_elements(p->'items') loop
    select cost_price, sale_price into v_cost, v_price from products where id = (it->>'product_id')::uuid;
    insert into bouquet_items (bouquet_id, product_id, qty, unit_cost, unit_price)
    values (b_id, (it->>'product_id')::uuid, (it->>'qty')::numeric, coalesce(v_cost,0), coalesce(v_price,0));
    insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
    values (v_shop, (it->>'product_id')::uuid, -(it->>'qty')::numeric, 'bouquet_build', coalesce(v_cost,0), b_id, auth.uid());
    v_total := v_total + coalesce(v_cost,0) * (it->>'qty')::numeric;
  end loop;
  update bouquets set cost = round(v_total,2) where id = b_id;
  return b_id;
end $$;

-- Разобрать букет (вернуть цветы) или списать целиком
create or replace function close_bouquet(p_id uuid, p_return boolean, p_reason text default 'Букет списан') returns void language plpgsql as $$
declare b bouquets; w_id uuid;
begin
  perform _need_staff();
  select * into b from bouquets where id = p_id for update;
  if b.status not in ('showcase','reserved') then raise exception 'Букет уже закрито'; end if;
  if p_return then
    insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
    select b.shop_id, product_id, qty, 'bouquet_return', unit_cost, b.id, auth.uid() from bouquet_items where bouquet_id = b.id;
    update bouquets set status = 'disassembled' where id = b.id;
  else
    insert into writeoffs (shop_id, reason, note, total_cost, created_by)
    values (b.shop_id, p_reason, 'Букет №' || b.number || ' ' || b.name, b.cost, auth.uid()) returning id into w_id;
    insert into writeoff_items (writeoff_id, product_id, qty, unit_cost)
    select w_id, product_id, qty, unit_cost from bouquet_items where bouquet_id = b.id;
    update bouquets set status = 'writeoff' where id = b.id;
  end if;
end $$;

-- Продажа (касса)
create or replace function create_sale(p jsonb) returns jsonb language plpgsql as $$
declare
  s_id uuid; s_num bigint; it jsonb; v_shop uuid := (p->>'shop_id')::uuid; v_client uuid := nullif(p->>'client_id','')::uuid;
  v_sub numeric := 0; v_cost_total numeric := 0; v_cost numeric; v_kind text; v_disc numeric; v_bonus numeric;
  v_total numeric; v_promo promo_codes; v_accrual numeric; v_bal numeric; v_order uuid := nullif(p->>'order_id','')::uuid;
begin
  perform _need_staff();
  select coalesce(sum((i->>'qty')::numeric * (i->>'price')::numeric),0) into v_sub from jsonb_array_elements(p->'items') i;
  v_disc := coalesce(nullif(p->>'discount','')::numeric, 0);
  v_bonus := coalesce(nullif(p->>'bonus_used','')::numeric, 0);

  if coalesce(p->>'promo_code','') <> '' then
    select * into v_promo from promo_codes where upper(code) = upper(p->>'promo_code') and active
      and (valid_until is null or valid_until >= current_date) and (max_uses is null or uses < max_uses);
    if v_promo.id is null then raise exception 'Промокод недійсний'; end if;
    v_disc := v_disc + round(v_sub * coalesce(v_promo.discount_pct,0) / 100, 2) + coalesce(v_promo.discount_amount,0);
    update promo_codes set uses = uses + 1 where id = v_promo.id;
  end if;

  if v_bonus > 0 then
    if v_client is null then raise exception 'Бонуси можна списати лише у клієнта'; end if;
    select bonus_balance into v_bal from clients where id = v_client for update;
    if v_bal < v_bonus then raise exception 'Недостатньо бонусів (доступно %)', v_bal; end if;
  end if;

  v_total := greatest(v_sub - v_disc - v_bonus, 0);

  insert into sales (shop_id, legal_entity_id, client_id, order_id, channel, subtotal, discount, bonus_used, total, payment_method, promo_code, created_by)
  values (v_shop, nullif(p->>'legal_entity_id','')::uuid, v_client, v_order, coalesce(nullif(p->>'channel',''),'offline'),
          v_sub, v_disc, v_bonus, v_total, coalesce(nullif(p->>'payment_method',''),'cash'), nullif(p->>'promo_code',''), auth.uid())
  returning id, number into s_id, s_num;

  for it in select * from jsonb_array_elements(p->'items') loop
    if nullif(it->>'bouquet_id','') is not null then
      select cost into v_cost from bouquets where id = (it->>'bouquet_id')::uuid;
      update bouquets set status = 'sold' where id = (it->>'bouquet_id')::uuid;
      insert into sale_items (sale_id, bouquet_id, name, qty, price, cost)
      values (s_id, (it->>'bouquet_id')::uuid, it->>'name', (it->>'qty')::numeric, (it->>'price')::numeric, coalesce(v_cost,0));
    elsif nullif(it->>'product_id','') is not null then
      select cost_price, kind into v_cost, v_kind from products where id = (it->>'product_id')::uuid;
      insert into sale_items (sale_id, product_id, name, qty, price, cost)
      values (s_id, (it->>'product_id')::uuid, it->>'name', (it->>'qty')::numeric, (it->>'price')::numeric, coalesce(v_cost,0));
      if v_kind <> 'service' then
        insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
        values (v_shop, (it->>'product_id')::uuid, -(it->>'qty')::numeric, 'sale', coalesce(v_cost,0), s_id, auth.uid());
      end if;
    else
      v_cost := 0;
      insert into sale_items (sale_id, name, qty, price, cost) values (s_id, it->>'name', (it->>'qty')::numeric, (it->>'price')::numeric, 0);
    end if;
    v_cost_total := v_cost_total + coalesce(v_cost,0) * (it->>'qty')::numeric;
  end loop;
  update sales set cost_total = round(v_cost_total,2) where id = s_id;

  insert into payments (shop_id, legal_entity_id, order_id, sale_id, amount, method, created_by)
  values (v_shop, nullif(p->>'legal_entity_id','')::uuid, v_order, s_id, v_total, coalesce(nullif(p->>'payment_method',''),'cash'), auth.uid());

  if v_client is not null then
    select coalesce((value->>'accrual_pct')::numeric, 0) into v_accrual from settings where key = 'loyalty';
    v_accrual := round(v_total * coalesce(v_accrual,0) / 100, 2);
    update clients set bonus_balance = bonus_balance - v_bonus + v_accrual where id = v_client;
    if v_bonus > 0 then insert into bonus_log (client_id, amount, reason, sale_id) values (v_client, -v_bonus, 'Оплата бонусами', s_id); end if;
    if v_accrual > 0 then insert into bonus_log (client_id, amount, reason, sale_id) values (v_client, v_accrual, 'Нарахування за покупку', s_id); end if;
  end if;

  if v_order is not null then
    update orders set paid = paid + v_total, sale_id = s_id where id = v_order;
  end if;
  return jsonb_build_object('id', s_id, 'number', s_num, 'total', v_total);
end $$;

-- Возврат продажи
create or replace function refund_sale(p_id uuid) returns void language plpgsql as $$
declare s sales;
begin
  perform _need_staff();
  select * into s from sales where id = p_id for update;
  if s.status = 'refunded' then raise exception 'Вже повернено'; end if;
  insert into stock_movements (shop_id, product_id, qty, type, unit_cost, ref_id, user_id)
  select s.shop_id, si.product_id, si.qty, 'return', si.cost, s.id, auth.uid()
  from sale_items si join products pr on pr.id = si.product_id where si.sale_id = s.id and pr.kind <> 'service';
  update bouquets set status = 'showcase' where id in (select bouquet_id from sale_items where sale_id = s.id and bouquet_id is not null);
  insert into payments (shop_id, legal_entity_id, sale_id, amount, method, note, created_by)
  values (s.shop_id, s.legal_entity_id, s.id, -s.total, s.payment_method, 'Повернення', auth.uid());
  if s.client_id is not null then
    update clients set bonus_balance = bonus_balance + s.bonus_used
      - coalesce((select sum(amount) from bonus_log where sale_id = s.id and amount > 0),0) where id = s.client_id;
    insert into bonus_log (client_id, amount, reason, sale_id)
    select s.client_id, -amount, 'Повернення продажу', s.id from bonus_log where sale_id = s.id;
  end if;
  if s.order_id is not null then update orders set paid = paid - s.total where id = s.order_id; end if;
  update sales set status = 'refunded' where id = s.id;
end $$;

-- Заказ с онлайн-витрины (доступно без входа; цены берутся из базы)
create or replace function create_store_order(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o_id uuid; o_num bigint; v_client uuid; it jsonb; v_name text; v_price numeric; v_sub numeric := 0;
  v_shop uuid := (p->>'shop_id')::uuid; v_phone text := regexp_replace(coalesce(p->>'client_phone',''), '[^0-9+]', '', 'g');
  v_fee numeric;
begin
  if length(v_phone) < 10 then raise exception 'Вкажіть телефон'; end if;
  if jsonb_array_length(coalesce(p->'items','[]'::jsonb)) = 0 or jsonb_array_length(p->'items') > 20 then raise exception 'Кошик порожній'; end if;
  if (select count(*) from orders where channel = 'site' and created_at > now() - interval '10 minutes') > 30 then
    raise exception 'Забагато замовлень, спробуйте пізніше';
  end if;
  insert into clients (name, phone, source) values (left(p->>'client_name',100), v_phone, 'site')
  on conflict (phone) do update set name = coalesce(clients.name, excluded.name) returning id into v_client;

  select coalesce((value->>'delivery_fee')::numeric, 0) into v_fee from settings where key = 'store';
  if p->>'delivery_type' = 'pickup' then v_fee := 0; end if;

  insert into orders (shop_id, client_id, channel, status, delivery_type, due_date, due_time, recipient_name, recipient_phone, address, card_text, comment, delivery_fee)
  values (v_shop, v_client, 'site', 'new', coalesce(nullif(p->>'delivery_type',''),'delivery'), nullif(p->>'due_date','')::date,
          left(p->>'due_time',30), left(p->>'recipient_name',100), left(p->>'recipient_phone',30), left(p->>'address',300),
          left(p->>'card_text',500), left(p->>'comment',1000), coalesce(v_fee,0))
  returning id, number into o_id, o_num;

  for it in select * from jsonb_array_elements(p->'items') loop
    v_name := null;
    if nullif(it->>'bouquet_id','') is not null then
      select name, price into v_name, v_price from bouquets where id = (it->>'bouquet_id')::uuid and show_in_store and status = 'showcase';
      if v_name is not null then
        insert into order_items (order_id, bouquet_id, name, qty, price) values (o_id, (it->>'bouquet_id')::uuid, v_name, 1, v_price);
        update bouquets set status = 'reserved' where id = (it->>'bouquet_id')::uuid;
        v_sub := v_sub + v_price;
      end if;
    else
      select name, sale_price into v_name, v_price from products where id = (it->>'product_id')::uuid and show_in_store and is_active;
      if v_name is not null then
        insert into order_items (order_id, product_id, name, qty, price)
        values (o_id, (it->>'product_id')::uuid, v_name, least(greatest((it->>'qty')::numeric,1),500), v_price);
        v_sub := v_sub + v_price * least(greatest((it->>'qty')::numeric,1),500);
      end if;
    end if;
  end loop;
  update orders set subtotal = v_sub, total = v_sub + coalesce(v_fee,0) where id = o_id;
  return jsonb_build_object('number', o_num, 'total', v_sub + coalesce(v_fee,0));
end $$;
revoke all on function create_store_order(jsonb) from public;
grant execute on function create_store_order(jsonb) to anon, authenticated;

-- =====================================================================
-- Аналитика
-- =====================================================================
create or replace function report(p_from date, p_to date, p_shop uuid default null) returns jsonb language plpgsql stable as $$
declare res jsonb;
begin
  perform _need_staff();
  with s as (
    select * from sales where status = 'completed' and created_at::date between p_from and p_to and (p_shop is null or shop_id = p_shop)
  ), si as (
    select si.*, s.shop_id from sale_items si join s on s.id = si.sale_id
  ), w as (
    select wi.*, wo.reason from writeoff_items wi join writeoffs wo on wo.id = wi.writeoff_id
    where wo.created_at::date between p_from and p_to and (p_shop is null or wo.shop_id = p_shop)
  ), e as (
    select ex.*, ec.name cat from expenses ex left join expense_categories ec on ec.id = ex.category_id
    where ex.date between p_from and p_to and (p_shop is null or ex.shop_id = p_shop)
  )
  select jsonb_build_object(
    'revenue', (select coalesce(sum(total),0) from s),
    'cost', (select coalesce(sum(cost_total),0) from s),
    'checks', (select count(*) from s),
    'avg_check', (select coalesce(round(avg(total),2),0) from s),
    'discounts', (select coalesce(sum(discount + bonus_used),0) from s),
    'writeoff_cost', (select coalesce(round(sum(qty*unit_cost),2),0) from w),
    'expenses', (select coalesce(sum(amount),0) from e),
    'by_day', (select coalesce(jsonb_agg(x order by d),'[]') from (select created_at::date d, sum(total) revenue, sum(total-cost_total) profit, count(*) checks from s group by 1) x),
    'by_shop', (select coalesce(jsonb_agg(x),'[]') from (select sh.name, sum(s.total) revenue, count(*) checks from s join shops sh on sh.id = s.shop_id group by 1) x),
    'by_method', (select coalesce(jsonb_agg(x),'[]') from (select payment_method, sum(total) revenue, count(*) checks from s group by 1) x),
    'by_channel', (select coalesce(jsonb_agg(x),'[]') from (select channel, sum(total) revenue, count(*) checks from s group by 1) x),
    'by_seller', (select coalesce(jsonb_agg(x),'[]') from (select coalesce(pf.full_name,'—') seller, sum(s.total) revenue, count(*) checks from s left join profiles pf on pf.id = s.created_by group by 1) x),
    'top_products', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select name, sum(qty) qty, sum(qty*price) revenue, sum(qty*(price-cost)) profit from si group by name order by 3 desc limit 20) x),
    'writeoff_reasons', (select coalesce(jsonb_agg(x),'[]') from (select reason, round(sum(qty*unit_cost),2) cost from w group by reason) x),
    'expense_cats', (select coalesce(jsonb_agg(x),'[]') from (select coalesce(cat,'Без категории') cat, sum(amount) amount from e group by 1) x)
  ) into res;
  return res;
end $$;

-- Что докупить: расход за N дней, списания, остаток, на сколько дней хватит
create or replace function restock(p_days int default 14, p_cover_days int default 7, p_shop uuid default null) returns table (
  product_id uuid, name text, stock numeric, used numeric, written_off numeric, writeoff_pct numeric, per_day numeric, days_left numeric, suggest numeric
) language plpgsql stable as $$
begin
  perform _need_staff();
  return query
  with m as (
    select sm.product_id,
      sum(case when sm.type in ('sale','bouquet_build') then -sm.qty when sm.type in ('return','bouquet_return') then -sm.qty else 0 end) used,
      sum(case when sm.type = 'writeoff' then -sm.qty else 0 end) wo
    from stock_movements sm
    where sm.created_at > now() - make_interval(days => p_days) and (p_shop is null or sm.shop_id = p_shop)
    group by sm.product_id
  ), st as (
    select s.product_id, sum(s.qty) qty from stock s where p_shop is null or s.shop_id = p_shop group by s.product_id
  )
  select pr.id, pr.name, coalesce(st.qty,0), coalesce(m.used,0), coalesce(m.wo,0),
    case when coalesce(m.used,0)+coalesce(m.wo,0) > 0 then round(100*coalesce(m.wo,0)/(coalesce(m.used,0)+coalesce(m.wo,0)),1) else 0 end,
    round(coalesce(m.used,0)/p_days, 2),
    case when coalesce(m.used,0) > 0 then round(coalesce(st.qty,0)/(m.used/p_days),1) else null end,
    greatest(ceil(coalesce(m.used,0)/p_days*p_cover_days - coalesce(st.qty,0)), 0)
  from products pr
  left join m on m.product_id = pr.id
  left join st on st.product_id = pr.id
  where pr.is_active and pr.kind <> 'service' and (coalesce(m.used,0) > 0 or coalesce(st.qty,0) < pr.min_stock or coalesce(m.wo,0) > 0)
  order by 9 desc, 4 desc;
end $$;

-- =====================================================================
-- Начальные данные
-- =====================================================================
insert into settings (key, value) values
  ('loyalty', '{"accrual_pct": 3, "max_pay_pct": 30}'),
  ('store', '{"title": "Квіти з доставкою по Києву", "delivery_fee": 250, "phone": "", "note": "Доставка 9:00–21:00"}'),
  ('company', '{"payment_purpose": "Оплата за квіткову продукцію"}')
on conflict (key) do nothing;

insert into categories (name, kind, sort) values
  ('Троянди','flower',1),('Кущові троянди','flower',2),('Півонії','flower',3),('Тюльпани','flower',4),
  ('Хризантеми','flower',5),('Еустома','flower',6),('Зелень','flower',7),('Сухоцвіти','flower',8),
  ('Упаковка','packaging',20),('Декор','decor',21),('Вазони','pot',22),('Подарунки','gift',23),('Послуги','service',30)
on conflict (name) do nothing;

insert into expense_categories (name) values
  ('Оренда'),('Зарплата'),('Доставка/кур''єр'),('Реклама'),('Бухгалтер'),('Податки'),('Комунальні'),('Логістика імпорту'),('Інше')
on conflict (name) do nothing;

-- посилання на документи Flora24 при перенесенні історії
alter table sales add column if not exists external_ref text;
alter table orders add column if not exists external_ref text;
