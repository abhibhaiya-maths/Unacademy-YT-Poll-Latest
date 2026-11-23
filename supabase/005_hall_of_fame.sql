-- Unacademy YT Poll · 005 · Hall of Fame (class history) + teacher display name
-- Needs 001, 002 and 003 (already run). Does NOT need 004.
-- Run ONCE in Supabase -> SQL Editor (owner action). Safe to run again. Contains no secrets.

-- 1) One row per class (one live link on one day) per teacher: a compact summary per student.
--    students = {"<youtube channel id>": [name, correct, answered, tenths of a second on correct answers, wrote in chat 0/1], ...}
create table if not exists public.hof_classes (
  user_id    uuid not null references auth.users (id) on delete cascade,
  class_key  text not null check (class_key ~ '^[A-Za-z0-9_-]{3,40}_[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  held_at    timestamptz not null,
  polls      int not null default 0 check (polls between 0 and 1000),
  students   jsonb not null default '{}'::jsonb check (jsonb_typeof(students) = 'object' and pg_column_size(students) < 1500000),
  updated_at timestamptz not null default now(),
  primary key (user_id, class_key)
);
create index if not exists hof_classes_user_time on public.hof_classes (user_id, held_at desc);
alter table public.hof_classes enable row level security;
alter table public.hof_classes force row level security;
revoke all on public.hof_classes from anon, authenticated; -- no direct access: only the two functions below

-- An account may use the Hall of Fame only while it is active (owner always).
create or replace function public._hof_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
     where p.id = (select auth.uid())
       and (p.role = 'owner' or (p.status = 'active' and (p.expires_at is null or p.expires_at > now())))
  );
$$;
revoke all on function public._hof_allowed() from public, anon, authenticated;

-- 2) Save (or update) one class. The app always sends the WHOLE class, so saving twice never double-counts.
--    Also deletes this teacher's classes older than 60 days.
create or replace function public.hof_save(p_class_key text, p_held_at timestamptz, p_polls int, p_students jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public._hof_allowed() then raise exception 'not allowed' using errcode = '42501'; end if; -- 403: the app keeps the class and retries later
  if p_held_at is null or p_held_at > now() + interval '1 day' or p_held_at < now() - interval '60 days' then raise exception 'bad time'; end if;
  insert into public.hof_classes as h (user_id, class_key, held_at, polls, students, updated_at)
  values ((select auth.uid()), p_class_key, p_held_at, greatest(0, coalesce(p_polls, 0)), coalesce(p_students, '{}'::jsonb), now())
  on conflict (user_id, class_key) do update
     set held_at = least(h.held_at, excluded.held_at), polls = excluded.polls, students = excluded.students, updated_at = now();
  delete from public.hof_classes where user_id = (select auth.uid()) and held_at < now() - interval '60 days';
end;
$$;
revoke all on function public.hof_save(text, timestamptz, int, jsonb) from public, anon;
grant execute on function public.hof_save(text, timestamptz, int, jsonb) to authenticated;

-- 3) Read my classes of the last N days (max 60).
create or replace function public.hof_list(p_days int default 30)
returns table (class_key text, held_at timestamptz, polls int, students jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public._hof_allowed() then raise exception 'not allowed' using errcode = '42501'; end if; -- 403: the app keeps the class and retries later
  return query
    select h.class_key, h.held_at, h.polls, h.students
      from public.hof_classes h
     where h.user_id = (select auth.uid())
       and h.held_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 60))
     order by h.held_at;
end;
$$;
revoke all on function public.hof_list(int) from public, anon;
grant execute on function public.hof_list(int) to authenticated;

-- 4) Owner: set the name a teacher's Hall of Fame shows ("Abhinay Sir" -> "Abhinay Sir's Classes").
--    Works for owner accounts too (the owner also teaches).
create or replace function public.admin_set_display_name(p_username text, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.profiles; n text;
begin
  perform public._require_owner();
  n := btrim(regexp_replace(coalesce(p_name, ''), '[<>[:cntrl:]]', '', 'g'));
  if char_length(n) < 1 or char_length(n) > 40 then raise exception 'name must be 1..40 characters'; end if;
  select * into t from public.profiles where username = lower(p_username);
  if not found then raise exception 'no such user'; end if;
  update public.profiles set display_name = n, updated_at = now() where id = t.id;
  perform public._log('set_display_name', t.username, jsonb_build_object('from', t.display_name, 'to', n));
end;
$$;
revoke all on function public.admin_set_display_name(text, text) from public, anon;
grant execute on function public.admin_set_display_name(text, text) to authenticated;
