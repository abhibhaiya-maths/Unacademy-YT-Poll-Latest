-- PollVerse · Migration 001 · teachers + licence status
-- Run ONCE in Supabase Dashboard -> SQL Editor. Safe to read: contains no secrets.

-- 1) One profile row per login account. Clients can only READ their own row.
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text,
  role         text not null default 'teacher' check (role in ('teacher', 'owner')),
  status       text not null default 'pending' check (status in ('active', 'suspended', 'expired', 'pending')),
  expires_at   timestamptz,               -- NULL = no expiry date
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.profiles force row level security;

-- No access at all for anonymous visitors; logged-in users may only SELECT.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));
-- (No insert/update/delete policies: a teacher can never change their own status or expiry.)

-- 2) Whenever the owner creates a user in the dashboard, make the profile automatically.
--    New accounts start as 'pending' (no access) until the owner activates them.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (new.id, lower(split_part(new.email, '@', 1)), lower(split_part(new.email, '@', 1)));
  return new;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3) The ONLY thing the app asks the server: "what is my access right now?"
--    Expiry is decided here using the SERVER clock, never the teacher's computer clock.
create or replace function public.get_my_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
        'username',     p.username,
        'display_name', p.display_name,
        'role',         p.role,
        'status',       case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now()
                             then 'expired' else p.status end,
        'expires_at',   p.expires_at,
        'server_time',  now())
       from public.profiles p
      where p.id = (select auth.uid())),
    jsonb_build_object('status', 'none', 'server_time', now()));
$$;
revoke all on function public.get_my_access() from public, anon;
grant execute on function public.get_my_access() to authenticated;
