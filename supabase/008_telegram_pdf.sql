-- Unacademy YT Poll · v1.23.0 · Class Notes / Giveaway PDFs to Telegram
-- Run once in Supabase > SQL Editor (after 007_telegram.sql). Safe to run again.
-- Nothing about the PDF itself is stored: only one small log row per sent file (who, when, how big),
-- so the server can keep the daily limits fair.

alter table public.tg_sends add column if not exists kind text not null default 'card';
alter table public.tg_sends add column if not exists bytes bigint not null default 0;
do $$ begin
  alter table public.tg_sends add constraint tg_sends_kind_ck check (kind in ('card', 'doc'));
exception when duplicate_object then null; end $$;
create index if not exists tg_sends_user_kind_time on public.tg_sends (user_id, kind, sent_at desc);

-- keep the log small: rows older than 40 days are not needed for any limit
delete from public.tg_sends where sent_at < now() - interval '40 days';
