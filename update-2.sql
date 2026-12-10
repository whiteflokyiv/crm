-- =====================================================================
-- White Flo CRM · оновлення 2 (грудень 2026)
-- Київський час, роль «Директор» і запрошення, папки з фото, журнал помилок,
-- стан системи, виправлення звітів. Можна запускати повторно.
-- Запускати після schema.sql, storage.sql, inbox.sql, instagram-poll.sql.
-- =====================================================================
set client_min_messages = warning;

-- ---------------------------------------------------------------------
-- 1. Київський час: «сьогодні» у звітах має збігатися з календарем магазину
-- ---------------------------------------------------------------------
alter database postgres set timezone to 'Europe/Kiev';
do $$ declare r text; begin
  foreach r in array array['authenticated','anon','service_role','authenticator'] loop
    begin execute format('alter role %I set timezone to ''Europe/Kiev''', r); exception when others then null; end;
  end loop;
end $$;
set timezone to 'Europe/Kiev';
create or replace function kyiv_date(ts timestamptz) returns date language sql stable as $$ select (ts at time zone 'Europe/Kiev')::date $$;

-- ---------------------------------------------------------------------
-- 2. Нові поля
-- ---------------------------------------------------------------------
alter table sales add column if not exists brand text;
alter table sales add column if not exists labels text[] not null default '{}';
alter table sales add column if not exists fee numeric(12,2) not null default 0;      -- комісія еквайрингу
alter table sales drop constraint if exists sales_payment_method_check;
alter table sales add constraint sales_payment_method_check check (payment_method in ('cash','card','iban','link','terminal','mixed','other'));
alter table orders add column if not exists brand text;
alter table orders add column if not exists labels text[] not null default '{}';
alter table products add column if not exists external_ref text;
alter table bouquets add column if not exists external_ref text;
alter table expenses add column if not exists external_ref text;
alter table expense_categories add column if not exists is_payout boolean not null default false;  -- видача власникам — не витрата
alter table writeoffs add column if not exists external_ref text;
alter table receipts add column if not exists external_ref text;
alter table payments add column if not exists fee numeric(12,2) not null default 0;
alter table conversations add column if not exists needs_reply boolean not null default false;

create index if not exists sales_created on sales (created_at);
create index if not exists sales_ext on sales (external_ref) where external_ref is not null;
create index if not exists orders_ext on orders (external_ref) where external_ref is not null;
create index if not exists orders_due on orders (due_date);
create index if not exists sale_items_sale on sale_items (sale_id);
create index if not exists order_items_order on order_items (order_id);
create index if not exists payments_sale on payments (sale_id);
create index if not exists payments_created on payments (created_at);
create index if not exists movements_prod on stock_movements (product_id, created_at);
create index if not exists expenses_ext on expenses (external_ref) where external_ref is not null;
create index if not exists writeoffs_ext on writeoffs (external_ref) where external_ref is not null;
create index if not exists receipts_ext on receipts (external_ref) where external_ref is not null;
create index if not exists conv_needs on conversations (needs_reply) where needs_reply;

update bouquets set external_ref = 'Flora24' where external_ref is null and created_by is null and name ~ '^Букет #[0-9]+$';
update expense_categories set is_payout = true where not is_payout and name ~* '(видача власник|інкасац|инкасац|дивіденд)';

-- ---------------------------------------------------------------------
-- 3. Ролі: власник → директор → адміністратор / флорист → кур'єр
--    Власник: усе. Директор: усе, крім доступів персоналу, реквізитів ФОП,
--    токенів каналів та імпорту. Адміністратор і флорист: щоденна робота.
-- ---------------------------------------------------------------------
alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in ('owner','director','admin','florist','courier'));

create or replace function is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and role = 'owner');
$$;
create or replace function is_manager() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active and role in ('owner','director'));
$$;

drop policy if exists owner_write on shops;
drop policy if exists manager_write on shops;
create policy manager_write on shops for all to authenticated using (is_manager()) with check (is_manager());
drop policy if exists owner_write on settings;
drop policy if exists manager_write on settings;
create policy manager_write on settings for all to authenticated using (is_manager()) with check (is_manager());

