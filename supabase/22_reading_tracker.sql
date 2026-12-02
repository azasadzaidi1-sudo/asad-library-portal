-- =====================================================================
-- The Common Shelf: the reading tracker, for every member
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Needs 01-21 to have run first. The live app keeps working after you
-- run it; merge the pull request straight after.
-- =====================================================================
--
-- Every member gets a private reading list: Want to read, Reading, Read
-- and Didn't finish, with the date they finished, a goal for the year and
-- stats on the Reading page. Any book can go on it, not only books on a
-- shelf here. Only the member sees their own list: there's no admin
-- exception in the app.
--
-- "Interested" becomes Want to read. Librarians no longer see who's
-- interested in their books; for a title they own, they see how many of
-- their own library pass holders want to read it, without names.
--
-- Borrowing links in: picking up a book puts it in Reading, and after
-- it's returned the Reading page asks "Did you finish it?". And when a
-- book on someone's Want to read list lands on a shelf they can borrow
-- from, they get one notification about it.
--
--   PART 1  Reading lists and goals
--   PART 2  Titles that are only on reading lists
--   PART 3  What members can do
--   PART 4  Borrowing and the reading list
--   PART 5  A wanted book lands on a shelf
--   PART 6  What librarians see
--   PART 7  Moving over: Interested marks, Asad's statuses, books out now
--   PART 8  Who may call what


-- ---------------------------------------------------------------------
-- PART 1: reading lists and goals
-- ---------------------------------------------------------------------

-- One row per member per book on their reading list.
--   want     Want to read (what "Interested" used to be)
--   reading  Reading
--   read     Read; finished_on is the day they finished, if they know it
--   dnf      Didn't finish; finished_on is the day they stopped, if known
-- question_loan_id: the loan just returned, while the Reading page waits
-- for "Did you finish it?". shelf_notified_at: when the member was told
-- this book landed on a shelf (once per title).
create table public.reading_entries (
  member_id          uuid        not null references public.members (id) on delete cascade,
  book_id            bigint      not null references public.books (id) on delete cascade,
  status             text        not null check (status in ('want', 'reading', 'read', 'dnf')),
  started_on         date,
  finished_on        date,
  added_at           timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  question_loan_id   bigint      references public.loans (id) on delete set null,
  shelf_notified_at  timestamptz,
  primary key (member_id, book_id),
  check (finished_on is null or status in ('read', 'dnf'))
);

create index reading_entries_wanted on public.reading_entries (book_id) where status = 'want';

-- Private: your own list only. (Changes go through the functions in PART 3.)
alter table public.reading_entries enable row level security;
create policy "reading lists: your own" on public.reading_entries
  for select to authenticated
  using (member_id = (select auth.uid()));
grant select on public.reading_entries to authenticated;

-- A goal per member per year: "read 20 books in 2027".
create table public.reading_goals (
  member_id  uuid not null references public.members (id) on delete cascade,
  year       int  not null,
  books      int  not null check (books between 1 and 500),
  primary key (member_id, year)
);

alter table public.reading_goals enable row level security;
create policy "reading goals: your own" on public.reading_goals
  for select to authenticated
  using (member_id = (select auth.uid()));
grant select on public.reading_goals to authenticated;


-- ---------------------------------------------------------------------
-- PART 2: titles that are only on reading lists
-- ---------------------------------------------------------------------

-- A book added from the Reading page that isn't on any shelf. It never
-- shows in the catalogue, and only members with it on their own list can
-- see it at all. It doesn't record who added it. As soon as anyone puts
-- a copy on a shelf, it becomes an ordinary title (PART 5).
alter table public.books add column reading_only boolean not null default false;

