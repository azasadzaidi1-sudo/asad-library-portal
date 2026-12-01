-- =====================================================================
-- The Common Shelf: who came to a book club meet-up
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Needs 18 (book club meet-ups) to have run first.
-- =====================================================================
--
-- Lots of people who tap "Count me in" don't make it, so everything after a
-- meet-up now follows who actually came, as Asad records it:
--
--   * On the meet-up day, Asad's Account page lists everyone who counted
--     themselves in (and Asad), unticked. He ticks who's there, adds anyone
--     who came without counting in, and the number of guests who aren't on
--     the app yet. He can change it until the names are deleted.
--   * From the next morning, for a week, those who came see the card after
--     the meet-up: "Presented a book...? Add it to your shelf" (until they
--     add a book) and "Liked a book someone presented? Browse their shelves"
--     with the shelves of the others who came. If Asad doesn't record who
--     came, nobody gets the card.
--   * When someone who came asks to borrow from, or asks for the pass of,
--     a librarian who was there too, the request card says "Also at the
--     book club meet-up on 11 Dec".
--   * A week after the meet-up the names go (as in 18); the number who
--     came and the number of guests stay, next to the number who said
--     they'd come.
--
--   PART 1  Tables
--   PART 2  Asad: the list for the day, saving who came, his overview
--   PART 3  Members: the card after the meet-up, and closing it
--   PART 4  Request cards: "Also at the book club meet-up"
--   PART 5  The morning job also deletes who came, keeping the number
--   PART 6  Who may call what


-- ---------------------------------------------------------------------
-- PART 1: tables
-- ---------------------------------------------------------------------

alter table public.meetups
  add column guests               int not null default 0 check (guests between 0 and 200),
  add column attendance_taken_at  timestamptz,
  add column came_total           int;     -- kept once the names are deleted

-- One row per member Asad marked as there. nudge_hidden: they closed the
-- card after the meet-up.
create table public.meetup_attendees (
  meetup_id     bigint not null references public.meetups (id) on delete cascade,
  member_id     uuid not null references public.members (id) on delete cascade,
  nudge_hidden  boolean not null default false,
  primary key (meetup_id, member_id)
);

create index meetup_attendees_by_member on public.meetup_attendees (member_id);

-- Read only through the functions below, like the other meet-up tables.
alter table public.meetup_attendees enable row level security;

-- The card after the meet-up now goes to those who came, so "Count me in"
-- no longer needs its own "closed it" mark.
alter table public.meetup_rsvps drop column nudge_hidden;


-- ---------------------------------------------------------------------
-- PART 2: Asad: the list for the day, saving who came, his overview
-- ---------------------------------------------------------------------

-- Who came can be recorded from the meet-up day (people arrive early)
-- until the names are deleted, a week later.
create or replace function public.attendance_open(p_id bigint)
returns public.meetups
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_meetup public.meetups;
begin
  if not public.is_admin() then
    raise exception 'Only the admin records who came.';
  end if;
  select * into v_meetup from public.meetups where id = p_id;
  if v_meetup.id is null or v_meetup.cancelled_at is not null then
    raise exception 'That meet-up isn''t on any more.';
  end if;
  if public.berlin_day(v_meetup.starts_at) > public.berlin_day(now()) then
    raise exception 'Who came can be recorded from the day of the meet-up.';
  end if;
  if v_meetup.names_deleted_at is not null then
    raise exception 'The names for that meet-up have already been deleted.';
  end if;
  return v_meetup;
end;
$$;