-- Запрошення: власник створює посилання, людина реєструється за ним і одразу отримує роль
create table if not exists staff_invites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  email text,
  full_name text,
  role text not null default 'florist' check (role in ('director','admin','florist','courier')),
  shop_id uuid references shops(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_by uuid
);
alter table staff_invites enable row level security;
drop policy if exists owner_all on staff_invites;
create policy owner_all on staff_invites for all to authenticated using (is_owner()) with check (is_owner());

create or replace function invite_info(p_token text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('role', role, 'full_name', full_name, 'email', email)
  from staff_invites where token = p_token and used_at is null and created_at > now() - interval '30 days';
$$;
revoke all on function invite_info(text) from public;
grant execute on function invite_info(text) to anon, authenticated;

create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare inv staff_invites; v_first boolean := not exists (select 1 from profiles);
begin
  select * into inv from staff_invites
   where token = nullif(new.raw_user_meta_data->>'invite', '') and used_at is null
     and created_at > now() - interval '30 days'
     and (email is null or lower(email) = lower(new.email))
   for update;
  if found then
    insert into profiles (id, email, full_name, role, shop_id, active)
    values (new.id, new.email, coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), inv.full_name, new.email), inv.role, inv.shop_id, true);
    update staff_invites set used_at = now(), used_by = new.id where token = inv.token;
  else
    insert into profiles (id, email, full_name, role, active)
    values (new.id, new.email, coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), new.email),
            case when v_first then 'owner' else 'florist' end, v_first);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4. Папки з фото (поруч із переписками)
-- ---------------------------------------------------------------------
create table if not exists photo_folders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  note text,
  sort int not null default 0,
  source text not null default 'manual',          -- manual / telegram
  external_ref text,                              -- telegram: chat_id або chat_id:topic_id
  cover_url text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists photo_folders_ext on photo_folders (external_ref) where external_ref is not null;
