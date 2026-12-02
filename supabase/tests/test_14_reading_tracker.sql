-- The reading tracker (22): moving Interested marks and Asad's statuses
-- over, private lists, statuses and dates, books no shelf has yet, the
-- notification when a wanted book lands on a shelf, the number librarians
-- see, borrowing and "Did you finish it?", goals, and leaving.
-- Four new people, so the earlier tests' history doesn't matter here:
--   Elif   a new librarian (invited by Asad)
--   Ruben  joined with Elif's invitation; gets her library pass
--   Zoe    invited by Asad; no pass from Elif
--   Nils   invited by Asad; deletes his account at the end
\ir people.sql
\set ELIF  '00000000-0000-0000-0000-0000000000f5'
\set RUBEN '00000000-0000-0000-0000-0000000000f6'
\set ZOE   '00000000-0000-0000-0000-0000000000f7'
\set NILS  '00000000-0000-0000-0000-0000000000f8'

call tests.join(:'ASAD', :'ELIF', 'Elif Demir', 'Berlin');
call tests.join(:'ELIF', :'RUBEN', 'Ruben Vogel', 'Berlin');
call tests.join(:'ASAD', :'ZOE', 'Zoe Lang', 'Hamburg');
call tests.join(:'ASAD', :'NILS', 'Nils Ek', 'Berlin');

-- Moving over (it ran once, when 22 was applied)
select tests.ok((select status from public.reading_entries where member_id = :'SAM' and book_id = 1) = 'reading',
  'Sam had book 1 out when 22 ran: it''s in his Reading');
select tests.ok((select count(*) from public.reading_entries where member_id = :'ASAD' and status = 'want') > 150,
  'every book on Asad''s shelf went on his Want to read list');

insert into public.reading_status (book_id, status) values (2, 'read'), (3, 'reading')
  on conflict (book_id) do update set status = excluded.status;
select min(b.id) as not_asads from public.books b
where not exists (select 1 from public.copies c where c.book_id = b.id and c.owner_id = :'ASAD' and c.removed_at is null) \gset
insert into public.reading_status (book_id, status) values (:not_asads, 'unread')
  on conflict (book_id) do update set status = excluded.status;
insert into public.interests (member_id, book_id) values (:'ZOE', 7);
select public.move_to_reading_lists() \g /dev/null
select tests.ok((select status || '/' || coalesce(finished_on::text, 'no date') from public.reading_entries
                 where member_id = :'ASAD' and book_id = 2) = 'read/no date',
  'Asad''s Read carries over, without a date');
select tests.ok((select status from public.reading_entries where member_id = :'ASAD' and book_id = 3) = 'reading',
  '... and his Reading');
select tests.ok(not exists (select 1 from public.reading_entries where member_id = :'ASAD' and book_id = :not_asads),
  'an Unread title no longer on his shelf is left out');
select tests.ok((select status from public.reading_entries where member_id = :'ZOE' and book_id = 7) = 'want',
  'an Interested mark becomes Want to read');

set role authenticated;
call tests.sign_in(:'ZOE');
select tests.fails('select public.move_to_reading_lists()', 'permission denied', 'members can''t run the move-over');

-- Your list is yours alone
select public.set_reading(3, 'want') \g /dev/null
select tests.ok((select count(*) from public.reading_entries) = 2, 'Zoe sees her own list');
call tests.sign_in(:'ASAD');
select tests.ok(not exists (select 1 from public.reading_entries where member_id = :'ZOE'),
  'not even the admin sees it in the app');
call tests.sign_in(:'JONAS');
select tests.ok(not exists (select 1 from public.reading_entries where member_id = :'ZOE'),
  'nor a librarian with the book on their shelf');
call tests.sign_in(:'ZOE');
select tests.fails(format('insert into public.reading_entries (member_id, book_id, status) values (%L, 4, %L)', :'ZOE', 'want'),
  'permission denied', 'the list only changes through the app''s functions');

-- Statuses and dates
select public.set_reading(3, 'reading') \g /dev/null
select tests.ok((select status = 'reading' and started_on = current_date from public.reading_entries where book_id = 3),
  'Reading starts today');
select public.set_reading(3, 'read', current_date - 2) \g /dev/null
select tests.ok((select status = 'read' and finished_on = current_date - 2 and started_on = current_date
                 from public.reading_entries where book_id = 3),
  'Read, on the day she picked, and the start date stays');
select public.set_reading(3, 'read', null) \g /dev/null
select tests.ok((select finished_on is null from public.reading_entries where book_id = 3),
  'Read without a date, when she doesn''t remember');
