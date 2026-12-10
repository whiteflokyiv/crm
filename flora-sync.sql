-- =====================================================================
-- Синхронізація з Flora24 — поки магазин працює в обох системах.
--   flora_state(key)   → що CRM уже знає (щоб не відкривати зайві сторінки Flora24)
--   flora_sync(key, p) → приймає знімок із Flora24 і оновлює CRM
-- Flora24 — джерело правди: товари, ціни, залишки, клієнти, бонуси, продажі,
-- замовлення, витрати, списання і приходи в CRM підтягуються до її стану.
-- Ключ лежить у private.app_secrets ('flora'); без нього функції нічого не роблять.
-- Запускати після update-2.sql. Можна запускати повторно.
-- =====================================================================
set client_min_messages = warning;

insert into private.app_secrets (key, value)
values ('flora', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- Звідки взято фото (адреса у Flora24): саме фото копіюється у сховище CRM
alter table products add column if not exists photo_src text;
alter table bouquets add column if not exists photo_src text;
update products set photo_src = photo_url where photo_src is null and photo_url ~ '^https://[a-z0-9.-]*flora24\.online/';
update bouquets set photo_src = photo_url where photo_src is null and photo_url ~ '^https://[a-z0-9.-]*flora24\.online/';

create table if not exists flora_orders (
  n text primary key,
  href text,
  fp text,
  row jsonb not null,
  detail jsonb,
  tx jsonb,
  changed boolean not null default true,
  gone boolean not null default false,
  sale_id uuid,
  order_id uuid,
  first_seen timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  detail_at timestamptz
);
create table if not exists flora_docs (
  kind text not null, ext_id text not null, fp text, seen_at timestamptz not null default now(),
  primary key (kind, ext_id)
);
alter table flora_orders enable row level security;
alter table flora_docs enable row level security;

create or replace function _guess_kind(s text) returns text language sql immutable as $$
  select case
    when lower(s) ~ '(упак|пакув|плівк|папір|бумаг|стрічк|лент|коробк|тішью|кошик)' then 'packaging'
    when lower(s) ~ '(вазон|горщ|горш)' then 'pot'
    when lower(s) ~ '(доставк|послуг|услуг|збірк|сборк)' then 'service'
    when lower(s) ~ '(декор|іграшк|игрушк|свічк|свеч|листівк|открытк)' then 'decor'
    when lower(s) ~ '(цукерк|конфет|подар|шар|фрукт)' then 'gift'
    else 'flower' end;
$$;

create or replace function flora_state(p_key text) returns jsonb
language plpgsql security definer set search_path = public, private as $$
begin
  if not exists (select 1 from private.app_secrets where key = 'flora' and value = p_key) then
    perform pg_sleep(1); raise exception 'forbidden';
  end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_object_agg(n, jsonb_build_array(fp, detail is not null)) from flora_orders where seen_at > now() - interval '90 days'), '{}'::jsonb),
    'docs', coalesce((select jsonb_object_agg(kind || ':' || ext_id, fp) from flora_docs where seen_at > now() - interval '90 days'), '{}'::jsonb),
    'last', (select value from settings where key = 'flora_sync'));
end $$;

