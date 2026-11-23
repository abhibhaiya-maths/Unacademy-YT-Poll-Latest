-- Unacademy YT Poll · 006 · Usage report for the owner (who uses the poll app, how often)
-- Needs 005_hall_of_fame.sql (already run). Run ONCE in Supabase -> SQL Editor. Safe to run again. No secrets.
-- Built from the Hall of Fame class records: one class = one live link on one day with at least one poll.
-- Usage is recorded from app version 1.19.11 onward. Days are counted in Indian time (Asia/Kolkata).

create or replace function public.admin_usage()
returns table (
  username text, display_name text, role text, status text, expires_at timestamptz, last_sign_in_at timestamptz,
  first_class_at timestamptz, last_class_at timestamptz,
  classes_7d int, polls_7d int, classes_30d int, polls_30d int, students_30d int,
  daily int[] -- polls per day for the last 30 days, oldest first, today last
)
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform public._require_owner();
  return query
    with c as (
      select h.user_id, h.held_at, h.polls, h.students, (h.held_at at time zone 'Asia/Kolkata')::date as d
        from public.hof_classes h
       where h.polls > 0 and h.held_at >= now() - interval '60 days'
    )
    select p.username, p.display_name, p.role,
           case when p.status = 'active' and p.expires_at is not null and p.expires_at <= now() then 'expired' else p.status end,
           p.expires_at, u.last_sign_in_at,
           (select min(c.held_at) from c where c.user_id = p.id),
           (select max(c.held_at) from c where c.user_id = p.id),
           (select count(*)::int from c where c.user_id = p.id and c.d > today - 7),
           (select coalesce(sum(c.polls), 0)::int from c where c.user_id = p.id and c.d > today - 7),
           (select count(*)::int from c where c.user_id = p.id and c.d > today - 30),
           (select coalesce(sum(c.polls), 0)::int from c where c.user_id = p.id and c.d > today - 30),
           (select count(distinct k)::int from c cross join lateral jsonb_object_keys(c.students) k where c.user_id = p.id and c.d > today - 30),
           (select array_agg(coalesce((select sum(c.polls)::int from c where c.user_id = p.id and c.d = today - g), 0) order by g desc)
              from generate_series(0, 29) g)
      from public.profiles p
      left join auth.users u on u.id = p.id
     order by p.username;
end;
$$;
revoke all on function public.admin_usage() from public, anon;
grant execute on function public.admin_usage() to authenticated;