create table if not exists photos (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid not null references photo_folders(id) on delete cascade,
  url text not null,
  thumb_url text,
  path text,                                      -- шлях у сховищі (для видалення)
  thumb_path text,
  caption text,
  w int, h int, bytes int,
  source text not null default 'upload',          -- upload / telegram
  external_ref text,
  taken_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists photos_folder on photos (folder_id, taken_at desc);
create unique index if not exists photos_ext on photos (external_ref) where external_ref is not null;
alter table photo_folders enable row level security;
alter table photos enable row level security;
drop policy if exists staff_all on photo_folders;
create policy staff_all on photo_folders for all to authenticated using (is_staff()) with check (is_staff());
drop policy if exists staff_all on photos;
create policy staff_all on photos for all to authenticated using (is_staff()) with check (is_staff());
do $$ begin
  drop policy if exists photos_staff_delete on storage.objects;
  create policy photos_staff_delete on storage.objects for delete to authenticated using (bucket_id = 'photos' and public.is_staff());
exception when others then null; end $$;

-- Канал Telegram може бути «фото-групою»: фото з групи складаються в папки
alter table channels add column if not exists purpose text not null default 'chat';   -- chat / photos

-- ---------------------------------------------------------------------
-- 5. Журнал помилок з браузера (щоб бачити, що ламається у дівчат)
-- ---------------------------------------------------------------------
create table if not exists client_errors (
  id bigint generated always as identity primary key,
  user_id uuid default auth.uid(),
  page text, message text, stack text, ua text,
  created_at timestamptz not null default now()
);
alter table client_errors enable row level security;
drop policy if exists any_insert on client_errors;
create policy any_insert on client_errors for insert to authenticated with check (length(coalesce(message, '')) < 2000 and length(coalesce(stack, '')) < 6000);
drop policy if exists manager_read on client_errors;
create policy manager_read on client_errors for select to authenticated using (is_manager());
drop policy if exists manager_delete on client_errors;
create policy manager_delete on client_errors for delete to authenticated using (is_manager());

create table if not exists sync_log (
  id bigint generated always as identity primary key,
  kind text not null, ok boolean not null default true, summary jsonb,
  created_at timestamptz not null default now()
);
alter table sync_log enable row level security;
drop policy if exists manager_read on sync_log;
create policy manager_read on sync_log for select to authenticated using (is_manager());

-- ---------------------------------------------------------------------
-- 6. Переписки: «потребує відповіді» (а не кожне «дякую» як термінове)
-- ---------------------------------------------------------------------
create or replace function trg_message_conv() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'note' then return new; end if;
  update conversations set
    last_message_at = greatest(coalesce(last_message_at, new.created_at), new.created_at),
    last_message_text = case when last_message_at is null or new.created_at >= last_message_at then left(coalesce(new.text, '[вкладення]'), 200) else last_message_text end,
    last_direction = case when last_message_at is null or new.created_at >= last_message_at then new.direction else last_direction end,
    last_in_at = case when new.direction = 'in' then greatest(coalesce(last_in_at, new.created_at), new.created_at) else last_in_at end,
    last_out_at = case when new.direction = 'out' then greatest(coalesce(last_out_at, new.created_at), new.created_at) else last_out_at end,
    unread = case when new.direction = 'in' then unread + 1 else 0 end,
    status = case when last_message_at is not null and new.created_at < last_message_at then status when new.direction = 'in' then 'open' else 'waiting' end,
    needs_reply = case when last_message_at is not null and new.created_at < last_message_at then needs_reply else new.direction = 'in' end,
    urgent = case when new.direction = 'out' then false else urgent end
  where id = new.conversation_id;
  return new;
end $$;
update conversations set needs_reply = (last_direction = 'in' and status <> 'done') where needs_reply is distinct from (last_direction = 'in' and status <> 'done');

-- ---------------------------------------------------------------------
-- 7. Зведення для сегментів клієнтів (без обмеження 1000 рядків)
-- ---------------------------------------------------------------------
create or replace function client_totals() returns jsonb language plpgsql stable as $$
begin
  perform _need_staff();
  return coalesce((select jsonb_object_agg(client_id, jsonb_build_object('sum', s, 'last', l, 'n', n))
    from (select client_id, sum(total) s, max(created_at) l, count(*) n from sales where status = 'completed' and client_id is not null group by 1) x), '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 8. Звіти: київська дата, списання за документами, видача власникам окремо, бренди
-- ---------------------------------------------------------------------
create or replace function report(p_from date, p_to date, p_shop uuid default null) returns jsonb language plpgsql stable as $$
declare res jsonb;
begin
  perform _need_staff();
  with s as (
    select * from sales where status = 'completed' and (p_shop is null or shop_id = p_shop)
      and created_at >= (p_from::timestamp at time zone 'Europe/Kiev') and created_at < ((p_to + 1)::timestamp at time zone 'Europe/Kiev')
  ), si as (
    select si.*, s.shop_id from sale_items si join s on s.id = si.sale_id
  ), w as (
    select wo.* from writeoffs wo
    where (p_shop is null or wo.shop_id = p_shop)
      and wo.created_at >= (p_from::timestamp at time zone 'Europe/Kiev') and wo.created_at < ((p_to + 1)::timestamp at time zone 'Europe/Kiev')
  ), e as (
    select ex.*, ec.name cat, coalesce(ec.is_payout, false) payout from expenses ex left join expense_categories ec on ec.id = ex.category_id
    where ex.date between p_from and p_to and (p_shop is null or ex.shop_id = p_shop)
  )
  select jsonb_build_object(
    'revenue', (select coalesce(sum(total),0) from s),
    'cost', (select coalesce(sum(cost_total),0) from s),
    'checks', (select count(*) from s),
    'avg_check', (select coalesce(round(avg(total),2),0) from s),
    'discounts', (select coalesce(sum(discount + bonus_used),0) from s),
    'fees', (select coalesce(sum(fee),0) from s),
    'no_cost', (select count(*) from s where cost_total = 0 and total > 0),
    'writeoff_cost', (select coalesce(sum(total_cost),0) from w),
    'expenses', (select coalesce(sum(amount),0) from e where not payout),
    'payouts', (select coalesce(sum(amount),0) from e where payout),
    'by_day', (select coalesce(jsonb_agg(x order by d),'[]') from (select kyiv_date(created_at) d, sum(total) revenue, sum(total-cost_total) profit, count(*) checks from s group by 1) x),
    'by_shop', (select coalesce(jsonb_agg(x),'[]') from (select sh.name, sum(s.total) revenue, count(*) checks from s join shops sh on sh.id = s.shop_id group by 1) x),
    'by_brand', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select coalesce(brand,'Без позначки') brand, sum(total) revenue, count(*) checks from s group by 1) x),
    'by_method', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select payment_method, sum(total) revenue, count(*) checks from s group by 1) x),
    'by_channel', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select channel, sum(total) revenue, count(*) checks from s group by 1) x),
    'by_seller', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select coalesce(pf.full_name,'—') seller, sum(s.total) revenue, count(*) checks from s left join profiles pf on pf.id = s.created_by group by 1) x),
    'by_label', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select l label, sum(s.total) revenue, count(*) checks from s, unnest(s.labels) l group by 1 order by 2 desc limit 30) x),
    'top_products', (select coalesce(jsonb_agg(x order by revenue desc),'[]') from (select name, sum(qty) qty, sum(qty*price) revenue, sum(qty*(price-cost)) profit from si group by name order by 3 desc limit 20) x),
    'writeoff_reasons', (select coalesce(jsonb_agg(x order by cost desc),'[]') from (select reason, round(sum(total_cost),2) cost from w group by reason) x),
    'expense_cats', (select coalesce(jsonb_agg(x order by amount desc),'[]') from (select coalesce(cat,'Без категорії') cat, sum(amount) amount from e where not payout group by 1) x)
  ) into res;
  return res;
