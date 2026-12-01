-- =====================================================================
-- The Common Shelf: library pass holders on the lending desk, and blocking
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Needs 01-17 to have run first (18 and 19 aren't needed for this one).
-- =====================================================================
--
-- The lending desk's Borrowers tab becomes "Library pass holders": only
-- the people holding the librarian's pass, plus a search to give someone a
-- pass by name. "Stop lending" is now called "Block", and blocked people
-- are listed on the librarian's Account page, where they can be unblocked.
-- (In the database a blocked person is still the status 'stopped'.)
--
-- Who the search finds, and who can be given a pass (Asad's choice):
--   * anyone who has borrowed from the librarian, reserved from them or
--     asked them for a pass (as before),
--   * anyone who joined with the librarian's own invitation link, and
--   * anyone with a shelf: their names are already on the Libraries page.
-- Not everyone who borrows on the app: a search across all borrowers would
-- show librarians who uses the app and that they borrow, which the privacy
-- notice doesn't allow. Pass holders and blocked people don't show up in
-- the search; blocked people are unblocked from the Account page first.
--
--   PART 1  Who can be given your pass
--   PART 2  give_pass(): the wider rule, and not for someone you've blocked
--   PART 3  pass_candidates(): the search
--   PART 4  The Account page's blocked list: since when, and unblocking
--   PART 5  Lending in person: the message for a blocked person
--   PART 6  Who may call what
--
-- The current app keeps working after this file runs: nothing it calls
-- changes shape, only messages and who can be given a pass.


-- ---------------------------------------------------------------------
-- PART 1: who can be given your pass
-- ---------------------------------------------------------------------

-- Connected to the signed-in librarian's shelf (knows_my_shelf, from 15),
-- joined with one of their invitation links, or has a shelf of their own.
create or replace function public.may_get_my_pass(p_member_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.knows_my_shelf(p_member_id)
      or exists (select 1 from public.invites i
                 where i.invited_by = (select auth.uid()) and i.used_by = p_member_id)
      or exists (select 1 from public.copies c
                 where c.owner_id = p_member_id and c.removed_at is null);
$$;


-- ---------------------------------------------------------------------
-- PART 2: give_pass()
-- ---------------------------------------------------------------------

-- Give someone a pass: from the search under "Library pass holders", or the
-- question after a return. Also answers a pass request they've made.
-- (Replaces the version in 15, which only allowed people who knew the shelf
-- and quietly unblocked a blocked person.)
create or replace function public.give_pass(p_borrower_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if p_borrower_id is null or p_borrower_id = v_me then
    raise exception 'That''s your own shelf.';
  end if;
  if exists (select 1 from public.borrower_approvals ba
             where ba.owner_id = v_me and ba.borrower_id = p_borrower_id and ba.status = 'stopped') then
    raise exception 'You''ve blocked this person. Unblock them from your account first.';
  end if;
  if not public.may_get_my_pass(p_borrower_id) then
    raise exception 'A library pass is for someone who has borrowed from you or asked to, joined with your invitation, or has a shelf.';
  end if;
  insert into public.borrower_approvals (owner_id, borrower_id, status, decided_at)
  values (v_me, p_borrower_id, 'approved', now())
  on conflict (owner_id, borrower_id) do update
    set status = 'approved', decided_at = now();
end;
$$;


-- ---------------------------------------------------------------------
-- PART 3: the search
-- ---------------------------------------------------------------------

-- People the signed-in librarian can give a pass to, by name. Every word
-- typed has to appear in the name, in any order, ignoring capitals:
-- "kai ber" finds Kai Berger. Leaves out the librarian, people already
-- holding their pass and people they've blocked.
--   status         their row with you: null (none), 'pending' (asked for
--                  a pass), 'declined' ("Not now"), 'taken_back'
--   loans_from_me  how many books they've borrowed from you
--   invited_by_me  they joined with your invitation link
--   has_shelf      they have books on a shelf of their own
create or replace function public.pass_candidates(p_query text)
returns table (
  member_id     uuid,
  name          text,
  status        text,
  loans_from_me int,
  invited_by_me boolean,
  has_shelf     boolean
)
language sql stable security definer set search_path = ''
as $$
  with words as (
    select lower(w) as w
    from regexp_split_to_table(btrim(coalesce(p_query, '')), '\s+') as w
    where w <> ''
  )
  select
    m.id,
    m.name,
    ba.status,
    (select count(*) from public.loans l
     where l.member_id = m.id and l.owner_id = (select auth.uid()))::int,
    exists (select 1 from public.invites i
            where i.invited_by = (select auth.uid()) and i.used_by = m.id),
    exists (select 1 from public.copies c
            where c.owner_id = m.id and c.removed_at is null)
  from public.members m
  left join public.borrower_approvals ba
    on ba.owner_id = (select auth.uid()) and ba.borrower_id = m.id
  where (select auth.uid()) is not null
    and exists (select 1 from words)
    and m.id <> (select auth.uid())
    and m.name is not null
    and not exists (select 1 from words where strpos(lower(m.name), words.w) = 0)
    and ba.status is distinct from 'approved'
    and ba.status is distinct from 'stopped'
    and public.may_get_my_pass(m.id)
  order by m.name;
$$;


-- ---------------------------------------------------------------------
-- PART 4: the blocked list on the Account page
-- ---------------------------------------------------------------------

-- The signed-in librarian's borrowers (replaces the version in 15). The
-- same, except that "since" is also filled in for someone blocked, so the
-- Account page can say "Blocked on 30 Nov 2026".
--   status 'pass'       holds a pass
--          'taken_back' had a pass, taken back
--          'borrower'   has borrowed before, no pass
--          'stopped'    blocked
--   since  when the pass was given or taken back, or they were blocked
create or replace function public.my_borrowers()
returns table (
  borrower_id   uuid,
  name          text,
  status        text,
  since         timestamptz,
  has_my_book   boolean,
  loans_from_me int
)
language sql stable security definer set search_path = ''
as $$
  with people as (
    select ba.borrower_id as id from public.borrower_approvals ba
    where ba.owner_id = (select auth.uid()) and ba.status in ('approved', 'stopped', 'taken_back')
    union
    select l.member_id from public.loans l
    where l.owner_id = (select auth.uid()) and l.member_id is not null
  )
  select
    m.id,
    m.name,
    case ba.status when 'approved' then 'pass' when 'stopped' then 'stopped'
                   when 'taken_back' then 'taken_back' else 'borrower' end,
    case when ba.status in ('approved', 'taken_back', 'stopped') then ba.decided_at end,
    exists (
      select 1 from public.loans l
      where l.member_id = m.id and l.owner_id = (select auth.uid()) and l.returned_on is null
    ),
    (select count(*) from public.loans l where l.member_id = m.id and l.owner_id = (select auth.uid()))::int
  from people p
  join public.members m on m.id = p.id
  left join public.borrower_approvals ba on ba.owner_id = (select auth.uid()) and ba.borrower_id = m.id
  order by m.name;
$$;

-- Unblock (replaces the version in 15; only the message is new). They go
-- back to asking each time; give them a pass separately if you like.
create or replace function public.lend_again(p_borrower_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.borrower_approvals
  where owner_id = (select auth.uid()) and borrower_id = p_borrower_id and status = 'stopped';
  if not found then
    raise exception 'This person isn''t blocked.';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- PART 5: lending in person
-- ---------------------------------------------------------------------

-- The same as in 15, except the message for a blocked person, which
-- pointed to the Borrowers tab.
create or replace function public.lend_copy(
  p_copy_id        bigint,
  p_member_id      uuid,
  p_lent_on        date   default current_date,
  p_reservation_id bigint default null
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_me             uuid := (select auth.uid());
  v_book_id        bigint;
  v_owner_id       uuid;
  v_reservation_id bigint := p_reservation_id;
  v_loan_id        bigint;
begin
  select c.book_id, c.owner_id into v_book_id, v_owner_id
  from public.copies c where c.id = p_copy_id and c.removed_at is null;
  if v_book_id is null then
    raise exception 'That copy doesn''t exist.';
  end if;
  if v_owner_id is distinct from v_me then
    raise exception 'Only the copy''s owner can lend it.';
  end if;
  if p_member_id = v_me then
    raise exception 'That''s your own book.';
  end if;
  if public.borrower_status(v_me, p_member_id) = 'stopped' then
    raise exception 'You''ve blocked this member. Unblock them from your account first.';
  end if;

  if exists (select 1 from public.loans l where l.copy_id = p_copy_id and l.returned_on is null) then
    raise exception 'That copy is already lent out.';
  end if;
  if exists (
    select 1 from public.loans l
    where l.member_id = p_member_id and l.owner_id = v_me and l.returned_on is null
  ) then
    raise exception 'This member already has a book from your shelf. It needs to come back before they can borrow another.';
  end if;

  -- No reservation given? Use the member's open reservation for this book here, if any.
  if v_reservation_id is null then
    select r.id into v_reservation_id
    from public.reservations r
    where r.member_id = p_member_id and r.book_id = v_book_id
      and r.owner_id = v_me and r.status = 'active';
  elsif not exists (
    select 1 from public.reservations r
    where r.id = v_reservation_id and r.member_id = p_member_id and r.book_id = v_book_id
      and r.owner_id = v_me and r.status = 'active'
  ) then
    raise exception 'That reservation isn''t open for this member and book.';
  end if;

  insert into public.loans (copy_id, member_id, reservation_id, lent_on)
  values (p_copy_id, p_member_id, v_reservation_id, p_lent_on)
  returning id into v_loan_id;

  if v_reservation_id is not null then
    update public.reservations set status = 'fulfilled' where id = v_reservation_id;
  end if;
  return v_loan_id;
end;
$$;


-- ---------------------------------------------------------------------
-- PART 6: who may call what
-- ---------------------------------------------------------------------

-- New functions are callable by everyone by default, so take that away
-- first. (The replaced ones keep the rights they had.)
revoke execute on function public.may_get_my_pass(uuid) from public, anon;
revoke execute on function public.pass_candidates(text) from public, anon;
grant execute on function public.pass_candidates(text) to authenticated;
-- (may_get_my_pass is only used inside the functions above, so nobody
-- calls it directly.)


-- Quick check: should say true, and how many people are blocked.
select
  exists (select 1 from pg_proc where proname = 'pass_candidates') as search_ready,
  (select count(*) from public.borrower_approvals where status = 'stopped') as blocked;