create or replace function flora_sync(p_key text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, private
set statement_timeout = '120s'
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_shop uuid; v_def_ent uuid;
  r record; r2 record; d jsonb;
  v_ref text; v_sale uuid; v_order uuid; v_client uuid; v_ent uuid; v_sale_ent uuid; v_doc uuid; v_sup uuid;
  v_status text; v_total numeric; v_disc numeric; v_fee numeric; v_gross numeric;
  v_created timestamptz; v_paid timestamptz; v_pm text; v_channel text; v_och text; v_brand text; v_labels text[];
  v_refunded boolean; v_active boolean; v_ostatus text; v_dtype text; v_comment text; v_complete boolean;
  v_min bigint; v_max bigint; v_gone text[]; v_from timestamptz;
  n_seen int := 0; n_chg int := 0; n_sn int := 0; n_su int := 0; n_it int := 0; n_on int := 0; n_ou int := 0; n_del int := 0;
  n_pi int := 0; n_pu int := 0; n_pd int := 0; n_st int := 0; n_ci int := 0; n_cb int := 0; n_bi int := 0; n_bs int := 0;
  n_ei int := 0; n_ed int := 0; n_wn int := 0; n_rn int := 0; n_tmp int := 0;
  warn text[] := '{}';
  res jsonb;
begin
  if not exists (select 1 from private.app_secrets where key = 'flora' and value = p_key) then
    perform pg_sleep(1); raise exception 'forbidden';
  end if;
  select id into v_shop from shops order by created_at limit 1;
  if v_shop is null then raise exception 'У CRM ще немає магазину'; end if;
  select id into v_def_ent from legal_entities order by is_default desc, created_at limit 1;

  begin
    -- ================= товари і ціни =================
    if jsonb_typeof(p->'products'->'rows') = 'array' and jsonb_array_length(p->'products'->'rows') > 0 then
      insert into categories (name, kind)
      select distinct on (lower(x.category)) x.category, _guess_kind(x.category)
      from jsonb_to_recordset(p->'products'->'rows') as x(category text)
      where coalesce(x.category, '') <> '' and not exists (select 1 from categories c where lower(c.name) = lower(x.category))
      on conflict (name) do nothing;

      with src as (
        select distinct on (lower(btrim(x.name))) btrim(x.name) as name, x.category, coalesce(x.cost, 0) cost, coalesce(x.price, 0) price,
               case when x.photo ~ '^https://' and x.photo !~* '(//my\.flora24\.online/|logo|placeholder)' then x.photo end as photo
        from jsonb_to_recordset(p->'products'->'rows') as x(name text, category text, cost numeric, price numeric, photo text)
        where btrim(coalesce(x.name, '')) <> ''
      ), upd as (
        -- Фото з Flora24 підставляється, лише якщо в CRM свого фото немає (завантажене в CRM не перезаписується).
        -- photo_src — адреса фото у Flora24; саме фото потім копіюється у сховище CRM (папка flora), тож повторно береться лише коли у Flora24 воно змінилось.
        update products pr set cost_price = src.cost, sale_price = src.price, category_id = coalesce(c.id, pr.category_id), is_active = true, external_ref = 'Flora24',
               photo_url = case when src.photo is not null and pr.photo_src is distinct from src.photo and (pr.photo_url is null or pr.photo_url ~ 'flora24\.online/' or pr.photo_url like '%/flora/%') then src.photo else pr.photo_url end,
               photo_src = case when src.photo is not null and pr.photo_src is distinct from src.photo and (pr.photo_url is null or pr.photo_url ~ 'flora24\.online/' or pr.photo_url like '%/flora/%') then src.photo else pr.photo_src end
        from src left join categories c on lower(c.name) = lower(src.category)
        where lower(btrim(pr.name)) = lower(src.name)
          and (pr.cost_price <> src.cost or pr.sale_price <> src.price or not pr.is_active or pr.external_ref is distinct from 'Flora24'
               or (c.id is not null and pr.category_id is distinct from c.id)
               or (src.photo is not null and pr.photo_src is distinct from src.photo and (pr.photo_url is null or pr.photo_url ~ 'flora24\.online/' or pr.photo_url like '%/flora/%')))
        returning pr.id
      ), ins as (
        insert into products (name, category_id, kind, cost_price, sale_price, external_ref, photo_url, photo_src)
        select src.name, c.id, coalesce(c.kind, _guess_kind(src.name)), src.cost, src.price, 'Flora24', src.photo, src.photo
        from src left join categories c on lower(c.name) = lower(src.category)
        where not exists (select 1 from products pr where lower(btrim(pr.name)) = lower(src.name))
        returning id
      )
      select (select count(*) from upd), (select count(*) from ins) into n_pu, n_pi;

      if coalesce((p->'products'->>'complete')::boolean, false)
         and jsonb_array_length(p->'products'->'rows') >= 0.8 * (select count(*) from products where is_active and external_ref = 'Flora24') then
        update products pr set is_active = false
        where pr.is_active and pr.external_ref = 'Flora24'
          and not exists (select 1 from jsonb_array_elements(p->'products'->'rows') x where lower(btrim(x->>'name')) = lower(btrim(pr.name)));
        get diagnostics n_pd = row_count;
      end if;
    end if;

    -- ================= залишки (знімок складу) =================
    if jsonb_typeof(p->'stock'->'rows') = 'array' and jsonb_array_length(p->'stock'->'rows') > 0 then
      v_complete := coalesce((p->'stock'->>'complete')::boolean, false);
      if v_complete then
        select count(*) into n_tmp from stock s join products pr on pr.id = s.product_id
        where s.shop_id = v_shop and s.qty <> 0 and pr.kind <> 'service'
          and not exists (select 1 from jsonb_array_elements(p->'stock'->'rows') x where lower(btrim(x->>'name')) = lower(btrim(pr.name)));
        if n_tmp > 0.5 * greatest((select count(*) from stock where shop_id = v_shop and qty <> 0), 20) then
          v_complete := false;
          warn := warn || format('Залишки: у знімку бракує %s позицій, що є в CRM — обнулення пропущено', n_tmp);
        end if;
      end if;
      with f as (
        select lower(btrim(x.name)) nm, sum(coalesce(x.qty, 0)) qty
        from jsonb_to_recordset(p->'stock'->'rows') as x(name text, qty numeric) group by 1
      ), pr as (
        select distinct on (lower(btrim(name))) id, lower(btrim(name)) nm, cost_price
        from products where kind <> 'service' order by lower(btrim(name)), is_active desc, created_at
      ), cur as (
        select pr.id, pr.nm, pr.cost_price, coalesce(s.qty, 0) qty from pr left join stock s on s.product_id = pr.id and s.shop_id = v_shop
      ), dlt as (
        select cur.id, coalesce(f.qty, 0) - cur.qty delta, cur.cost_price
        from cur left join f on f.nm = cur.nm
        where (f.nm is not null or v_complete) and coalesce(f.qty, 0) <> cur.qty
      ), ins as (
        insert into stock_movements (shop_id, product_id, qty, type, unit_cost, note)
        select v_shop, id, delta, 'adjust', cost_price, 'Flora24' from dlt returning 1
      )
      select count(*) into n_st from ins;
    end if;

    -- ================= букети на вітрині =================
    if jsonb_typeof(p->'bouquets'->'rows') = 'array' then
      with src as (
        select distinct on (btrim(x.name)) btrim(x.name) as name, coalesce(x.price, 0) price, coalesce(x.cost, 0) cost, nullif(x.img, '') img
        from jsonb_to_recordset(p->'bouquets'->'rows') as x(name text, price numeric, cost numeric, img text, qty numeric)
        where coalesce(x.qty, 1) > 0 and btrim(coalesce(x.name, '')) <> ''
      ), upd as (
        update bouquets b set price = src.price, cost = case when src.cost > 0 then src.cost else b.cost end,
          photo_url = case when src.img is not null and b.photo_src is distinct from src.img then src.img else b.photo_url end,
          photo_src = case when src.img is not null and b.photo_src is distinct from src.img then src.img else b.photo_src end,
          status = case when b.status in ('sold', 'writeoff', 'disassembled') then 'showcase' else b.status end
        from src where b.external_ref = 'Flora24' and b.name = src.name
        returning b.id
      ), ins as (
        insert into bouquets (shop_id, name, price, cost, photo_url, photo_src, status, external_ref)
        select v_shop, src.name, src.price, src.cost, src.img, src.img, 'showcase', 'Flora24' from src
        where not exists (select 1 from bouquets b where b.external_ref = 'Flora24' and b.name = src.name)
        returning id
      )
      select count(*) into n_bi from ins;
      if coalesce((p->'bouquets'->>'complete')::boolean, false) then
        update bouquets b set status = 'sold'
        where b.external_ref = 'Flora24' and b.status in ('showcase', 'reserved')
          and not exists (select 1 from jsonb_array_elements(p->'bouquets'->'rows') x where btrim(x->>'name') = b.name and coalesce((x->>'qty')::numeric, 1) > 0);
        get diagnostics n_bs = row_count;
      end if;
    end if;

    -- ================= клієнти і бонуси =================
    if jsonb_typeof(p->'customers'->'rows') = 'array' then
      with src as (
        select distinct on (x.phone) btrim(x.name) as name, x.phone
        from jsonb_to_recordset(p->'customers'->'rows') as x(name text, phone text) where coalesce(x.phone, '') <> ''
      ), ins as (
        insert into clients (name, phone, source) select nullif(name, ''), phone, 'flora24' from src
        on conflict (phone) do nothing returning id
      )
      select count(*) into n_ci from ins;
      with src as (
        select distinct on (lower(btrim(x.name))) btrim(x.name) as name
        from jsonb_to_recordset(p->'customers'->'rows') as x(name text, phone text)
        where coalesce(x.phone, '') = '' and btrim(coalesce(x.name, '')) <> ''
      ), ins as (
        insert into clients (name, source) select name, 'flora24' from src
        where not exists (select 1 from clients c where lower(btrim(c.name)) = lower(src.name))
        returning id
      )
      select n_ci + count(*) into n_ci from ins;
      with src as (
        select x.phone, btrim(x.name) as name, coalesce(x.bonuses, 0) bonuses
        from jsonb_to_recordset(p->'customers'->'rows') as x(name text, phone text, bonuses numeric)
      ), m as (
        select distinct on (c.id) c.id, c.bonus_balance old, src.bonuses new
        from src join clients c on (coalesce(src.phone, '') <> '' and c.phone = src.phone)
                                 or (coalesce(src.phone, '') = '' and c.phone is null and lower(btrim(c.name)) = lower(src.name))
        where c.bonus_balance <> src.bonuses
      ), lg as (
        insert into bonus_log (client_id, amount, reason) select id, new - old, 'Flora24' from m returning 1
      ), up as (
        update clients c set bonus_balance = m.new from m where c.id = m.id returning 1
      )
      select count(*) into n_cb from up;
    end if;

    -- ================= замовлення → продажі і замовлення CRM =================
    if jsonb_typeof(p->'orders'->'rows') = 'array' then
      insert into flora_orders as fo (n, href, fp, row, seen_at, changed)
      select x->>'n', x->>'href', x->>'fp', x, v_now, true
      from jsonb_array_elements(p->'orders'->'rows') x where coalesce(x->>'n', '') <> ''
      on conflict (n) do update set href = excluded.href, row = excluded.row, seen_at = excluded.seen_at, gone = false,
        changed = fo.changed or fo.fp is distinct from excluded.fp or fo.gone, fp = excluded.fp;
      get diagnostics n_seen = row_count;
    end if;
    if jsonb_typeof(p->'details') = 'object' then
      update flora_orders fo set detail = dd.value, detail_at = v_now, changed = true
      from jsonb_each(p->'details') dd where fo.n = dd.key;
    end if;
    if jsonb_typeof(p->'tx'->'rows') = 'array' then
      update flora_orders fo set tx = t.j, changed = true
      from (
        select x.n, jsonb_build_object(
          'code', (array_agg(x.code order by x.at desc) filter (where x.code is not null and not coalesce(x.refund, false)))[1],
          'gross', coalesce(sum(x.amount + coalesce(x.fee, 0)) filter (where not coalesce(x.refund, false)), 0),
          'fee', coalesce(sum(x.fee) filter (where not coalesce(x.refund, false)), 0),
          'refund_at', max(x.at) filter (where coalesce(x.refund, false))) j
        from jsonb_to_recordset(p->'tx'->'rows') as x(n text, at timestamptz, amount numeric, fee numeric, code text, refund boolean)
        where x.n is not null group by x.n
      ) t
      where fo.n = t.n and fo.tx is distinct from t.j;
    end if;

    for r in select * from flora_orders where changed order by (case when n ~ '^[0-9]+$' then n::bigint end) nulls last loop
      n_chg := n_chg + 1;
      d := r.detail;
      v_ref := 'Flora24 №' || r.n;
      v_status := coalesce(r.row->>'status', '');
      v_total := coalesce((r.row->>'total')::numeric, 0);
      v_disc := abs(coalesce((r.row->>'discount')::numeric, 0));
      v_created := nullif(r.row->>'created', '')::timestamptz;
      v_paid := nullif(r.row->>'paid', '')::timestamptz;
      v_pm := coalesce(nullif(r.row->>'pm', ''), 'other');
      v_channel := nullif(r.row->>'channel', '');
      v_brand := nullif(r.row->>'brand', '');
      v_labels := array(select jsonb_array_elements_text(case when jsonb_typeof(r.row->'labels') = 'array' then r.row->'labels' else '[]'::jsonb end));
      v_ent := (select id from legal_entities where pay_code = r.tx->>'code' order by created_at limit 1);
      v_fee := coalesce((r.tx->>'fee')::numeric, 0);
      v_gross := coalesce((r.tx->>'gross')::numeric, 0);
      v_refunded := v_status in ('Refunded', 'Canceled');
      v_active := v_status not in ('Completed', 'Canceled', 'Refunded');

      v_client := null;
      if coalesce(d->'customer'->>'phone', '') <> '' then
        insert into clients (name, phone, source) values (nullif(d->'customer'->>'name', ''), d->'customer'->>'phone', 'flora24')
        on conflict (phone) do update set name = coalesce(clients.name, excluded.name) returning id into v_client;
      elsif coalesce(r.row->>'customer', '') <> '' then
        select id into v_client from clients where lower(btrim(name)) = lower(btrim(r.row->>'customer')) order by created_at limit 1;
      end if;

      -- ---- продаж (гроші отримано) ----
      select id into v_sale from sales where external_ref = v_ref order by created_at limit 1;
      if v_paid is not null and (v_status <> 'Canceled' or v_sale is not null) then
        if v_sale is null then
          insert into sales (shop_id, legal_entity_id, client_id, channel, brand, labels, subtotal, discount, total, payment_method, status, external_ref, created_at, fee)
          values (v_shop, v_ent, v_client, coalesce(v_channel, 'flora24'), v_brand, v_labels, v_total + v_disc, v_disc, v_total, v_pm,
                  case when v_refunded then 'refunded' else 'completed' end, v_ref, v_paid, v_fee)
          returning id into v_sale;
          n_sn := n_sn + 1;
        else
          update sales set legal_entity_id = coalesce(v_ent, legal_entity_id), client_id = coalesce(v_client, client_id),
            channel = coalesce(v_channel, channel), brand = coalesce(v_brand, brand), labels = v_labels,
            subtotal = v_total + v_disc, discount = v_disc, total = v_total, payment_method = v_pm,
            status = case when v_refunded then 'refunded' else 'completed' end, created_at = v_paid, fee = v_fee
          where id = v_sale;
          n_su := n_su + 1;
        end if;
        select legal_entity_id into v_sale_ent from sales where id = v_sale;
        delete from payments where sale_id = v_sale and note like 'Flora24%';
        if v_pm = 'mixed' and v_gross > 0 and v_gross < v_total then
          insert into payments (shop_id, legal_entity_id, sale_id, amount, method, note, created_at, fee) values
            (v_shop, v_sale_ent, v_sale, v_gross, 'iban', 'Flora24', v_paid, v_fee),
            (v_shop, null, v_sale, v_total - v_gross, 'cash', 'Flora24', v_paid, 0);
        else
          insert into payments (shop_id, legal_entity_id, sale_id, amount, method, note, created_at, fee)
          values (v_shop, v_sale_ent, v_sale, v_total, v_pm, 'Flora24', v_paid, v_fee);
        end if;
        if v_refunded then
          insert into payments (shop_id, legal_entity_id, sale_id, amount, method, note, created_at)
          select shop_id, legal_entity_id, sale_id, -amount, method, 'Flora24 · повернення', coalesce((r.tx->>'refund_at')::timestamptz, v_now)
          from payments where sale_id = v_sale and note = 'Flora24';
        end if;
        if jsonb_typeof(d->'items') = 'array' and jsonb_array_length(d->'items') > 0 then
          delete from sale_items where sale_id = v_sale;
          insert into sale_items (sale_id, product_id, bouquet_id, name, qty, price, cost)
          select v_sale, pr.id, bq.id, x.name, x.qty, x.price,
                 coalesce(pr.cost_price, bq.cost, (p->'bq_costs'->>x.name)::numeric, 0)
          from jsonb_to_recordset(d->'items') as x(name text, qty numeric, price numeric)
          left join lateral (select id, cost_price from products where lower(btrim(name)) = lower(btrim(x.name)) order by is_active desc, created_at limit 1) pr on true
          left join lateral (select id, cost from bouquets where external_ref = 'Flora24' and name = btrim(x.name) order by created_at desc limit 1) bq on pr.id is null
          where coalesce(x.name, '') <> '' and coalesce(x.qty, 0) <> 0;
          update sales set cost_total = coalesce((select round(sum(qty * cost), 2) from sale_items where sale_id = v_sale), 0) where id = v_sale;
          n_it := n_it + 1;
        end if;
      elsif v_sale is not null then
        -- оплату зняли або замовлення скасували після оплати
        update sales set status = 'refunded' where id = v_sale and status <> 'refunded';
        if not exists (select 1 from payments where sale_id = v_sale and amount < 0) then
          insert into payments (shop_id, legal_entity_id, sale_id, amount, method, note, created_at)
          select shop_id, legal_entity_id, sale_id, -amount, method, 'Flora24 · повернення', v_now from payments where sale_id = v_sale and amount > 0;
        end if;
      end if;

      -- ---- замовлення в роботі (доставка / самовивіз попереду) ----
      select id into v_order from orders where external_ref = v_ref order by created_at limit 1;
      if v_active or v_order is not null then
        v_ostatus := case
          when v_status in ('Canceled', 'Refunded') then 'cancelled'
          when v_status = 'Completed' then 'done'
          when v_status = 'Shipped' or coalesce(d->'timeline', '{}'::jsonb) ? 'Shipped' then 'delivering'
          when v_status = 'Assembled' or coalesce(d->'timeline', '{}'::jsonb) ? 'Assembled' then 'ready'
          when v_paid is not null then 'confirmed'
          else 'new' end;
        v_och := case when v_channel in ('instagram', 'viber', 'telegram', 'phone', 'offline', 'site', 'second_flowers', 'other') then v_channel else 'other' end;
        v_dtype := case when d->'delivery'->>'type' in ('delivery', 'pickup') then d->'delivery'->>'type' end;
        v_comment := nullif(concat_ws(' · ', nullif(d->>'comment', ''), nullif(d->'delivery'->>'notes', '')), '');
        if v_order is null then
          insert into orders (shop_id, legal_entity_id, client_id, channel, brand, labels, status, delivery_type, due_date, due_time,
                              recipient_name, recipient_phone, address, comment, subtotal, discount, delivery_fee, total, paid,
                              sale_id, external_ref, created_at, completed_at)
          values (v_shop, coalesce(v_ent, v_def_ent), v_client, v_och, v_brand, v_labels, v_ostatus, coalesce(v_dtype, 'delivery'),
                  nullif(r.row->>'due_date', '')::date, nullif(r.row->>'due_time', ''),
                  nullif(d->'delivery'->>'recipient', ''), nullif(d->'delivery'->>'phone', ''), nullif(d->'delivery'->>'address', ''), v_comment,
                  v_total + v_disc, v_disc, 0, v_total, case when v_paid is not null and not v_refunded then v_total else 0 end,
                  v_sale, v_ref, coalesce(v_created, v_now),
                  case when v_ostatus = 'done' then coalesce(nullif(d->'timeline'->>'Completed', '')::timestamptz, v_now) end)
          returning id into v_order;
          n_on := n_on + 1;
        else
          update orders set legal_entity_id = coalesce(v_ent, legal_entity_id), client_id = coalesce(v_client, client_id),
            channel = v_och, brand = coalesce(v_brand, brand), labels = v_labels, status = v_ostatus,
            delivery_type = coalesce(v_dtype, delivery_type),
            due_date = coalesce(nullif(r.row->>'due_date', '')::date, due_date), due_time = coalesce(nullif(r.row->>'due_time', ''), due_time),
            recipient_name = coalesce(nullif(d->'delivery'->>'recipient', ''), recipient_name),
            recipient_phone = coalesce(nullif(d->'delivery'->>'phone', ''), recipient_phone),
            address = coalesce(nullif(d->'delivery'->>'address', ''), address),
            comment = coalesce(v_comment, comment),
            subtotal = v_total + v_disc, discount = v_disc, delivery_fee = 0, total = v_total,
            paid = case when v_paid is not null and not v_refunded then v_total else 0 end,
            sale_id = coalesce(v_sale, sale_id),
            completed_at = case when v_ostatus = 'done' then coalesce(completed_at, nullif(d->'timeline'->>'Completed', '')::timestamptz, v_now) end
          where id = v_order;
          n_ou := n_ou + 1;
        end if;
        if jsonb_typeof(d->'items') = 'array' and jsonb_array_length(d->'items') > 0 then
          delete from order_items where order_id = v_order;
          insert into order_items (order_id, product_id, name, qty, price)
          select v_order, pr.id, x.name, x.qty, x.price
          from jsonb_to_recordset(d->'items') as x(name text, qty numeric, price numeric)
          left join lateral (select id from products where lower(btrim(name)) = lower(btrim(x.name)) order by is_active desc, created_at limit 1) pr on true
          where coalesce(x.name, '') <> '' and coalesce(x.qty, 0) <> 0;
        end if;
        if v_sale is not null then update sales set order_id = v_order where id = v_sale and order_id is distinct from v_order; end if;
      end if;

      update flora_orders set changed = false, sale_id = v_sale, order_id = v_order where n = r.n;
    end loop;

    -- ---- замовлення, яких у Flora24 більше немає (видалені) ----
    if coalesce((p->'orders'->>'complete')::boolean, false) and n_seen > 20 then
      select min(n::bigint), max(n::bigint) into v_min, v_max from flora_orders where seen_at = v_now and n ~ '^[0-9]+$';
      v_from := nullif(p->'orders'->>'from', '')::timestamptz;
      if v_from is not null and not exists (select 1 from flora_orders where seen_at = v_now and nullif(row->>'created', '')::timestamptz < v_from - interval '1 day') then
        select array_agg(x.num) into v_gone from (
          select substring(s.external_ref from '[0-9]+$') num from sales s
          where s.external_ref ~ '^Flora24 №[0-9]+$' and s.status = 'completed'
            and substring(s.external_ref from '[0-9]+$')::bigint between v_min and v_max
            and not exists (select 1 from flora_orders fo where fo.n = substring(s.external_ref from '[0-9]+$') and fo.seen_at = v_now)
          union
          select substring(o.external_ref from '[0-9]+$') from orders o
          where o.external_ref ~ '^Flora24 №[0-9]+$' and o.status not in ('cancelled', 'done')
            and substring(o.external_ref from '[0-9]+$')::bigint between v_min and v_max
            and not exists (select 1 from flora_orders fo where fo.n = substring(o.external_ref from '[0-9]+$') and fo.seen_at = v_now)
        ) x;
        n_tmp := coalesce(array_length(v_gone, 1), 0);
        if n_tmp between 1 and 5 then
          delete from payments where note like 'Flora24%' and sale_id in (select id from sales where external_ref in (select 'Flora24 №' || g from unnest(v_gone) g));
          update sales set status = 'refunded' where status = 'completed' and external_ref in (select 'Flora24 №' || g from unnest(v_gone) g);
          update orders set status = 'cancelled' where status not in ('cancelled', 'done') and external_ref in (select 'Flora24 №' || g from unnest(v_gone) g);
          update flora_orders set gone = true where n = any(v_gone);
          n_del := n_tmp;
          warn := warn || ('Видалені у Flora24 замовлення прибрано з виручки: №' || array_to_string(v_gone, ', №'));
        elsif n_tmp > 5 then
          warn := warn || format('У Flora24 не знайдено %s замовлень, які є в CRM (№%s…) — нічого не змінено, перевірте фільтри списку', n_tmp, v_gone[1]);
        end if;
      end if;
    end if;

    -- ================= витрати =================
    if jsonb_typeof(p->'expenses'->'rows') = 'array' then
      insert into expense_categories (name, is_payout)
      select x.category, bool_or(coalesce(x.payout, false))
      from jsonb_to_recordset(p->'expenses'->'rows') as x(category text, payout boolean)
      where coalesce(x.category, '') <> '' group by x.category
      on conflict (name) do nothing;
      with src as (
        select distinct on (x.ref) * from jsonb_to_recordset(p->'expenses'->'rows')
          as x(ref text, at timestamptz, date date, amount numeric, category text, method text, comment text)
        where coalesce(x.ref, '') <> ''
      ), ins as (
        insert into expenses (shop_id, category_id, amount, date, method, note, external_ref, created_at)
        select v_shop, ec.id, src.amount, src.date, coalesce(nullif(src.method, ''), 'cash'), nullif(src.comment, ''), src.ref, coalesce(src.at, v_now)
        from src left join expense_categories ec on ec.name = src.category
        where not exists (select 1 from expenses e where e.external_ref = src.ref)
        returning 1
      )
      select count(*) into n_ei from ins;
      if coalesce((p->'expenses'->>'complete')::boolean, false) and nullif(p->'expenses'->>'from', '') is not null then
        delete from expenses e
        where e.external_ref like 'F24E:%' and e.date >= (p->'expenses'->>'from')::date
          and not exists (select 1 from jsonb_array_elements(p->'expenses'->'rows') x where x->>'ref' = e.external_ref);
        get diagnostics n_ed = row_count;
      end if;
    end if;

    -- ================= списання =================
    if jsonb_typeof(p->'wastes'->'rows') = 'array' then
      for r2 in select * from jsonb_to_recordset(p->'wastes'->'rows')
                  as x(id text, at timestamptz, reason text, comment text, status text, total numeric, items jsonb, fp text) loop
        continue when coalesce(r2.id, '') = '';
        insert into flora_docs (kind, ext_id, fp, seen_at) values ('waste', r2.id, case when jsonb_typeof(r2.items) = 'array' then r2.fp end, v_now)
        on conflict (kind, ext_id) do update set seen_at = excluded.seen_at, fp = case when jsonb_typeof(r2.items) = 'array' then excluded.fp else flora_docs.fp end;
        select id into v_doc from writeoffs where external_ref = r2.id limit 1;
        if r2.status is distinct from 'Finished' then
          if v_doc is not null then delete from writeoffs where id = v_doc; end if;
          continue;
        end if;
        if v_doc is null then
          insert into writeoffs (shop_id, reason, note, total_cost, external_ref, created_at)
          values (v_shop, coalesce(nullif(r2.reason, ''), 'Інше'), nullif(r2.comment, ''), coalesce(r2.total, 0), r2.id, coalesce(r2.at, v_now))
          returning id into v_doc;
          n_wn := n_wn + 1;
        else
          update writeoffs set reason = coalesce(nullif(r2.reason, ''), reason), note = nullif(r2.comment, ''), total_cost = coalesce(r2.total, total_cost), created_at = coalesce(r2.at, created_at)
          where id = v_doc;
        end if;
        if jsonb_typeof(r2.items) = 'array' then
          delete from writeoff_items where writeoff_id = v_doc;
          insert into writeoff_items (writeoff_id, product_id, qty, unit_cost)
          select v_doc, pr.id, x.qty, coalesce(x.cost, pr.cost_price, 0)
          from jsonb_to_recordset(r2.items) as x(name text, qty numeric, cost numeric)
          join lateral (select id, cost_price from products where lower(btrim(name)) = lower(btrim(x.name)) order by is_active desc, created_at limit 1) pr on true
          where coalesce(x.qty, 0) <> 0;
        end if;
      end loop;
      if coalesce((p->'wastes'->>'complete')::boolean, false) and nullif(p->'wastes'->>'from', '') is not null then
        delete from writeoffs w
        where w.external_ref like 'WST-%' and w.created_at >= (p->'wastes'->>'from')::timestamptz
          and not exists (select 1 from jsonb_array_elements(p->'wastes'->'rows') x where x->>'id' = w.external_ref);
      end if;
    end if;

    -- ================= приходи від постачальників =================
    if jsonb_typeof(p->'supplies'->'rows') = 'array' then
      for r2 in select * from jsonb_to_recordset(p->'supplies'->'rows')
                  as x(id text, at timestamptz, supplier text, comment text, status text, total numeric, items jsonb, fp text) loop
        continue when coalesce(r2.id, '') = '';
        insert into flora_docs (kind, ext_id, fp, seen_at) values ('supply', r2.id, case when jsonb_typeof(r2.items) = 'array' then r2.fp end, v_now)
        on conflict (kind, ext_id) do update set seen_at = excluded.seen_at, fp = case when jsonb_typeof(r2.items) = 'array' then excluded.fp else flora_docs.fp end;
        select id into v_doc from receipts where external_ref = r2.id limit 1;
        if r2.status is distinct from 'Finished' then
          if v_doc is not null then delete from receipts where id = v_doc; end if;
          continue;
        end if;
        v_sup := null;
        if coalesce(r2.supplier, '') not in ('', '—') then
          select id into v_sup from suppliers where lower(btrim(name)) = lower(btrim(r2.supplier)) order by created_at limit 1;
          if v_sup is null then insert into suppliers (name) values (btrim(r2.supplier)) returning id into v_sup; end if;
        end if;
        if v_doc is null then
          insert into receipts (shop_id, supplier_id, doc_date, total, note, external_ref, created_at)
          values (v_shop, v_sup, kyiv_date(coalesce(r2.at, v_now)), coalesce(r2.total, 0), nullif(nullif(r2.comment, ''), '—'), r2.id, coalesce(r2.at, v_now))
          returning id into v_doc;
          n_rn := n_rn + 1;
        else
          update receipts set supplier_id = coalesce(v_sup, supplier_id), doc_date = kyiv_date(coalesce(r2.at, created_at)), total = coalesce(r2.total, total),
            note = nullif(nullif(r2.comment, ''), '—'), created_at = coalesce(r2.at, created_at)
          where id = v_doc;
        end if;
        if jsonb_typeof(r2.items) = 'array' then
          delete from receipt_items where receipt_id = v_doc;
          insert into receipt_items (receipt_id, product_id, qty, unit_cost, unit_cost_uah)
          select v_doc, pr.id, x.qty, coalesce(x.cost, 0), coalesce(x.cost, 0)
          from jsonb_to_recordset(r2.items) as x(name text, qty numeric, cost numeric)
          join lateral (select id from products where lower(btrim(name)) = lower(btrim(x.name)) order by is_active desc, created_at limit 1) pr on true
          where coalesce(x.qty, 0) <> 0;
        end if;
      end loop;
      if coalesce((p->'supplies'->>'complete')::boolean, false) and nullif(p->'supplies'->>'from', '') is not null then
        delete from receipts w
        where w.external_ref like 'SPL-%' and w.created_at >= (p->'supplies'->>'from')::timestamptz
          and not exists (select 1 from jsonb_array_elements(p->'supplies'->'rows') x where x->>'id' = w.external_ref);
      end if;
    end if;

    res := jsonb_build_object(
      'ok', true, 'at', v_now, 'range', p->'orders'->>'range',
      'orders_seen', n_seen, 'orders_changed', n_chg,
      'sales_new', n_sn, 'sales_upd', n_su, 'with_items', n_it, 'orders_new', n_on, 'orders_upd', n_ou, 'removed', n_del,
      'products_new', n_pi, 'products_upd', n_pu, 'products_off', n_pd, 'stock_adj', n_st,
      'clients_new', n_ci, 'bonus_upd', n_cb, 'bouquets_new', n_bi, 'bouquets_sold', n_bs,
      'expenses_new', n_ei, 'expenses_del', n_ed, 'wastes_new', n_wn, 'supplies_new', n_rn,
      'pending_details', (select count(*) from flora_orders where detail is null and seen_at = v_now),
      'open_orders', (select count(*) from orders where external_ref like 'Flora24%' and status not in ('done', 'cancelled')),
      'today', (select jsonb_build_object('sales', count(*), 'revenue', coalesce(sum(total), 0)) from sales where status = 'completed' and kyiv_date(created_at) = kyiv_date(v_now)),
      'stock_value', (select coalesce(round(sum(s.qty * pr.cost_price), 0), 0) from stock s join products pr on pr.id = s.product_id where s.qty > 0),
      'scraper_errors', coalesce(p->'errors', '[]'::jsonb), 'warnings', to_jsonb(warn),
      'took_ms', round(extract(epoch from clock_timestamp() - v_now) * 1000));
  exception when others then
    res := jsonb_build_object('ok', false, 'at', v_now, 'error', sqlerrm, 'scraper_errors', coalesce(p->'errors', '[]'::jsonb));
  end;

  insert into settings (key, value) values ('flora_sync', res) on conflict (key) do update set value = excluded.value;
  insert into sync_log (kind, ok, summary) values ('flora', coalesce((res->>'ok')::boolean, false), res);
  return res;
end $$;

revoke all on function flora_state(text) from public;
revoke all on function flora_sync(text, jsonb) from public;
grant execute on function flora_state(text) to anon, authenticated, service_role;
grant execute on function flora_sync(text, jsonb) to anon, authenticated, service_role;
notify pgrst, 'reload schema';

-- Логотип Flora24, який вона показує замість відсутнього фото, фотографією товару не вважається
update products set photo_url = null where photo_url like 'https://my.flora24.online/%';
update bouquets set photo_url = null where photo_url like 'https://my.flora24.online/%';