select public.set_reading(3, 'dnf', current_date) \g /dev/null
select tests.ok((select status from public.reading_entries where book_id = 3) = 'dnf', 'Didn''t finish');
select tests.fails('select public.set_reading(3, ''skimmed'')', 'isn''t a reading status', 'only the four statuses');
select tests.fails('select public.set_reading(3, ''read'', current_date + 10)', 'doesn''t look right',
  'not finished in the future');
select public.set_reading(3, null) \g /dev/null
select tests.ok(not exists (select 1 from public.reading_entries where book_id = 3), 'taken off the list');

-- Any book, even one no shelf has
call tests.sign_in(:'RUBEN');
select public.add_to_reading('The Dispossessed', 'Ursula K. Le Guin', 'Science Fiction', 'en', 1974,
                             null, '/works/OLTEST1W') as disp \gset
select tests.ok(exists (select 1 from public.books where id = :disp), 'Ruben sees the book he added');
select tests.ok(not exists (select 1 from public.library_availability() where book_id = :disp),
  'it isn''t on any shelf, so it isn''t in the catalogue');
call tests.sign_in(:'ZOE');
select tests.ok(not exists (select 1 from public.books where id = :disp),
  'nobody else sees a title that only exists on reading lists');
select tests.fails(format('select public.set_reading(%s, ''want'')', :disp), 'isn''t in the library',
  '... or can add it by its number');
select tests.ok(public.add_to_reading('the dispossessed', 'ursula k. le guin', 'Fantasy', 'en') = :disp,
  'Zoe adds the same book: found by title and author, not added twice');
select tests.ok(exists (select 1 from public.books where id = :disp), '... and now she sees it');
select tests.fails($$select public.add_to_reading('A Book', 'Someone', 'Not a genre', 'en')$$, 'Pick a genre',
  'a new title needs a genre from the list');
select tests.fails($$select public.add_to_reading('', 'Someone', 'Fantasy', 'en')$$, 'needs a title', 'and a title');
call tests.sign_in(null);
select tests.fails($$select public.add_to_reading('A Book', 'Someone', 'Fantasy', 'en')$$, 'Sign in', 'signed out: nothing');
reset role;
select tests.ok((select reading_only and added_by is null from public.books where id = :disp),
  'the title is marked as only on reading lists, and doesn''t record who added it');

-- It lands on a shelf
insert into public.push_subscriptions (member_id, endpoint, p256dh, auth) values
  (:'RUBEN', 'https://push.example/ruben', 'key', 'auth'),
  (:'ZOE', 'https://push.example/zoe', 'key', 'auth');
set role authenticated;
call tests.sign_in(:'ELIF');
select tests.ok(public.add_book('The Dispossessed', 'Ursula K. Le Guin', 'Science Fiction', 'en') = :disp,
  'Elif puts her copy on her shelf: it''s the same title');
reset role;
select tests.ok(not (select reading_only from public.books where id = :disp), 'it''s an ordinary title now');
select tests.ok((select string_agg(title || ' | ' || body || ' | ' || url, '; ') from public.notifications
                 where member_id = :'RUBEN' and tag = 'shelf-' || :disp)
                = 'On a shelf: The Dispossessed | The Dispossessed is now on Elif Demir''s shelf. It''s on your Want to read list. | #reading',
  'Ruben, who wants to read it, is told');
select tests.ok((select count(*) from public.notifications where member_id = :'ZOE' and tag = 'shelf-' || :disp) = 1,
  '... and so is Zoe');
set role authenticated;
call tests.sign_in(:'ELIF');
select public.add_copy(:disp) \g /dev/null
reset role;
select tests.ok((select count(*) from public.notifications where tag = 'shelf-' || :disp) = 2,
  'a second copy doesn''t tell them again: once per title');

-- A Restricted title only reaches pass holders
set role authenticated;
call tests.sign_in(:'ELIF');
select public.give_pass(:'RUBEN') \g /dev/null
call tests.sign_in(:'RUBEN');
select public.add_to_reading('Piranesi', 'Susanna Clarke', 'Fantasy', 'en') as piranesi \gset
call tests.sign_in(:'ZOE');
select public.add_to_reading('Piranesi', 'Susanna Clarke', 'Fantasy', 'en') \g /dev/null
call tests.sign_in(:'ELIF');
select public.add_book('Piranesi', 'Susanna Clarke', 'Fantasy', 'en', null, null, null, null, '{}', null, true) \g /dev/null
reset role;
select tests.ok(exists (select 1 from public.notifications where member_id = :'RUBEN' and tag = 'shelf-' || :piranesi),
  'Elif puts Piranesi in her Restricted Section: Ruben, her pass holder, is told');
select tests.ok(not exists (select 1 from public.notifications where member_id = :'ZOE' and tag = 'shelf-' || :piranesi)
                and (select shelf_notified_at is null from public.reading_entries where member_id = :'ZOE' and book_id = :piranesi),
  'Zoe, without her pass, isn''t (it''s hidden from her)');

