-- PollVerse · 004 · White-label brands + minimum app version
-- (Run 001, 002, 003 first.) Run ONCE in Supabase → SQL Editor (owner action). Safe to run again.

-- 1) Brands: a display name (max 30 chars) and a small PNG logo (stored as a data URL).
create table if not exists public.brands (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 30),
  logo        text check (logo is null or (logo like 'data:image/png;base64,%' and char_length(logo) <= 300000)),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.brands enable row level security;   -- no policies = nobody can read/write directly
revoke all on public.brands from anon, authenticated;   -- only the admin function (service key) writes

-- 2) Which brand a teacher account belongs to (NULL = default PollVerse look).
alter table public.profiles add column if not exists brand_id uuid references public.brands(id) on delete set null;

-- 3) The app asks this BEFORE login, with only the typed username. It returns that teacher's brand
--    (name + logo) or nothing. It never returns anything else about the account.
create or replace function public.brand_for_username(p_username text)
returns table (name text, logo text)
language sql stable security definer set search_path = '' as $$
  select b.name, b.logo
    from public.profiles p join public.brands b on b.id = p.brand_id
   where p.username = lower(left(coalesce(p_username, ''), 24))
   limit 1;
$$;
revoke all on function public.brand_for_username(text) from public;
grant execute on function public.brand_for_username(text) to anon, authenticated;

-- 4) Minimum allowed app version (so a very old copy can be switched off). Default 0.0.0 = everyone allowed.
create table if not exists public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
insert into public.app_config (key, value) values ('min_app_version', '0.0.0') on conflict (key) do nothing;

create or replace function public.min_app_version()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_config where key = 'min_app_version'), '0.0.0');
$$;
revoke all on function public.min_app_version() from public;
grant execute on function public.min_app_version() to anon, authenticated;
-- To raise it later (owner, SQL Editor):  update public.app_config set value = '1.20.0' where key = 'min_app_version';

-- 5) Owner's account list now also tells which brand each account has.
drop function if exists public.admin_list_teachers();
create function public.admin_list_teachers()
returns table (username text, display_name text, role text, status text, stored_status text,
               expires_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz,
               in_use boolean, brand_id uuid, brand_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_owner();
  return query
    select p.username, p.display_name, p.role,
           case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now() then 'expired' else p.status end,
           p.status, p.expires_at, p.created_at, u.last_sign_in_at,
           coalesce(a.last_seen > now() - interval '5 minutes', false), p.brand_id, b.name
      from public.profiles p
      left join auth.users u on u.id = p.id
      left join public.app_sessions a on a.user_id = p.id
      left join public.brands b on b.id = p.brand_id
     order by p.username;
end;
$$;
revoke all on function public.admin_list_teachers() from public, anon;
grant execute on function public.admin_list_teachers() to authenticated;
