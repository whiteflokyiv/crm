-- =====================================================================
-- Курс валют по днях для реклами Meta
-- ---------------------------------------------------------------------
-- Таблиця fx_rates зберігає курс на кожен день: Монобанк «Продаж» (source = 'mono'),
-- а також кеш міжбанку (minfin, 'interbank') і НБУ ('nbu') для старих днів, коли курсу Монобанку немає.
-- Монобанк не віддає архів, тому pg_cron кожні 3 години записує поточний курс Монобанку
-- (останній запис дня залишається курсом цього дня). Файл можна запускати повторно.
-- Потрібно: instagram-poll.sql уже запущений (ключ private.app_secrets 'poll' і check_poll_key).
-- =====================================================================

create table if not exists public.fx_rates (
  day date not null,
  ccy text not null,
  rate numeric(12,4) not null,
  source text not null check (source in ('mono','interbank','nbu')),
  updated_at timestamptz not null default now(),
  primary key (day, ccy)
);
alter table public.fx_rates enable row level security;
drop policy if exists fx_rates_read on public.fx_rates;
create policy fx_rates_read on public.fx_rates for select to authenticated using (true);
-- записує лише функція meta-ads (сервісна роль)
revoke insert, update, delete on public.fx_rates from anon, authenticated;

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule('fx-mono') where exists (select 1 from cron.job where jobname = 'fx-mono');
-- о 08:05, 11:05, 14:05, 17:05, 20:05, 23:05 за Києвом (UTC+2)
select cron.schedule('fx-mono', '5 6,9,12,15,18,21 * * *', $$
  select net.http_post(
    url := 'https://pbmnwhuxtjwnbchemtml.supabase.co/functions/v1/meta-ads',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-poll-key', (select value from private.app_secrets where key = 'poll')),
    body := '{}'::jsonb, timeout_milliseconds := 30000)
$$);

select jobname, schedule from cron.job order by jobname;
