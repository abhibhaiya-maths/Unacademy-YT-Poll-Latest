-- PollVerse · Migration 002 · owner admin functions + audit log
-- Run ONCE in Supabase Dashboard -> SQL Editor (after 001). Contains no secrets.
-- Authority lives HERE, on the server: only a profile with role='owner' and status='active' passes is_owner().

-- 1) Append-only audit log. Nobody (not even the owner's browser) can read or write it directly.
create table if not exists public.audit_log (
  id              bigint generated always as identity primary key,
  at              timestamptz not null default now(),
  actor           uuid,
  actor_username  text,
  action          text not null,
  target_username text,
  detail          jsonb not null default '{}'::jsonb
);
alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
revoke all on public.audit_log from anon, authenticated;

create or replace function public.audit_block() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_log is append-only';
end;
$$;
drop trigger if exists audit_no_change on public.audit_log;
create trigger audit_no_change before update or delete on public.audit_log
  for each row execute function public.audit_block();
drop trigger if exists audit_no_truncate on public.audit_log;
create trigger audit_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_block();

-- 2) Who is the owner?
create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                  where p.id = (select auth.uid()) and p.role = 'owner' and p.status = 'active');
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

create or replace function public._require_owner() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'forbidden' using errcode = '42501'; end if;
end;
$$;
revoke all on function public._require_owner() from public, anon, authenticated;

create or replace function public._log(p_action text, p_target text, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor, actor_username, action, target_username, detail)
  values ((select auth.uid()),
          (select username from public.profiles where id = (select auth.uid())),
          p_action, p_target, coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function public._log(text, text, jsonb) from public, anon, authenticated;

-- 3) List all accounts (status already accounts for expiry, using the server clock).
create or replace function public.admin_list_teachers()
returns table (username text, display_name text, role text, status text, stored_status text,
               expires_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_owner();
  return query
    select p.username, p.display_name, p.role,
           case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now() then 'expired' else p.status end,
           p.status, p.expires_at, p.created_at, u.last_sign_in_at
      from public.profiles p left join auth.users u on u.id = p.id
     order by p.username;
end;
$$;

-- 4) Suspend / activate / set pending.
create or replace function public.admin_set_status(p_username text, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.profiles;
begin
  perform public._require_owner();
  if p_status not in ('active', 'suspended', 'pending') then raise exception 'bad status'; end if;
  select * into t from public.profiles where username = lower(p_username);
  if not found then raise exception 'no such user'; end if;
  if t.role = 'owner' then raise exception 'owner accounts cannot be changed here'; end if;
  update public.profiles set status = p_status, updated_at = now() where id = t.id;
  perform public._log('set_status', t.username, jsonb_build_object('from', t.status, 'to', p_status));
end;
$$;

-- 5) Set an exact expiry date (NULL = no expiry).
create or replace function public.admin_set_expiry(p_username text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.profiles;
begin
  perform public._require_owner();
  select * into t from public.profiles where username = lower(p_username);
  if not found then raise exception 'no such user'; end if;
  if t.role = 'owner' then raise exception 'owner accounts cannot be changed here'; end if;
  update public.profiles set expires_at = p_expires_at, updated_at = now() where id = t.id;
  perform public._log('set_expiry', t.username, jsonb_build_object('from', t.expires_at, 'to', p_expires_at));
end;
$$;

-- 6) Monthly renewal in one step: active + (later of today / current expiry) + N days.
create or replace function public.admin_renew(p_username text, p_days int)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare t public.profiles; ne timestamptz;
begin
  perform public._require_owner();
  if p_days is null or p_days < 1 or p_days > 400 then raise exception 'days must be 1..400'; end if;
  select * into t from public.profiles where username = lower(p_username);
  if not found then raise exception 'no such user'; end if;
  if t.role = 'owner' then raise exception 'owner accounts cannot be changed here'; end if;
  ne := greatest(now(), coalesce(t.expires_at, now())) + make_interval(days => p_days);
  update public.profiles set status = 'active', expires_at = ne, updated_at = now() where id = t.id;
  perform public._log('renew', t.username, jsonb_build_object('days', p_days, 'from', t.expires_at, 'to', ne, 'was', t.status));
  return ne;
end;
$$;

-- 7) Read the audit trail (newest first).
create or replace function public.admin_audit(p_limit int default 100)
returns table (id bigint, at timestamptz, actor_username text, action text, target_username text, detail jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_owner();
  return query select a.id, a.at, a.actor_username, a.action, a.target_username, a.detail
                 from public.audit_log a order by a.id desc limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- Only logged-in users may even try the admin_* functions (they refuse anyone who is not the owner).
revoke all on function public.admin_list_teachers() from public, anon;
revoke all on function public.admin_set_status(text, text) from public, anon;
revoke all on function public.admin_set_expiry(text, timestamptz) from public, anon;
revoke all on function public.admin_renew(text, int) from public, anon;
revoke all on function public.admin_audit(int) from public, anon;
grant execute on function public.admin_list_teachers() to authenticated;
grant execute on function public.admin_set_status(text, text) to authenticated;
grant execute on function public.admin_set_expiry(text, timestamptz) to authenticated;
grant execute on function public.admin_renew(text, int) to authenticated;
grant execute on function public.admin_audit(int) to authenticated;