end $$;

-- Що докупити: витрата = продані позиції + квіти, що пішли в букети; списання — за документами
create or replace function restock(p_days int default 14, p_cover_days int default 7, p_shop uuid default null) returns table (
  product_id uuid, name text, stock numeric, used numeric, written_off numeric, writeoff_pct numeric, per_day numeric, days_left numeric, suggest numeric
) language plpgsql stable as $$
begin
  perform _need_staff();
  return query
  with sold as (
    select si.product_id pid, sum(si.qty) q from sale_items si join sales s on s.id = si.sale_id
    where si.product_id is not null and s.status = 'completed' and s.created_at > now() - make_interval(days => p_days) and (p_shop is null or s.shop_id = p_shop)
    group by 1
  ), bq as (
    select sm.product_id pid, sum(-sm.qty) q from stock_movements sm
    where sm.type in ('bouquet_build','bouquet_return') and sm.created_at > now() - make_interval(days => p_days) and (p_shop is null or sm.shop_id = p_shop)
    group by 1
  ), wo as (
    select wi.product_id pid, sum(wi.qty) q from writeoff_items wi join writeoffs w on w.id = wi.writeoff_id
    where w.created_at > now() - make_interval(days => p_days) and (p_shop is null or w.shop_id = p_shop)
    group by 1
  ), m as (
    select pr.id pid, coalesce(sold.q,0) + coalesce(bq.q,0) used, coalesce(wo.q,0) wo
    from products pr left join sold on sold.pid = pr.id left join bq on bq.pid = pr.id left join wo on wo.pid = pr.id
  ), st as (
    select s.product_id pid, sum(s.qty) qty from stock s where p_shop is null or s.shop_id = p_shop group by s.product_id
  )
  select pr.id, pr.name, coalesce(st.qty,0), m.used, m.wo,
    case when m.used + m.wo > 0 then round(100*m.wo/(m.used + m.wo),1) else 0 end,
    round(m.used/p_days, 2),
    case when m.used > 0 then round(coalesce(st.qty,0)/(m.used/p_days),1) else null end,
    greatest(ceil(m.used/p_days*p_cover_days - coalesce(st.qty,0)), 0)
  from products pr
  join m on m.pid = pr.id
  left join st on st.pid = pr.id
  where pr.is_active and pr.kind <> 'service' and (m.used > 0 or coalesce(st.qty,0) < pr.min_stock or m.wo > 0)
  order by 9 desc, 4 desc;
end $$;

