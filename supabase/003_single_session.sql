-- PollVerse · Migration 003 · one teacher account = one device at a time
-- Run ONCE in Supabase Dashboard -> SQL Editor (after 001 and 002). Contains no secrets.
--
-- How it works: every login gets its own session id (inside the login token, "session_id").
-- get_my_access() - which the app already calls at login and every 2 minutes - records that id.
-- A second device with a different session id gets status 'in_use' while the first one is still
-- checking in. If the first device vanishes (crash, power cut) the claim expires after 5 minutes.
-- Owner accounts are exempt.

create table if not exists public.app_sessions (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  session_id text not null,
  last_seen  timestamptz not null default now()
);
alter table public.app_sessions enable row level security;
alter table public.app_sessions force row level security;
revoke all on public.app_sessions from anon, authenticated;

create or replace function public.get_my_access()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  p   public.profiles;
  sid text := coalesce((select auth.jwt()) ->> 'session_id', '');
  st  text;
  got text;
begin
  select * into p from public.profiles where id = (select auth.uid());
  if not found then
    return jsonb_build_object('status', 'none', 'server_time', now());
  end if;

  st := case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now()
             then 'expired' else p.status end;

  if st = 'active' and p.role <> 'owner' and sid <> '' then
    insert into public.app_sessions as s (user_id, session_id, last_seen)
    values (p.id, sid, now())
    on conflict (user_id) do update
       set session_id = excluded.session_id, last_seen = now()
     where s.session_id = excluded.session_id or s.last_seen < now() - interval '5 minutes'
    returning s.session_id into got;
    if got is null then st := 'in_use'; end if;
  end if;

  return jsonb_build_object(
    'username', p.username, 'display_name', p.display_name, 'role', p.role,
    'status', st, 'expires_at', p.expires_at, 'server_time', now());
end;
$$;
revoke all on function public.get_my_access() from public, anon;
grant execute on function public.get_my_access() to authenticated;

-- Called when the app is closed / signed out, so the teacher can open it elsewhere right away.
create or replace function public.release_session()
returns void language sql volatile security definer set search_path = '' as $$
  delete from public.app_sessions
   where user_id = (select auth.uid()) and session_id = coalesce((select auth.jwt()) ->> 'session_id', '');
$$;
revoke all on function public.release_session() from public, anon;
grant execute on function public.release_session() to authenticated;

-- Owner: free a stuck account (e.g. teacher's old computer died).
create or replace function public.admin_clear_session(p_username text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.profiles;
begin
  perform public._require_owner();
  select * into t from public.profiles where username = lower(p_username);
  if not found then raise exception 'no such user'; end if;
  delete from public.app_sessions where user_id = t.id;
  perform public._log('clear_session', t.username, '{}'::jsonb);
end;
$$;
revoke all on function public.admin_clear_session(text) from public, anon;
grant execute on function public.admin_clear_session(text) to authenticated;

-- Teacher list now also says whether the account is currently open somewhere.
drop function if exists public.admin_list_teachers();
create function public.admin_list_teachers()
returns table (username text, display_name text, role text, status text, stored_status text,
               expires_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz, in_use boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_owner();
  return query
    select p.username, p.display_name, p.role,
           case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now() then 'expired' else p.status end,
           p.status, p.expires_at, p.created_at, u.last_sign_in_at,
           coalesce(a.last_seen > now() - interval '5 minutes', false)
      from public.profiles p
      left join auth.users u on u.id = p.id
      left join public.app_sessions a on a.user_id = p.id
     order by p.username;
end;
$$;
revoke all on function public.admin_list_teachers() from public, anon;
grant execute on function public.admin_list_teachers() to authenticated;
