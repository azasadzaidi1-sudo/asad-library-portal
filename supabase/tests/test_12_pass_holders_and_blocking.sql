-- Library pass holders and blocking (20): who the "Give a library pass"
-- search finds, who can be given a pass, and the blocked list.
-- Four new people, so the earlier tests' history doesn't matter here:
--   Pia   a new librarian (invited by Asad, one book on her shelf)
--   Kai   joined with Pia's invitation; no shelf, hasn't borrowed
--   Vera  invited by Asad; has a shelf; never had anything to do with Pia
--   Uma   invited by Asad; no shelf; a stranger to Pia until she asks
\ir people.sql
\set PIA  '00000000-0000-0000-0000-0000000000e3'
\set KAI  '00000000-0000-0000-0000-0000000000e4'
\set VERA '00000000-0000-0000-0000-0000000000e8'
\set UMA  '00000000-0000-0000-0000-0000000000aa'

call tests.join(:'ASAD', :'PIA', 'Pia Novak', 'Berlin');
call tests.join(:'PIA', :'KAI', 'Kai Berger', 'Berlin');
call tests.join(:'ASAD', :'VERA', 'Vera Holm', 'Leipzig');
call tests.join(:'ASAD', :'UMA', 'Uma Rahman', 'Berlin');
set role authenticated;

call tests.sign_in(:'PIA');
select public.add_book(title, author, genre, language) from public.books where id = 12 \g /dev/null
select id as p12 from public.copies where book_id = 12 and owner_id = :'PIA' \gset
call tests.sign_in(:'VERA');
select public.add_book(title, author, genre, language) from public.books where id = 14 \g /dev/null

-- Who the search finds
call tests.sign_in(:'PIA');
select tests.ok((select invited_by_me and not has_shelf from public.pass_candidates('kai')),
  'Pia finds Kai, who joined with her invitation');
select tests.ok((select has_shelf and not invited_by_me from public.pass_candidates('vera')),
  'she finds Vera, who has a shelf');
select tests.ok(not exists (select 1 from public.pass_candidates('uma')),
  'but not Uma, a stranger to her shelf');
select tests.ok((select name from public.pass_candidates('BERGER kai')) = 'Kai Berger',
  'every word counts, in any order, ignoring capitals');
select tests.ok(not exists (select 1 from public.pass_candidates('kai x')),
  'a word that isn''t in the name finds no one');
select tests.ok(not exists (select 1 from public.pass_candidates('   ')),
  'an empty search finds no one');
select tests.ok(not exists (select 1 from public.pass_candidates('pia')),
  'Pia doesn''t find herself');
call tests.sign_in(null);
select tests.ok(not exists (select 1 from public.pass_candidates('kai')),
  'signed out, the search finds no one');

-- Who can be given a pass
call tests.sign_in(:'PIA');
select tests.fails(format('select public.give_pass(%L)', :'UMA'), 'is for someone who has borrowed from you',
  'Pia can''t give a pass to a stranger');
select public.give_pass(:'KAI') \g /dev/null
select tests.ok((select status from public.my_borrowers() where borrower_id = :'KAI') = 'pass',
  'she can give one to Kai, who hasn''t borrowed yet');
select tests.ok(not exists (select 1 from public.pass_candidates('kai')),
  'pass holders don''t show up in the search');
call tests.sign_in(:'KAI');
select tests.ok((select my_status from public.libraries() where owner_id = :'PIA') = 'approved',
  'Kai sees that he holds Pia''s pass');
call tests.sign_in(:'PIA');
select public.give_pass(:'VERA') \g /dev/null
select tests.ok((select status from public.my_borrowers() where borrower_id = :'VERA') = 'pass',
  'and to Vera, a fellow librarian she never lent to');

-- A pass taken back can be given again from the search
select public.take_back_pass(:'KAI') \g /dev/null
select tests.ok((select status from public.pass_candidates('kai')) = 'taken_back',
  'after taking Kai''s pass back, the search finds him again, marked as taken back');
select public.give_pass(:'KAI') \g /dev/null
select tests.ok((select status from public.my_borrowers() where borrower_id = :'KAI') = 'pass',
  'and Pia can give it again');

-- Once Uma asks to borrow, she's connected to the shelf
call tests.sign_in(:'UMA');
select public.request_book(12, :'PIA', 'We met at the book club') \g /dev/null
call tests.sign_in(:'PIA');
select tests.ok((select loans_from_me = 0 and status is null from public.pass_candidates('uma')),
  'once Uma asks to borrow, Pia can find her');

-- Blocking
select public.stop_lending(:'UMA') \g /dev/null
select tests.ok((select status = 'stopped' and since is not null from public.my_borrowers()
                 where borrower_id = :'UMA'),
  'blocking Uma lists her as blocked, with the date, for the Account page');
select tests.ok(not exists (select 1 from public.reservations
                            where member_id = :'UMA' and owner_id = :'PIA' and status in ('pending_approval', 'active')),
  'and cancels her request');
select tests.ok(not exists (select 1 from public.pass_candidates('uma')),
  'blocked people don''t show up in the search');
select tests.fails(format('select public.give_pass(%L)', :'UMA'), 'Unblock them from your account first',
  'a pass can''t be given to a blocked person');
select tests.fails(format('select public.lend_copy(%s, %L)', :p12, :'UMA'), 'Unblock them from your account first',
  'nor a book lent to them');
call tests.sign_in(:'UMA');
select tests.fails(format('select public.request_book(12, %L, null)', :'PIA'), 'isn''t lending at the moment',
  'Uma can''t ask again, and is told gently');

-- Unblocking
call tests.sign_in(:'PIA');
select public.lend_again(:'UMA') \g /dev/null
select tests.ok(not exists (select 1 from public.my_borrowers() where borrower_id = :'UMA'),
  'after unblocking, Uma leaves the blocked list (she''s never borrowed from Pia)');
select tests.ok(exists (select 1 from public.pass_candidates('uma')),
  'and the search finds her again');
select tests.fails(format('select public.lend_again(%L)', :'UMA'), 'isn''t blocked',
  'unblocking someone who isn''t blocked says so');

reset role;