-- ---------------------------------------------------------------------
-- 9. Стан системи (для власника і щогодинної перевірки)
-- ---------------------------------------------------------------------
create or replace function system_status() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb; v_cron jsonb := '[]'::jsonb;
begin
  if not is_manager() then raise exception 'Немає доступу'; end if;
  begin
    execute $q$ select coalesce(jsonb_agg(x), '[]') from (
      select j.jobname, j.schedule,
        (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) last_status,
        (select d.start_time from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1) last_start,
        (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.status <> 'succeeded' and d.start_time > now() - interval '24 hours') failed_24h
      from cron.job j) x $q$ into v_cron;
  exception when others then v_cron := '[]'::jsonb; end;
  select jsonb_build_object(
    'now', now(),
    'flora', (select value from settings where key = 'flora_sync'),
    'flora_log', (select coalesce(jsonb_agg(x), '[]') from (select created_at, ok, summary from sync_log where kind = 'flora' order by id desc limit 12) x),
    'channels', (select coalesce(jsonb_agg(x), '[]') from (
        select c.name, c.kind, c.purpose, c.active, c.connected_at, c.last_error, (cs.extra->>'last_poll')::timestamptz last_poll
        from channels c left join channel_secrets cs on cs.channel_id = c.id order by c.created_at) x),
    'cron', v_cron,
    'needs_reply', (select count(*) from conversations where needs_reply and status <> 'done'),
    'failed_out_24h', (select count(*) from messages where direction = 'out' and status = 'error' and created_at > now() - interval '24 hours'),
    'failed_out', (select coalesce(jsonb_agg(x), '[]') from (select m.created_at, left(m.error, 200) error, cv.name from messages m join conversations cv on cv.id = m.conversation_id
        where m.direction = 'out' and m.status = 'error' and m.created_at > now() - interval '24 hours' order by m.created_at desc limit 5) x),
    'errors_24h', (select count(*) from client_errors where created_at > now() - interval '24 hours'),
    'errors_1h', (select count(*) from client_errors where created_at > now() - interval '1 hour'),
    'errors', (select coalesce(jsonb_agg(x), '[]') from (select e.created_at, e.page, left(e.message, 300) message, p.full_name from client_errors e left join profiles p on p.id = e.user_id
        order by e.id desc limit 15) x),
    'today', (select jsonb_build_object('sales', count(*), 'revenue', coalesce(sum(total),0)) from sales where status = 'completed' and kyiv_date(created_at) = kyiv_date(now())),
    'counts', jsonb_build_object(
      'products', (select count(*) from products where is_active),
      'stock_value', (select coalesce(round(sum(s.qty * p.cost_price),0),0) from stock s join products p on p.id = s.product_id where s.qty > 0),
      'clients', (select count(*) from clients),
      'sales', (select count(*) from sales),
      'photos', (select count(*) from photos),
      'staff', (select count(*) from profiles where active))
  ) into res;
  return res;
end $$;
revoke all on function system_status() from public, anon;
grant execute on function system_status() to authenticated;

-- ---------------------------------------------------------------------
-- 10. Прибирання службових журналів (раз на добу)
-- ---------------------------------------------------------------------
do $$ begin
  perform cron.unschedule('crm-cleanup') from cron.job where jobname = 'crm-cleanup';
  perform cron.schedule('crm-cleanup', '17 3 * * *', $c$
    delete from cron.job_run_details where end_time < now() - interval '3 days';
    delete from public.client_errors where created_at < now() - interval '30 days';
    delete from public.sync_log where created_at < now() - interval '60 days';
  $c$);
exception when others then null; end $$;

-- ---------------------------------------------------------------------
-- 11. Дрібні виправлення даних
-- ---------------------------------------------------------------------
alter table writeoffs alter column reason set default 'В''янення';
update writeoffs set reason = 'В''янення' where reason = 'Увядання';
update bonus_log set reason = 'Нарахування за покупку' where reason = 'Начисление за покупку';
update bonus_log set reason = 'Повернення продажу' where reason = 'Возврат продажи';
update payments set note = 'Повернення' where note = 'Возврат';

-- ---------------------------------------------------------------------
-- 12. Тексти в операціях — українською
-- ---------------------------------------------------------------------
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

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
