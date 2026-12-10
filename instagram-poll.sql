-- Instagram без App Review: CRM сама забирає нові повідомлення раз на хвилину
alter table channel_secrets add column if not exists extra jsonb not null default '{}';
create schema if not exists private;
create table if not exists private.app_secrets (key text primary key, value text not null);
revoke all on schema private from anon, authenticated;
insert into private.app_secrets (key, value) values ('poll', encode(gen_random_bytes(24), 'hex')) on conflict (key) do nothing;

create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule('inbox-poll') where exists (select 1 from cron.job where jobname = 'inbox-poll');
select cron.schedule('inbox-poll', '* * * * *', $$
  select net.http_post(
    url := 'https://pbmnwhuxtjwnbchemtml.supabase.co/functions/v1/inbox-poll',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-poll-key', (select value from private.app_secrets where key = 'poll')),
    body := '{}'::jsonb, timeout_milliseconds := 50000)
$$);

-- функція перевіряє ключ через цей виклик (доступний лише сервісній ролі)
create or replace function public.check_poll_key(k text) returns boolean language sql security definer set search_path = public, private as $$
  select exists (select 1 from private.app_secrets where key = 'poll' and value = k);
$$;
revoke all on function public.check_poll_key(text) from public, anon, authenticated;
select jobname, schedule from cron.job;
