-- =====================================================================
-- Оновлення 4: чесний прибуток у звіті
-- ---------------------------------------------------------------------
-- Звіт окремо віддає виручку з невідомою собівартістю (no_cost_revenue): продажі без позицій і позиції,
-- яких немає в каталозі (переважно букети з вітрини). Раніше для них прибуток = виручка, і за довгий
-- період прибуток виходив ~96%. Прибуток по днях рахується лише там, де собівартість відома. Файл можна запускати повторно.
-- =====================================================================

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
    -- невідома собівартість: продажі зовсім без позицій + позиції, які не знайшлись у каталозі
    -- (переважно букети з вітрини). Доставка й пакування з нульовою собівартістю вважаються відомими:
    -- доставка оплачується окремо як витрата.
    'no_cost', (select count(*) from s where total > 0 and (not exists (select 1 from si where si.sale_id = s.id)
                  or exists (select 1 from si where si.sale_id = s.id and si.product_id is null and coalesce(si.cost, 0) = 0 and si.price > 0))),
    'no_cost_revenue', (select coalesce(sum(total),0) from s where total > 0 and not exists (select 1 from si where si.sale_id = s.id))
                     + (select coalesce(sum(qty * price),0) from si where product_id is null and coalesce(cost, 0) = 0 and price > 0),
    'writeoff_cost', (select coalesce(sum(total_cost),0) from w),
    'expenses', (select coalesce(sum(amount),0) from e where not payout),
    'payouts', (select coalesce(sum(amount),0) from e where payout),
    'by_day', (select coalesce(jsonb_agg(x order by d),'[]') from (select kyiv_date(created_at) d, sum(total) revenue, sum(total-cost_total) filter (where cost_total > 0 or total = 0) profit, count(*) checks from s group by 1) x),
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