-- Librarians see a number, never names
set role authenticated;
call tests.sign_in(:'ELIF');
select tests.ok(public.wanted_by_my_pass_holders(:disp) = 1,
  'Elif sees that 1 of her pass holders wants to read it (Ruben; Zoe has no pass)');
select tests.ok(not exists (select 1 from public.reading_entries where member_id <> :'ELIF'),
  '... but not who');
call tests.sign_in(:'ZOE');
select tests.ok(public.wanted_by_my_pass_holders(:disp) is null, 'only for titles on your own shelf');

-- Borrowing: picking up moves it to Reading; returning asks "Did you finish it?"
call tests.sign_in(:'ELIF');
select id as dcopy from public.copies where book_id = :disp and owner_id = :'ELIF' order by id limit 1 \gset
select public.lend_copy(:dcopy, :'RUBEN') \g /dev/null
call tests.sign_in(:'RUBEN');
select tests.ok((select status = 'reading' and started_on = current_date from public.reading_entries where book_id = :disp),
  'Ruben picks it up: it moves to Reading');
call tests.sign_in(:'ELIF');
update public.loans set returned_on = current_date where copy_id = :dcopy and returned_on is null;
call tests.sign_in(:'RUBEN');
select tests.ok((select question_loan_id is not null and question_returned_on = current_date and borrowed_here and not own_shelf
                 from public.my_reading() where book_id = :disp),
  'he gives it back: the Reading page asks whether he finished it, and knows he borrowed it here');
select public.answer_finish_question(:disp, 'still') \g /dev/null
select tests.ok((select status = 'reading' and question_loan_id is null from public.reading_entries where book_id = :disp),
  '"Still reading": the question goes, the book stays in Reading');
select tests.fails(format('select public.answer_finish_question(%s, ''read'')', :disp), 'no question',
  'no question, no answer');

call tests.sign_in(:'ELIF');
select public.lend_copy(:dcopy, :'RUBEN') \g /dev/null
update public.loans set returned_on = current_date where copy_id = :dcopy and returned_on is null;
call tests.sign_in(:'RUBEN');
select tests.fails(format('select public.answer_finish_question(%s, ''maybe'')', :disp), 'isn''t an answer',
  'only the three answers');
select public.answer_finish_question(:disp, 'read') \g /dev/null
select tests.ok((select status = 'read' and finished_on = current_date from public.reading_entries where book_id = :disp),
  '"Yes": Read, finished the day it went back');

call tests.sign_in(:'ELIF');
select public.lend_copy(:dcopy, :'RUBEN') \g /dev/null
call tests.sign_in(:'RUBEN');
select tests.ok((select status from public.reading_entries where book_id = :disp) = 'reading',
  'borrowing it again to re-read puts it back in Reading');
call tests.sign_in(:'ELIF');
update public.loans set returned_on = current_date where copy_id = :dcopy and returned_on is null;
call tests.sign_in(:'RUBEN');
select public.answer_finish_question(:disp, 'dnf') \g /dev/null
select tests.ok((select status from public.reading_entries where book_id = :disp) = 'dnf', '"No": Didn''t finish');

-- Goals
select public.set_reading_goal(extract(year from current_date)::int, 20) \g /dev/null
select public.set_reading_goal(extract(year from current_date)::int + 1, 12) \g /dev/null
select tests.ok((select count(*) from public.reading_goals) = 2, 'a goal for this year and one for next');
select tests.fails('select public.set_reading_goal(extract(year from current_date)::int - 1, 5)', 'this year or next',
  'no goals for past years');
select tests.fails('select public.set_reading_goal(extract(year from current_date)::int, 0)', 'between 1 and 500',
  'a goal is at least one book');
select public.set_reading_goal(extract(year from current_date)::int + 1, null) \g /dev/null
select tests.ok((select count(*) from public.reading_goals) = 1, 'and can be removed');
call tests.sign_in(:'ZOE');
select tests.ok(not exists (select 1 from public.reading_goals where member_id = :'RUBEN'), 'goals are private too');

-- Asad's own books count as "your shelf" in the stats
call tests.sign_in(:'ASAD');
select tests.ok((select own_shelf and not borrowed_here from public.my_reading() where book_id = 5),
  'a book from Asad''s own shelf counts as his own');

-- Leaving takes the list and goals with it
call tests.sign_in(:'NILS');
select public.set_reading(:disp, 'want') \g /dev/null
select public.set_reading_goal(extract(year from current_date)::int, 6) \g /dev/null
select public.delete_my_account() \g /dev/null
reset role;
select tests.ok(not exists (select 1 from public.reading_entries where member_id = :'NILS')
                and not exists (select 1 from public.reading_goals where member_id = :'NILS'),
  'deleting an account deletes its reading list and goals');
