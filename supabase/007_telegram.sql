-- 007 · Telegram report cards through ONE central bot (v1.22.0)
-- Run once in Supabase > SQL Editor (after 001–006). Safe to run again.
--
-- The owner saves each teacher's Telegram channel / group in the admin panel (checked with the bot first).
-- The app never sees the bot token and never chooses where to send: the "telegram-send" function looks up
-- the signed-in teacher's own channel here. A teacher can only ever post to their own channel.

alter table public.profiles add column if not exists tg_chat text;        -- numeric chat id ("-100…") or "@name"
alter table public.profiles add column if not exists tg_title text;       -- channel / group title (shown in the app)
alter table public.profiles add column if not exists tg_link text;        -- what the owner typed, e.g. t.me/mathsvalebhaiya
alter table public.profiles add column if not exists tg_ok boolean not null default false; -- bot can post there (last check)
alter table public.profiles add column if not exists tg_checked_at timestamptz;

do $$ begin
  alter table public.profiles add constraint profiles_tg_chat_chk
    check (tg_chat is null or tg_chat ~ '^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?[0-9]{1,20})$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_tg_title_chk check (tg_title is null or length(tg_title) <= 128);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_tg_link_chk check (tg_link is null or length(tg_link) <= 80);
exception when duplicate_object then null; end $$;

-- One row per card sent: used for the "1 per minute, 30 per day" limit and for the owner's records.
create table if not exists public.tg_sends (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_at timestamptz not null default now(),
  chat text not null
);
create index if not exists tg_sends_user_time on public.tg_sends (user_id, sent_at desc);
alter table public.tg_sends enable row level security; -- no policies: only the server functions (service key) touch it
revoke all on public.tg_sends from anon, authenticated;

-- Teachers must not change their own Telegram target: only the owner (through the admin function) does.
revoke update (tg_chat, tg_title, tg_link, tg_ok, tg_checked_at) on public.profiles from authenticated;

-- The app asks: which channel is mine? (title + link only; nothing to change here)
create or replace function public.my_telegram()
returns table (title text, link text, ok boolean)
language sql stable security definer set search_path = '' as $$
  select p.tg_title, p.tg_link, (p.tg_chat is not null and p.tg_ok)
    from public.profiles p
   where p.id = auth.uid() and p.tg_chat is not null;
$$;
revoke all on function public.my_telegram() from public, anon;
grant execute on function public.my_telegram() to authenticated;

-- Admin list: same as 004 plus the Telegram columns.
drop function if exists public.admin_list_teachers();
create function public.admin_list_teachers()
returns table (username text, display_name text, role text, status text, stored_status text,
               expires_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz,
               in_use boolean, brand_id uuid, brand_name text,
               tg_link text, tg_title text, tg_ok boolean, tg_checked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_owner();
  return query
    select p.username, p.display_name, p.role,
           case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now() then 'expired' else p.status end,
           p.status, p.expires_at, p.created_at, u.last_sign_in_at,
           coalesce(a.last_seen > now() - interval '5 minutes', false), p.brand_id, b.name,
           p.tg_link, p.tg_title, p.tg_ok, p.tg_checked_at
      from public.profiles p
      left join auth.users u on u.id = p.id
      left join public.app_sessions a on a.user_id = p.id
      left join public.brands b on b.id = p.brand_id
     order by p.username;
end;
$$;
revoke all on function public.admin_list_teachers() from public, anon;
grant execute on function public.admin_list_teachers() to authenticated;
