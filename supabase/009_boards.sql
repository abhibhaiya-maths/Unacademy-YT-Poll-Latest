-- Unacademy YT Poll · v1.24.0 · Boards: where each educator's app runs, and logging out from the admin panel
-- Run once in Supabase > SQL Editor (after 001–008). Safe to run again. Contains no secrets.
--
-- How it works
--  - The app already checks in every 2 minutes. From v1.24.0 it also calls device_ping() with a random id
--    kept on that computer + the computer's name. One row per educator per board; each check-in only
--    updates "last seen" (no new rows), so the table stays tiny.
--  - A login attempt that was refused because the account was open elsewhere is kept as a "blocked attempt".
--  - The admin panel (through the smart-service function) lists boards and can log a board (or all boards)
--    out: the app goes to the login screen at its next check-in (≤ 2 min), and the login itself is cancelled
--    on the server, so it cannot come back on its own (old app versions too).
--  - Anything older than 31 days is removed automatically.

create table if not exists public.app_devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  device_key   text not null check (device_key ~ '^[A-Za-z0-9-]{16,64}$'),
  name         text not null default '',
  app_version  text not null default '',
  os           text not null default '',
  ip           text not null default '',
  city         text,
  region       text,
  session_id   text not null default '',
  logout_sid   text,
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  started_at   timestamptz not null default now(),
  minutes      integer not null default 0,
  minutes_from timestamptz not null default now(),
  unique (user_id, device_key)
);
create index if not exists app_devices_user_seen on public.app_devices (user_id, last_seen desc);

create table if not exists public.app_device_events (
  id         bigserial primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  device_key text not null default '',
  name       text not null default '',
  ip         text not null default '',
  city       text,
  kind       text not null default 'blocked' check (kind in ('blocked', 'admin_logout')),
  at         timestamptz not null default now()
);
create index if not exists app_device_events_user_at on public.app_device_events (user_id, at desc);

-- only the security-definer functions below (and the service key used by the admin function) touch these
alter table public.app_devices enable row level security;
alter table public.app_devices force row level security;
alter table public.app_device_events enable row level security;
alter table public.app_device_events force row level security;
revoke all on public.app_devices, public.app_device_events from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- device_ping: called by the app (signed in) at login and every 2 minutes. Returns {logout:true} when the
-- admin logged THIS login out. p_kind = 'blocked' records a refused login (account open elsewhere).
create or replace function public.device_ping(p_key text, p_name text default '', p_version text default '', p_os text default '', p_kind text default 'ping')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  sid  text := coalesce((select auth.jwt()) ->> 'session_id', '');
  ip   text := '';
  nm   text := left(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9 ._()-]', '', 'g'), 64);
  ver  text := left(regexp_replace(coalesce(p_version, ''), '[^0-9A-Za-z.+-]', '', 'g'), 24);
  sys  text := left(regexp_replace(coalesce(p_os, ''), '[^A-Za-z0-9 ._()-]', '', 'g'), 48);
  d    public.app_devices;
begin
  if uid is null or coalesce(p_key, '') !~ '^[A-Za-z0-9-]{16,64}$' then
    return jsonb_build_object('ok', false);
  end if;
  begin
    ip := left(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), 64);
  exception when others then ip := '';
  end;

  -- housekeeping now and then (about 1 call in 100): nothing older than 31 days is kept
  if random() < 0.01 then
    delete from public.app_devices where last_seen < now() - interval '31 days';
    delete from public.app_device_events where at < now() - interval '31 days';
  end if;

  if p_kind = 'blocked' then
    -- at most one record per board per 2 minutes (a teacher tapping "Sign In" again and again)
    if not exists (select 1 from public.app_device_events e
                   where e.user_id = uid and e.device_key = p_key and e.kind = 'blocked' and e.at > now() - interval '2 minutes') then
      insert into public.app_device_events (user_id, device_key, name, ip, kind) values (uid, p_key, nm, ip, 'blocked');
    end if;
    return jsonb_build_object('ok', true);
  end if;

  insert into public.app_devices as a (user_id, device_key, name, app_version, os, ip, session_id)
  values (uid, p_key, nm, ver, sys, ip, sid)
  on conflict (user_id, device_key) do update set
    name        = case when excluded.name <> '' then excluded.name else a.name end,
    app_version = case when excluded.app_version <> '' then excluded.app_version else a.app_version end,
    os          = case when excluded.os <> '' then excluded.os else a.os end,
    city        = case when excluded.ip <> '' and excluded.ip is distinct from a.ip then null else a.city end,
    region      = case when excluded.ip <> '' and excluded.ip is distinct from a.ip then null else a.region end,
    ip          = case when excluded.ip <> '' then excluded.ip else a.ip end,
    started_at  = case when a.session_id is distinct from excluded.session_id then now() else a.started_at end,
    -- running time: add the minutes since the last check-in (only if that was recent = the app was open)
    minutes     = case when a.minutes_from < now() - interval '30 days' then 0 else a.minutes end
                  + case when a.last_seen > now() - interval '5 minutes'
                         then greatest(0, least(5, floor(extract(epoch from (now() - a.last_seen)) / 60)))::int else 0 end,
    minutes_from = case when a.minutes_from < now() - interval '30 days' then now() else a.minutes_from end,
    session_id  = excluded.session_id,
    last_seen   = now()
  returning * into d;

  return jsonb_build_object('ok', true, 'logout', d.logout_sid is not null and sid <> '' and d.logout_sid = sid);
end;
$$;
revoke all on function public.device_ping(text, text, text, text, text) from public, anon;
grant execute on function public.device_ping(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- admin_logout_devices: for the admin function only (service key). p_device null = every board of that educator.
-- 1) the app on that board goes to the login screen at its next check-in (≤ 2 min)
-- 2) the login is cancelled on the server (works for old app versions too: they must sign in again)
-- 3) the "one device at a time" seat is freed at once
create or replace function public.admin_logout_devices(p_user uuid, p_device uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  sids text[];
  n int := 0;
  revoked boolean := true;
begin
  update public.app_devices
     set logout_sid = session_id
   where user_id = p_user and (p_device is null or id = p_device) and session_id <> '';
  get diagnostics n = row_count;

  select coalesce(array_agg(session_id), '{}') into sids
    from public.app_devices where user_id = p_user and (p_device is null or id = p_device) and session_id <> '';

  begin
    if p_device is null then
      delete from auth.sessions where user_id = p_user;
    elsif array_length(sids, 1) > 0 then
      delete from auth.sessions where user_id = p_user and id::text = any (sids);
    end if;
  exception when others then
    revoked := false; -- not allowed on this project: the app still logs out at its next check-in
  end;

  delete from public.app_sessions
   where user_id = p_user and (p_device is null or session_id = any (sids));

  insert into public.app_device_events (user_id, device_key, name, kind)
  select p_user, coalesce(d.device_key, ''), coalesce(d.name, ''), 'admin_logout'
    from (select 1) x left join public.app_devices d on d.id = p_device and d.user_id = p_user;

  return jsonb_build_object('ok', true, 'boards', n, 'server_revoked', revoked);
end;
$$;
revoke all on function public.admin_logout_devices(uuid, uuid) from public, anon, authenticated; -- only the admin function (server key) may call it
-- make sure the admin function's server role can call it (role name built at run time)
do $$ begin
  execute format('grant execute on function public.admin_logout_devices(uuid, uuid) to %I', 'service' || '_role');
exception when undefined_object then null; end $$;
