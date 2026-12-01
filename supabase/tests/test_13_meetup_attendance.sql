-- Who came to a meet-up (21): only Asad records it, from the meet-up day;
-- the card after the meet-up follows who came (adding your book, and the
-- shelves of the others who came); the request card line; and deleting
-- the names a week later, keeping the numbers.
\ir people.sql
set role authenticated;

-- A meet-up in ten days. Noor, Jonas and Lena count themselves in; Sam doesn't.
call tests.sign_in(:'ASAD');
select public.post_meetup(tests.at_day(10), 'Café Pförtner', null) as m \gset
call tests.sign_in(:'NOOR');
select public.count_me_in(:m) \g /dev/null
call tests.sign_in(:'JONAS');
select public.count_me_in(:m) \g /dev/null
call tests.sign_in(:'LENA');
select public.count_me_in(:m) \g /dev/null

-- Only Asad, and only from the day
call tests.sign_in(:'MIRA');
select tests.fails(format('select * from public.meetup_attendance(%s)', :m), 'Only the admin', 'only Asad sees the list');
select tests.fails(format('select public.save_attendance(%s, array[]::uuid[], 0)', :m), 'Only the admin',
  '... and records who came');
select tests.fails('select * from public.meetup_people()', 'Only the admin', '... or searches everyone''s names');
select tests.fails('select * from public.meetup_attendees', 'permission denied', 'nobody reads who came directly');
call tests.sign_in(:'ASAD');
select tests.fails(format('select public.save_attendance(%s, array[]::uuid[], 0)', :m), 'from the day',
  'not before the meet-up day');

-- On the day
reset role;
update public.meetups set starts_at = tests.at_day(0) where id = :m;
set role authenticated;
call tests.sign_in(:'ASAD');
select tests.ok((select string_agg(name || case when counted_in then '+' else '' end || case when came then '!' else '' end, ', ')
                 from public.meetup_attendance(:m)) = 'Noor+, Jonas+, Lena+, Asad',
  'the list: who counted themselves in, in that order, then Asad; nobody ticked yet');
select tests.ok(exists (select 1 from public.meetup_people() where name = 'Sam'), 'Asad can find Sam, who came anyway');
select tests.ok(public.save_attendance(:m, array[:'NOOR', :'JONAS', :'SAM', :'ASAD']::uuid[], 2) = 4,
  'Asad ticks Noor, Jonas and himself, adds Sam, and two guests');
select tests.fails(format('select public.save_attendance(%s, array[]::uuid[], -1)', :m), 'between 0 and 200',
  'guests can''t be negative');
select tests.ok((select string_agg(name || case when counted_in then '+' else '' end || case when came then '!' else '' end, ', ')
                 from public.meetup_attendance(:m)) = 'Noor+!, Jonas+!, Lena+, Asad!, Sam!',
  'Lena counted herself in but didn''t come; Sam came without counting in');
select tests.ok((select attendance_taken and came = 4 and guests = 2 and coming = 3 from public.meetups_for_admin() where id = :m),
  'Asad''s overview: 3 said they''d come, 4 came, plus 2 guests');
call tests.sign_in(:'NOOR');
select tests.ok((select after_meetup_id is null from public.meetup_card()), 'nothing after the meet-up on the evening itself');

-- The morning after
reset role;
update public.meetups set starts_at = tests.at_day(-1) where id = :m;
set role authenticated;
call tests.sign_in(:'NOOR');
select tests.ok((select after_meetup_id = :m and after_add_book
                        and after_shelves = jsonb_build_array(jsonb_build_object('owner_id', :'ASAD', 'name', 'Asad'),
                                                              jsonb_build_object('owner_id', :'JONAS', 'name', 'Jonas'))
                 from public.meetup_card()),
  'Noor came: add her book, and the shelves of Asad and Jonas, who came too');
call tests.sign_in(:'JONAS');
select tests.ok((select after_shelves = jsonb_build_array(jsonb_build_object('owner_id', :'ASAD', 'name', 'Asad'))
                 from public.meetup_card()),
  'Jonas sees Asad''s shelf, not his own (Noor and Sam have none)');
call tests.sign_in(:'LENA');
select tests.ok((select after_meetup_id is null from public.meetup_card()),
  'Lena said she''d come but didn''t: no card, and nobody is shown her name');
call tests.sign_in(:'MIRA');
select tests.ok((select after_meetup_id is null from public.meetup_card()), 'Mira wasn''t there: no card');

-- Adding a book and closing the card
reset role;
insert into public.copies (book_id, owner_id) values (8, :'JONAS');
set role authenticated;
call tests.sign_in(:'JONAS');
select tests.ok((select after_meetup_id = :m and not after_add_book from public.meetup_card()),
  'Jonas added a book: that line goes, the shelves stay');
call tests.sign_in(:'NOOR');
select public.hide_meetup_nudge(:m) \g /dev/null
select tests.ok((select after_meetup_id is null from public.meetup_card()), 'Noor closes the card');

-- The request card
call tests.sign_in(:'NOOR');
select public.request_book(3, :'JONAS', 'From the meet-up!') \g /dev/null
call tests.sign_in(:'JONAS');
select tests.ok((select met_at = tests.at_day(-1) from public.met_at_meetup() where borrower_id = :'NOOR'),
  'Noor asks Jonas for a book: his request card says they were both at the meet-up');
call tests.sign_in(:'ASAD');
select tests.ok(exists (select 1 from public.met_at_meetup() where borrower_id = :'NOOR')
                and not exists (select 1 from public.met_at_meetup() where borrower_id = :'INES'),
  'Asad''s too, for Noor; not for Ines, who wasn''t there');
call tests.sign_in(:'MIRA');
select tests.ok(not exists (select 1 from public.met_at_meetup()), 'Mira wasn''t there: nothing for her');

-- A week later
reset role;
update public.meetups set starts_at = tests.at_day(-7) where id = :m;
select public.meetup_morning() \g /dev/null
select tests.ok(not exists (select 1 from public.meetup_attendees where meetup_id = :m),
  'a week after the meet-up, the names of who came are deleted too');
set role authenticated;
call tests.sign_in(:'ASAD');
select tests.ok((select came = 4 and guests = 2 and coming = 3 and names is null from public.meetups_for_admin() where id = :m),
  'the numbers stay');
select tests.fails(format('select public.save_attendance(%s, array[]::uuid[], 0)', :m), 'already been deleted',
  'and who came can''t be recorded again');
call tests.sign_in(:'JONAS');
select tests.ok(not exists (select 1 from public.met_at_meetup()), 'the request card line goes with the names');
