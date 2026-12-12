-- =====================================================================
-- White Flo CRM · 12.12.2026: зарплата за ставками, закупки лише для власника і директора,
-- реальні списання Facebook з Монобанку. Файл можна запускати повторно.
-- Викладається сам через GitHub Actions (.github/workflows/db-migrate.yml) або вручну в Supabase → SQL Editor.
-- =====================================================================
set client_min_messages = warning;

-- ---------------------------------------------------------------------
-- 1. Прихід товару (ціни закупки) бачать і проводять лише власник і директор
-- ---------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['receipts','receipt_items'] loop
    execute format('drop policy if exists staff_read on %I', t);
    execute format('drop policy if exists staff_write on %I', t);
    execute format('drop policy if exists manager_all on %I', t);
    execute format('create policy manager_all on %I for all to authenticated using (is_manager()) with check (is_manager())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. Зарплата: працівники зі ставками, зміни, бонуси за період
-- ---------------------------------------------------------------------
create table if not exists payroll_staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null default 'florist' check (role in ('florist','admin','director','other')),
  shift_rate numeric(12,2) not null default 0,          -- ставка за зміну
  pct numeric(6,3) not null default 0,                  -- відсоток
  pct_base text not null default 'bouquets' check (pct_base in ('bouquets','cash','none')),  -- від букетів чи від каси за зміну
  monthly numeric(12,2) not null default 0,             -- оклад на місяць
  extras jsonb not null default '[]',                   -- щомісячні доплати [{ "name": "...", "amount": 5000 }]
  second_pct numeric(6,3) not null default 0,           -- % від продажів Second Flowers (Б/У)
  shop_id uuid references shops(id) on delete set null,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists payroll_shifts (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  staff_id uuid not null references payroll_staff(id) on delete cascade,
  shop_id uuid references shops(id) on delete set null,
  bouquets_sum numeric(12,2),                           -- сума букетів за зміну (для % від букета)
  cash_sum numeric(12,2),                               -- каса за зміну, якщо вписана вручну
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (day, staff_id)
);
create index if not exists payroll_shifts_day on payroll_shifts (day);
create table if not exists payroll_adjust (
  id uuid primary key default gen_random_uuid(),
  period_from date not null,
  period_to date not null,
  staff_id uuid not null references payroll_staff(id) on delete cascade,
  amount numeric(12,2) not null,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['payroll_staff','payroll_shifts','payroll_adjust'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists manager_all on %I', t);
    execute format('create policy manager_all on %I for all to authenticated using (is_manager()) with check (is_manager())', t);
  end loop;
end $$;

-- ставки з повідомлення власника 12.12.2026 (лише якщо працівників ще немає)
insert into payroll_staff (name, role, shift_rate, pct, pct_base, monthly, extras, second_pct, sort)
select * from (values
  ('Настя',     'florist',  1200::numeric, 5::numeric, 'bouquets', 0::numeric,     '[]'::jsonb, 0::numeric, 1),
  ('Яна',       'florist',  1200, 5, 'bouquets', 0,     '[]', 0, 2),
  ('Ангеліна',  'admin',    1400, 2, 'cash',     0,     '[]', 0, 3),
  ('Віолетта',  'admin',    1400, 2, 'cash',     0,     '[]', 0, 4),
  ('Віталік',   'director', 0,    0, 'none',     35000, '[{"name":"СММ: Instagram 1","amount":5000},{"name":"СММ: Instagram 2","amount":5000}]', 5, 5)
) v(name, role, shift_rate, pct, pct_base, monthly, extras, second_pct, sort)
where not exists (select 1 from payroll_staff);

-- ---------------------------------------------------------------------
-- 3. Постійні витрати: оренда 25 000 і бухгалтер 9 000 на місяць (якщо ще не вписані)
-- ---------------------------------------------------------------------
insert into settings (key, value) values ('rent_monthly', '{"amount":25000}') on conflict (key) do nothing;
insert into settings (key, value) values ('fixed_costs', '{"accountant":9000}') on conflict (key) do nothing;
insert into settings (key, value) values ('monthly_costs', '{}') on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 4. Списання Facebook / Meta з виписки Монобанку (пише лише функція meta-ads)
-- ---------------------------------------------------------------------
create table if not exists ad_charges (
  id text primary key,                                  -- id операції в Монобанку
  at timestamptz not null,
  day date not null,
  amount_uah numeric(12,2) not null,                    -- списано з картки, ₴ (повернення — мінус)
  op_amount numeric(12,2),                              -- сума у валюті Facebook
  op_ccy text,
  description text,
  account text,                                         -- маска картки
  created_at timestamptz not null default now()
);
create index if not exists ad_charges_day on ad_charges (day);
alter table ad_charges enable row level security;
drop policy if exists manager_read on ad_charges;
create policy manager_read on ad_charges for select to authenticated using (is_manager());
revoke insert, update, delete on ad_charges from anon, authenticated;

-- стан синхронізації Монобанку (settings.mono_sync: id рахунків і маски карток) бачать лише власник і директор
drop policy if exists staff_read on settings;
create policy staff_read on settings for select to authenticated using (is_staff() and (key <> 'mono_sync' or is_manager()));

-- 6. База для зарплати по днях і магазинах: каса без Second Flowers, продажі Second, букети (лише власник і директор)
create or replace function payroll_base(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'Лише власник і директор'; end if;
  with s as (
    select * from sales where status = 'completed'
      and created_at >= (p_from::timestamp at time zone 'Europe/Kiev') and created_at < ((p_to + 1)::timestamp at time zone 'Europe/Kiev')
  ), b as (
    select s.id, coalesce(sum(si.qty * si.price), 0) bq
    from s join sale_items si on si.sale_id = s.id
    where coalesce(s.channel, '') <> 'second_flowers'
      and (si.bouquet_id is not null or (si.product_id is null and si.price > 0 and si.name !~* 'достав|пакув|папір|листівк'))
    group by s.id
  )
  select coalesce(jsonb_agg(x order by x.day, x.shop_id), '[]') into res from (
    select kyiv_date(s.created_at) as day, s.shop_id,
      sum(s.total) filter (where coalesce(s.channel, '') <> 'second_flowers') as cash,
      sum(s.total) filter (where s.channel = 'second_flowers') as second,
      sum(coalesce(b.bq, 0)) as bouquets
    from s left join b on b.id = s.id group by 1, 2
  ) x;
  return res;
end $$;
revoke all on function payroll_base(date, date) from public, anon;
grant execute on function payroll_base(date, date) to authenticated;

-- 7. Хто зробив букет / хто прийняв замовлення: працівники ставлять у Flora24 позначку зі своїм ім'ям.
--    marks — як ім'я працівника пишеться в позначках (кілька варіантів).
alter table payroll_staff add column if not exists marks text[] not null default '{}';
update payroll_staff set marks = case name
    when 'Настя' then '{Настя,Анастасія,Анастасия}'::text[]
    when 'Яна' then '{Яна}'::text[]
    when 'Ангеліна' then '{Ангеліна,Ангелина}'::text[]
    when 'Віолетта' then '{Віолетта,Виолетта,Віолета}'::text[]
    when 'Віталік' then '{Віталік,Виталик,Віталій,Виталий}'::text[]
    else array[name] end
  where marks = '{}';

-- продажі з позначками за період (без Second Flowers): сума букетів у продажу; якщо позицій немає — уся сума
create or replace function payroll_marks(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'Лише власник і директор'; end if;
  select coalesce(jsonb_agg(x order by x.day), '[]') into res from (
    select kyiv_date(s.created_at) as day, s.shop_id, s.labels, s.total,
      case when not exists (select 1 from sale_items si where si.sale_id = s.id) then s.total
        else (select coalesce(sum(si.qty * si.price), 0) from sale_items si where si.sale_id = s.id
              and (si.bouquet_id is not null or (si.product_id is null and si.price > 0 and si.name !~* 'достав|пакув|папір|листівк'))) end as bouquets
    from sales s
    where s.status = 'completed' and coalesce(s.channel, '') <> 'second_flowers' and coalesce(array_length(s.labels, 1), 0) > 0
      and s.created_at >= (p_from::timestamp at time zone 'Europe/Kiev') and s.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Kiev')
  ) x;
  return res;
end $$;
revoke all on function payroll_marks(date, date) from public, anon;
grant execute on function payroll_marks(date, date) to authenticated;

-- 8. Нагадування: продажі за день без позначки «хто прийняв» (адміністратор) чи «хто зробив» (флорист).
--    Бачать усі співробітники, крім кур'єрів; ставки й суми зарплат не розкриваються.
create or replace function _has_mark(p_labels text[], p_marks text[]) returns boolean
language sql immutable as $$
  select exists (
    select 1 from unnest(coalesce(p_labels, '{}')) l, unnest(coalesce(p_marks, '{}')) m
    where btrim(m) <> '' and (lower(btrim(l)) = lower(btrim(m))
      or (position(' ' in btrim(m)) = 0 and lower(btrim(m)) = any (regexp_split_to_array(lower(l), '[^[:alpha:]'']+'))))
  ) $$;

create or replace function unmarked_sales(p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_day, kyiv_date(now())); res jsonb; adm text[]; flo text[];
begin
  if not is_staff() or coalesce((select role from profiles where id = auth.uid()), '') = 'courier' then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(array_agg(m), '{}') into adm from payroll_staff ps, unnest(case when cardinality(ps.marks) > 0 then ps.marks else array[ps.name] end) m where ps.active and ps.pct_base = 'cash';
  select coalesce(array_agg(m), '{}') into flo from payroll_staff ps, unnest(case when cardinality(ps.marks) > 0 then ps.marks else array[ps.name] end) m where ps.active and ps.pct_base = 'bouquets';
  select coalesce(jsonb_agg(x order by x.at), '[]') into res from (
    select s.id, s.shop_id, s.created_at as at, s.total, s.external_ref as ref, c.name as client,
      cardinality(adm) > 0 and not _has_mark(s.labels, adm) as need_admin,
      cardinality(flo) > 0 and not _has_mark(s.labels, flo)
        and (not exists (select 1 from sale_items si where si.sale_id = s.id)
             or exists (select 1 from sale_items si where si.sale_id = s.id and (si.bouquet_id is not null
                  or (si.product_id is null and si.price > 0 and si.name !~* 'достав|пакув|папір|листівк')))) as need_florist
    from sales s left join clients c on c.id = s.client_id
    where s.status = 'completed' and coalesce(s.channel, '') <> 'second_flowers'
      and s.created_at >= (d::timestamp at time zone 'Europe/Kiev') and s.created_at < ((d + 1)::timestamp at time zone 'Europe/Kiev')
  ) x where x.need_admin or x.need_florist;
  return res;
end $$;
revoke all on function unmarked_sales(date) from public, anon;
grant execute on function unmarked_sales(date) to authenticated;

-- 9. Витрати: додавати можуть усі співробітники, змінювати й видаляти — лише власник і директор
drop policy if exists staff_write on expenses;
drop policy if exists staff_insert on expenses;
drop policy if exists manager_change on expenses;
drop policy if exists manager_delete on expenses;
create policy staff_insert on expenses for insert to authenticated with check (is_staff());
create policy manager_change on expenses for update to authenticated using (is_manager()) with check (is_manager());
create policy manager_delete on expenses for delete to authenticated using (is_manager());