-- Who can see a title (this replaces the version in 15): anyone who has
-- it on their reading list; otherwise, as before, unless it only exists
-- on other people's reading lists.
create or replace function public.book_visible(p_book_id bigint)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
           select 1 from public.reading_entries e
           where e.book_id = p_book_id and e.member_id = (select auth.uid())
         )
      or (
        not exists (select 1 from public.books b where b.id = p_book_id and b.reading_only)
        and (
          not exists (
            select 1 from public.copies c where c.book_id = p_book_id and c.removed_at is null
          )
          or exists (
            select 1 from public.copies c
            where c.book_id = p_book_id and c.removed_at is null
              and not public.hidden_from_me(c.owner_id, c.book_id)
          )
        )
      );
$$;


-- ---------------------------------------------------------------------
-- PART 3: what members can do
-- ---------------------------------------------------------------------

-- Saves one entry (not called by the app directly; the functions below
-- check who's asking first). A null status takes the book off the list.
-- Moving to Reading starts the clock; Read and Didn't finish keep the
-- start date and take the finish date given (null = don't know).
create or replace function public.save_reading_entry(
  p_member      uuid,
  p_book_id     bigint,
  p_status      text,
  p_finished_on date
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.reading_entries;
begin
  if p_status is null then
    delete from public.reading_entries where member_id = p_member and book_id = p_book_id;
    return;
  end if;
  if p_status not in ('want', 'reading', 'read', 'dnf') then
    raise exception 'That isn''t a reading status.';
  end if;
  if p_finished_on is not null and (p_finished_on > current_date + 1 or p_finished_on < date '1900-01-01') then
    raise exception 'That date doesn''t look right.';
  end if;

  select * into v_old from public.reading_entries
  where member_id = p_member and book_id = p_book_id;

  if not found then
    insert into public.reading_entries (member_id, book_id, status, started_on, finished_on)
    values (p_member, p_book_id, p_status,
            case when p_status = 'reading' then current_date end,
            case when p_status in ('read', 'dnf') then p_finished_on end);
  else
    update public.reading_entries
    set status = p_status,
        started_on = case
          when p_status = 'want' then null
          when p_status = 'reading' then
            case when v_old.status = 'reading' then v_old.started_on else current_date end
          else
            case when v_old.status in ('reading', 'read', 'dnf') then v_old.started_on end
        end,
        finished_on = case when p_status in ('read', 'dnf') then p_finished_on end,
        question_loan_id = null,
        updated_at = now()
    where member_id = p_member and book_id = p_book_id;
  end if;
end;
$$;

-- Put a book that's already in the library on your list, change its
-- status, or (null) take it off.
create or replace function public.set_reading(p_book_id bigint, p_status text, p_finished_on date default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Sign in first.';
  end if;
  if not exists (select 1 from public.books b where b.id = p_book_id) or not public.book_visible(p_book_id) then
    raise exception 'That book isn''t in the library.';
  end if;
  perform public.save_reading_entry(v_me, p_book_id, p_status, p_finished_on);
end;
$$;

-- Put any book on your list, found on Open Library or typed in by hand.
-- If the library already has the title (same Open Library work, or same
-- title and author), that one is used; otherwise it's added as a title
-- only reading lists can see (PART 2), with a genre from the list so it's
-- ready for the catalogue if it ever lands on a shelf.
create or replace function public.add_to_reading(
  p_title        text,
  p_author       text,
  p_genre        text,
  p_language     text,
  p_year         int     default null,
  p_cover_id     bigint  default null,
  p_ol_work_key  text    default null,
  p_prizes       text[]  default '{}',
  p_status       text    default 'want',
  p_finished_on  date    default null
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_me     uuid := (select auth.uid());
  v_title  text := btrim(coalesce(p_title, ''));
  v_author text := btrim(coalesce(p_author, ''));
  v_book   bigint;
begin
  if v_me is null then
    raise exception 'Sign in first.';
  end if;
  if char_length(v_title) not between 1 and 300 then
    raise exception 'The book needs a title.';
  end if;
  if char_length(v_author) > 200 then
    raise exception 'That author name is too long.';
  end if;

  select b.id into v_book
  from public.books b
  where (p_ol_work_key is not null and b.ol_work_key = p_ol_work_key)
     or (lower(btrim(b.title)) = lower(v_title) and lower(btrim(b.author)) = lower(v_author))
  order by b.id
  limit 1;

  if v_book is null then
    if not exists (select 1 from public.books b where b.genre = p_genre and not b.reading_only) then
      raise exception 'Pick a genre from the list.';
    end if;
    if coalesce(p_language, '') !~ '^[a-z]{2}$' then
      raise exception 'Pick the book''s language.';
    end if;
    if p_year is not null and p_year not between 0 and extract(year from now())::int + 1 then
      raise exception 'That year doesn''t look right.';
    end if;
    if cardinality(coalesce(p_prizes, '{}')) > 12
      or exists (select 1 from unnest(coalesce(p_prizes, '{}')) x where char_length(x) > 100) then
      raise exception 'That list of awards doesn''t look right.';
    end if;

    insert into public.books
      (title, author, genre, language, year_published, cover_id, ol_work_key, prizes, reading_only)
    values
      (v_title, v_author, p_genre, p_language, p_year, p_cover_id, p_ol_work_key, coalesce(p_prizes, '{}'), true)
    returning id into v_book;
  end if;

  perform public.save_reading_entry(v_me, v_book, coalesce(p_status, 'want'), p_finished_on);
  return v_book;
end;
$$;

-- The answer to "Did you finish it?" after returning a book:
--   'read'   Read, finished the day it went back
--   'dnf'    Didn't finish, stopped the day it went back
--   'still'  still reading (say, their own copy): the question goes away
create or replace function public.answer_finish_question(p_book_id bigint, p_answer text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me       uuid := (select auth.uid());
  v_returned date;
begin
  select l.returned_on into v_returned
  from public.reading_entries e
  join public.loans l on l.id = e.question_loan_id
  where e.member_id = v_me and e.book_id = p_book_id;
  if not found then
    raise exception 'There''s no question about that book.';
  end if;

  if p_answer in ('read', 'dnf') then
    update public.reading_entries
    set status = p_answer, finished_on = v_returned, question_loan_id = null, updated_at = now()
    where member_id = v_me and book_id = p_book_id;
  elsif p_answer = 'still' then
    update public.reading_entries
    set question_loan_id = null
    where member_id = v_me and book_id = p_book_id;
  else
    raise exception 'That isn''t an answer to the question.';
  end if;
end;
$$;

-- This year's goal (or next year's, in December). Null removes it.
create or replace function public.set_reading_goal(p_year int, p_books int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me   uuid := (select auth.uid());
  v_this int  := extract(year from current_date)::int;
begin
  if v_me is null then
    raise exception 'Sign in first.';
  end if;
  if p_year is null or p_year not between v_this and v_this + 1 then
    raise exception 'Set a goal for this year or next.';
  end if;
  if p_books is null then
    delete from public.reading_goals where member_id = v_me and year = p_year;
  elsif p_books not between 1 and 500 then
    raise exception 'A goal is between 1 and 500 books.';
  else
    insert into public.reading_goals (member_id, year, books)
    values (v_me, p_year, p_books)
    on conflict (member_id, year) do update set books = excluded.books;
  end if;
end;
$$;

-- Your reading list for the Reading page, with what the stats need:
-- whether you borrowed the book here, or it's (been) on your own shelf;
-- and, while "Did you finish it?" waits, the day you gave it back.
create or replace function public.my_reading()
returns table (
  book_id              bigint,
  status               text,
  started_on           date,
  finished_on          date,
  added_at             timestamptz,
  updated_at           timestamptz,
  question_loan_id     bigint,
  question_returned_on date,
  borrowed_here        boolean,
  own_shelf            boolean
)
language sql stable security definer set search_path = ''
as $$
  select
    e.book_id, e.status, e.started_on, e.finished_on, e.added_at, e.updated_at,
    e.question_loan_id, l.returned_on,
    exists (
      select 1 from public.loans l2
      join public.copies c2 on c2.id = l2.copy_id
      where l2.member_id = e.member_id and c2.book_id = e.book_id
    ),
    exists (
      select 1 from public.copies c3
      where c3.book_id = e.book_id and c3.owner_id = e.member_id
    )
  from public.reading_entries e
  left join public.loans l on l.id = e.question_loan_id
  where e.member_id = (select auth.uid())
  order by e.updated_at desc;
$$;


-- ---------------------------------------------------------------------
-- PART 4: borrowing and the reading list
-- ---------------------------------------------------------------------

-- Picking up a book puts it in Reading (unless it's there already).
-- Giving it back, while it's still in Reading, makes the Reading page ask
-- "Did you finish it?".
create or replace function public.reading_on_loan()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_book bigint;
begin
  if new.member_id is null then
    return null;
  end if;
  select c.book_id into v_book from public.copies c where c.id = new.copy_id;

  if tg_op = 'INSERT' then
    if new.returned_on is null then
      insert into public.reading_entries as e (member_id, book_id, status, started_on)
      values (new.member_id, v_book, 'reading', new.lent_on)
      on conflict (member_id, book_id) do update
        set status = 'reading', started_on = excluded.started_on, finished_on = null,
            question_loan_id = null, updated_at = now()
        where e.status <> 'reading';
    end if;
  elsif old.returned_on is null and new.returned_on is not null then
    update public.reading_entries
    set question_loan_id = new.id
    where member_id = new.member_id and book_id = v_book and status = 'reading';
  end if;
  return null;
end;
$$;

create trigger loan_reading
  after insert or update of returned_on on public.loans
  for each row execute function public.reading_on_loan();


-- ---------------------------------------------------------------------
-- PART 5: a wanted book lands on a shelf
-- ---------------------------------------------------------------------

-- A new copy on a shelf: the title becomes an ordinary one (if it was only
-- on reading lists), and everyone with it on their Want to read list who
-- can borrow from that shelf gets one notification, once per title. "Can
-- borrow" means: not the librarian themselves, not blocked by them, and
-- for a Restricted title, holding their library pass.
create or replace function public.reading_on_new_copy()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_title  text;
  v_owner  text;
  v_member uuid;
begin
  if new.removed_at is not null or new.owner_id is null then
    return null;
  end if;

  update public.books set reading_only = false where id = new.book_id and reading_only;

  select b.title into v_title from public.books b where b.id = new.book_id;
  select m.name into v_owner from public.members m where m.id = new.owner_id;

  for v_member in
    select e.member_id
    from public.reading_entries e
    where e.book_id = new.book_id and e.status = 'want' and e.shelf_notified_at is null
      and e.member_id <> new.owner_id
      and not exists (
        select 1 from public.borrower_approvals ba
        where ba.owner_id = new.owner_id and ba.borrower_id = e.member_id and ba.status = 'stopped'
      )
      and (not public.is_restricted(new.owner_id, new.book_id) or public.holds_pass(new.owner_id, e.member_id))
  loop
    perform public.notify(v_member, 'On a shelf: ' || v_title,
      v_title || ' is now on ' || coalesce(v_owner, 'a member') || '''s shelf. It''s on your Want to read list.',
      '#reading', 'shelf-' || new.book_id);
    update public.reading_entries set shelf_notified_at = now()
    where member_id = v_member and book_id = new.book_id;
  end loop;
  return null;
end;
$$;

create trigger copy_reading
  after insert on public.copies
  for each row execute function public.reading_on_new_copy();


-- ---------------------------------------------------------------------
-- PART 6: what librarians see
-- ---------------------------------------------------------------------

-- For a title on your shelf: how many of your library pass holders have
-- it on their Want to read list. A number only, never names. (Null if
-- the title isn't on your shelf.)
create or replace function public.wanted_by_my_pass_holders(p_book_id bigint)
returns int
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.copies c
      where c.book_id = p_book_id and c.owner_id = (select auth.uid()) and c.removed_at is null
    )
    then (
      select count(*)::int from public.reading_entries e
      where e.book_id = p_book_id and e.status = 'want'
        and e.member_id <> (select auth.uid())
        and public.holds_pass((select auth.uid()), e.member_id)
    )
  end;
$$;


-- ---------------------------------------------------------------------
-- PART 7: moving over
-- ---------------------------------------------------------------------

-- Runs once below. (Safe to run again: it never overwrites a status a
-- member has already set, except to move Want to read on to Reading.)
--   * Everyone's Interested marks become Want to read.
--   * Asad's tracker: Reading and Read carry over (Read without a date);
--     every other book on his shelf, Unread and Next up included, goes on
--     his Want to read list. (Unread or Next up titles no longer on his
--     shelf are left out.)
--   * Books out on loan right now: Reading, for the borrower.
create or replace function public.move_to_reading_lists()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin uuid;
begin
  insert into public.reading_entries (member_id, book_id, status, added_at, updated_at)
  select i.member_id, i.book_id, 'want', i.created_at, i.created_at
  from public.interests i
  on conflict (member_id, book_id) do nothing;

  select m.id into v_admin from public.members m where m.is_admin order by m.created_at limit 1;
  if v_admin is not null then
    insert into public.reading_entries as e (member_id, book_id, status)
    select v_admin, rs.book_id, rs.status
    from public.reading_status rs
    where rs.status in ('reading', 'read')
    on conflict (member_id, book_id) do update
      set status = excluded.status, updated_at = now()
      where e.status = 'want';

    insert into public.reading_entries (member_id, book_id, status)
    select distinct v_admin, c.book_id, 'want'
    from public.copies c
    where c.owner_id = v_admin and c.removed_at is null
    on conflict (member_id, book_id) do nothing;
  end if;

  insert into public.reading_entries as e (member_id, book_id, status, started_on)
  select l.member_id, c.book_id, 'reading', min(l.lent_on)
  from public.loans l
  join public.copies c on c.id = l.copy_id
  where l.returned_on is null and l.member_id is not null
  group by l.member_id, c.book_id
  on conflict (member_id, book_id) do update
    set status = 'reading', started_on = excluded.started_on, finished_on = null, updated_at = now()
    where e.status = 'want';
end;
$$;

select public.move_to_reading_lists();

-- The old Interested list (interests) and Asad's old tracker
-- (reading_status) are no longer used by the app; they stay until a later
-- clean-up, so the live app keeps working until the pull request is
-- merged. Interested marks are private from now on: only your own.
drop policy "interests: yours, or owners of a copy" on public.interests;
create policy "interests: your own" on public.interests
  for select to authenticated
  using (member_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- PART 8: who may call what
-- ---------------------------------------------------------------------

revoke execute on function public.save_reading_entry(uuid, bigint, text, date) from public, anon, authenticated;
revoke execute on function public.move_to_reading_lists() from public, anon, authenticated;

revoke execute on function public.set_reading(bigint, text, date) from public, anon;
revoke execute on function public.add_to_reading(text, text, text, text, int, bigint, text, text[], text, date) from public, anon;
revoke execute on function public.answer_finish_question(bigint, text) from public, anon;
revoke execute on function public.set_reading_goal(int, int) from public, anon;
revoke execute on function public.my_reading() from public, anon;
revoke execute on function public.wanted_by_my_pass_holders(bigint) from public, anon;

grant execute on function public.set_reading(bigint, text, date) to authenticated;
grant execute on function public.add_to_reading(text, text, text, text, int, bigint, text, text[], text, date) to authenticated;
grant execute on function public.answer_finish_question(bigint, text) to authenticated;
grant execute on function public.set_reading_goal(int, int) to authenticated;
grant execute on function public.my_reading() to authenticated;
grant execute on function public.wanted_by_my_pass_holders(bigint) to authenticated;


-- Quick check: reading_lists_ready should say true; the two numbers show
-- how many entries were moved over.
select
  to_regclass('public.reading_entries') is not null as reading_lists_ready,
  (select count(*) from public.reading_entries where status = 'want') as want_to_read,
  (select count(*) from public.reading_entries where status <> 'want') as reading_or_read;