-- The list for "Who came?": everyone who counted themselves in, Asad, and
-- anyone already marked as there; in the order they counted themselves in,
-- then the rest by name.
create or replace function public.meetup_attendance(p_id bigint)
returns table (member_id uuid, name text, counted_in boolean, came boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.attendance_open(p_id);
  return query
    with people as (
      select r.member_id as id, r.created_at as counted_at from public.meetup_rsvps r where r.meetup_id = p_id
      union
      select a.member_id, null from public.meetup_attendees a where a.meetup_id = p_id
      union
      select (select auth.uid()), null
    )
    select p.id, coalesce(m.name, 'A new member'),
           bool_or(p.counted_at is not null),
           exists (select 1 from public.meetup_attendees a where a.meetup_id = p_id and a.member_id = p.id)
    from people p
    join public.members m on m.id = p.id
    group by p.id, m.name
    order by min(p.counted_at) nulls last, m.name;
end;
$$;

-- Every member's name, for "Add someone who came" (Asad only).
create or replace function public.meetup_people()
returns table (member_id uuid, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only the admin records who came.';
  end if;
  return query
    select m.id, m.name from public.members m where m.name is not null order by m.name;
end;
$$;

-- Save who came (the whole list each time) and the number of guests who
-- aren't on the app. Returns how many members came.
create or replace function public.save_attendance(p_id bigint, p_came uuid[], p_guests int)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_came uuid[] := coalesce(p_came, '{}');
begin
  perform public.attendance_open(p_id);
  if coalesce(p_guests, 0) not between 0 and 200 then
    raise exception 'The number of guests should be between 0 and 200.';
  end if;

  delete from public.meetup_attendees a where a.meetup_id = p_id and a.member_id <> all (v_came);
  insert into public.meetup_attendees (meetup_id, member_id)
  select p_id, m.id from public.members m where m.id = any (v_came)
  on conflict do nothing;
  update public.meetups set guests = coalesce(p_guests, 0), attendance_taken_at = now() where id = p_id;

  return (select count(*) from public.meetup_attendees a where a.meetup_id = p_id);
end;
$$;

-- Asad's overview (replaces the version in 18): now with how many came,
-- the guests, and whether he has recorded who came.
drop function public.meetups_for_admin();
create function public.meetups_for_admin()
returns table (id bigint, starts_at timestamptz, place text, note text, coming int, names text[],
               attendance_taken boolean, came int, guests int)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only the admin can see this.';
  end if;
  return query
    select m.id, m.starts_at, m.place, m.note,
           coalesce(m.headcount, (select count(*) from public.meetup_rsvps r where r.meetup_id = m.id))::int,
           case when m.names_deleted_at is null then
             array(select coalesce(p.name, 'A new member') from public.meetup_rsvps r
                   join public.members p on p.id = r.member_id
                   where r.meetup_id = m.id order by r.created_at)
           end,
           m.attendance_taken_at is not null,
           case when m.attendance_taken_at is not null then
             coalesce(m.came_total, (select count(*) from public.meetup_attendees a where a.meetup_id = m.id))::int
           end,
           m.guests
    from public.meetups m
    where m.cancelled_at is null
    order by m.starts_at desc
    limit 10;
end;
$$;


-- ---------------------------------------------------------------------
-- PART 3: members: the card after the meet-up, and closing it
-- ---------------------------------------------------------------------

-- What the top of the Catalogue shows (replaces the version in 18). The
-- meet-up part is unchanged. The part after a meet-up:
--   * after_meetup_id: a meet-up in the past week that you came to (as Asad
--     recorded it), if you haven't closed its card and there's something
--     on it
--   * after_add_book: you haven't added a book since the meet-up
--   * after_shelves: the shelves of the others who came, as
--     [{ "owner_id": ..., "name": "Mira" }, ...] by name
drop function public.meetup_card();
create function public.meetup_card()
returns table (meetup_id bigint, starts_at timestamptz, place text, note text, coming int,
               i_am_coming boolean, after_meetup_id bigint, after_add_book boolean, after_shelves jsonb)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_me    uuid := (select auth.uid());
  v_today date := public.berlin_day(now());
  v_next  public.meetups;
  v_after public.meetups;
begin
  if v_me is null then
    return;
  end if;

  -- The latest one whose day isn't over (as in 18).
  select * into v_next from public.meetups m
  where m.cancelled_at is null and public.berlin_day(m.starts_at) >= v_today
  order by m.starts_at desc
  limit 1;

  meetup_id := v_next.id;
  starts_at := v_next.starts_at;
  place := v_next.place;
  note := v_next.note;
  if v_next.id is not null then
    coming := (select count(*) from public.meetup_rsvps r where r.meetup_id = v_next.id);
    i_am_coming := exists (select 1 from public.meetup_rsvps r where r.meetup_id = v_next.id and r.member_id = v_me);
  end if;

  -- The last week's meet-up you came to, from the morning after.
  select m.* into v_after
  from public.meetups m
  join public.meetup_attendees a on a.meetup_id = m.id and a.member_id = v_me
  where m.cancelled_at is null
    and m.attendance_taken_at is not null
    and public.berlin_day(m.starts_at) < v_today
    and public.berlin_day(m.starts_at) > v_today - 7
    and not a.nudge_hidden
  order by m.starts_at desc
  limit 1;

  if v_after.id is not null then
    after_add_book := not exists (
      select 1 from public.copies c where c.owner_id = v_me and c.created_at > v_after.starts_at);
    select coalesce(jsonb_agg(jsonb_build_object('owner_id', p.id, 'name', p.name) order by p.name), '[]'::jsonb)
      into after_shelves
    from public.meetup_attendees a
    join public.members p on p.id = a.member_id
    where a.meetup_id = v_after.id and a.member_id <> v_me
      and exists (select 1 from public.copies c where c.owner_id = p.id and c.removed_at is null);
    if after_add_book or jsonb_array_length(after_shelves) > 0 then
      after_meetup_id := v_after.id;
    else
      after_add_book := null;
      after_shelves := null;
    end if;
  end if;

  return next;
end;
$$;

-- Closing the card after the meet-up (replaces the version in 18).
create or replace function public.hide_meetup_nudge(p_id bigint)
returns void
language sql security definer set search_path = ''
as $$
  update public.meetup_attendees set nudge_hidden = true
  where meetup_id = p_id and member_id = (select auth.uid());
$$;


-- ---------------------------------------------------------------------
-- PART 4: request cards: "Also at the book club meet-up"
-- ---------------------------------------------------------------------

-- For the signed-in librarian: the people whose request or pass request
-- is waiting for them and who came to a meet-up the librarian came to too,
-- while the names are kept. One row per person: the latest such meet-up.
create or replace function public.met_at_meetup()
returns table (borrower_id uuid, met_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.member_id, max(m.starts_at)
  from public.meetup_attendees mine
  join public.meetups m on m.id = mine.meetup_id
  join public.meetup_attendees a on a.meetup_id = mine.meetup_id and a.member_id <> mine.member_id
  where mine.member_id = (select auth.uid())
    and m.cancelled_at is null and m.names_deleted_at is null
    and (
      exists (select 1 from public.reservations r
              where r.owner_id = mine.member_id and r.member_id = a.member_id and r.status = 'pending_approval')
      or exists (select 1 from public.borrower_approvals ba
                 where ba.owner_id = mine.member_id and ba.borrower_id = a.member_id and ba.status = 'pending')
    )
  group by a.member_id;
$$;


-- ---------------------------------------------------------------------
-- PART 5: the morning job
-- ---------------------------------------------------------------------

-- As in 18 (the reminder the morning before), and a week after a meet-up
-- the names of who came are deleted too, keeping the number.
create or replace function public.meetup_morning()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := public.berlin_day(now());
  v_row   record;
  v_count int := 0;
begin
  for v_row in
    select m.id, m.starts_at, m.place, r.member_id
    from public.meetups m
    join public.meetup_rsvps r on r.meetup_id = m.id
    where m.cancelled_at is null and public.berlin_day(m.starts_at) = v_today + 1
  loop
    perform public.notify(v_row.member_id, 'Book club meet-up tomorrow',
      to_char(v_row.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' at ' || v_row.place ||
        '. Don''t forget the book you can''t put down.',
      '#catalogue', 'meetup-' || v_row.id,
      'meetup-reminder:' || v_row.id || ':' || v_row.member_id || ':' || public.berlin_day(v_row.starts_at));
    v_count := v_count + 1;
  end loop;

  update public.meetups m
  set headcount = (select count(*) from public.meetup_rsvps r where r.meetup_id = m.id),
      came_total = case when m.attendance_taken_at is not null
                        then (select count(*) from public.meetup_attendees a where a.meetup_id = m.id) end,
      names_deleted_at = now()
  where m.names_deleted_at is null and public.berlin_day(m.starts_at) <= v_today - 7;
  delete from public.meetup_rsvps r
  using public.meetups m
  where m.id = r.meetup_id and m.names_deleted_at is not null;
  delete from public.meetup_attendees a
  using public.meetups m
  where m.id = a.meetup_id and m.names_deleted_at is not null;

  return v_count;
end;
$$;


-- ---------------------------------------------------------------------
-- PART 6: who may call what
-- ---------------------------------------------------------------------

revoke execute on function public.attendance_open(bigint) from public, anon, authenticated;
revoke execute on function public.meetup_attendance(bigint) from public, anon;
revoke execute on function public.meetup_people() from public, anon;
revoke execute on function public.save_attendance(bigint, uuid[], int) from public, anon;
revoke execute on function public.meetups_for_admin() from public, anon;
revoke execute on function public.meetup_card() from public, anon;
revoke execute on function public.met_at_meetup() from public, anon;

-- (The admin functions check is_admin() themselves.)
grant execute on function public.meetup_attendance(bigint) to authenticated;
grant execute on function public.meetup_people() to authenticated;
grant execute on function public.save_attendance(bigint, uuid[], int) to authenticated;
grant execute on function public.meetups_for_admin() to authenticated;
grant execute on function public.meetup_card() to authenticated;
grant execute on function public.met_at_meetup() to authenticated;

-- Quick check: should say true (the morning job from 18 is still there).
select public.meetup_job_scheduled() as meetup_job_scheduled;
