// Every conversation with the database lives here, so the screens only
// deal with plain data and friendly error messages.
import { supabase } from '../supabaseClient'
import { localDate } from './desk'
import { attachAuthors } from './reviews'
import { withShelfDescriptions } from './shelves'

const BOOK_COLUMNS =
  'id, title, author, series, genre, year_published, language, goodreads_rating, prizes, cover_id, description, ol_work_key, reading_only'

// Supabase answers { data, error }; turn an error into a thrown Error.
function unwrap({ data, error }, friendly) {
  if (error) throw new Error(friendly?.(error) ?? error.message)
  return data
}

export async function loadBooks() {
  return unwrap(await supabase.from('books').select(BOOK_COLUMNS).limit(1000))
}

// Every library (anyone with a copy on the shelf): name, city, how many
// titles (and how many more for pass holders), where the signed-in member
// stands with that librarian (pass, asked for one, ...), and the shelf's
// description (top genres, personality, pick-ups for those who need them).
export async function loadLibraries() {
  const [libs, described] = await Promise.all([supabase.rpc('libraries'), supabase.rpc('shelf_descriptions')])
  // The descriptions are extra: if they can't be read (say, 11 hasn't been
  // run yet), the shelves still show, just without them.
  if (described.error) console.warn('Shelf descriptions unavailable:', described.error.message)
  return withShelfDescriptions(unwrap(libs), described.data ?? [])
}

export async function describeShelf(personality, pickups) {
  unwrap(
    await supabase.rpc('describe_shelf', { p_personality: personality, p_pickups: pickups }),
    (e) => `The description wasn't saved: ${e.message}`,
  )
}

// Map of book id -> [{ owner_id, copies_total, copies_out, waiting }], one entry per library.
export async function loadAvailability() {
  const rows = unwrap(await supabase.rpc('library_availability'))
  const byBook = new Map()
  for (const row of rows) {
    if (!byBook.has(row.book_id)) byBook.set(row.book_id, [])
    byBook.get(row.book_id).push(row)
  }
  return byBook
}

// Map of book id -> Map of owner id -> reason, for the Restricted Sections
// the member can see (their own, and those of librarians whose pass they hold).
export async function loadRestricted() {
  const rows = unwrap(await supabase.from('restricted_titles').select('owner_id, book_id, reason'))
  const byBook = new Map()
  for (const row of rows) {
    if (!byBook.has(row.book_id)) byBook.set(row.book_id, new Map())
    byBook.get(row.book_id).set(row.owner_id, row.reason)
  }
  return byBook
}

// What the signed-in member has going on: open reservations (at most one
// per library, each with its place in that library's queue), books on
// loan (at most one per library), and requests declined this week.
export async function loadMyCard(memberId) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const [reservations, loans, declined] = await Promise.all([
    supabase.rpc('my_open_reservations'),
    supabase
      .from('loans')
      .select('id, due_on, owner_id, copy:copies(book_id)')
      .eq('member_id', memberId)
      .is('returned_on', null)
      .order('due_on'),
    supabase
      .from('reservations')
      .select('id, book_id, owner_id, decided_at')
      .eq('member_id', memberId)
      .eq('status', 'declined')
      .gte('decided_at', weekAgo)
      .order('decided_at', { ascending: false }),
  ])
  return {
    reservations: unwrap(reservations),
    loans: unwrap(loans).map((l) => ({ id: l.id, due_on: l.due_on, owner_id: l.owner_id, book_id: l.copy.book_id })),
    declined: unwrap(declined),
  }
}

// Reserve a title from one library. Without a pass, the request can carry
// a note for the librarian ("Remind Mira how you know each other" the first
// time, "Anything Mira should know?" after that).
export async function requestBook(bookId, ownerId, note = '') {
  unwrap(
    await supabase.rpc('request_book', { p_book_id: bookId, p_owner_id: ownerId, p_note: note || null }),
    (error) =>
      error.code === '23505'
        ? 'You already have a reservation open on this shelf. Cancel it before reserving another book from it.'
        : `The reservation didn't go through: ${error.message}`,
  )
}

export async function cancelReservation(reservationId) {
  unwrap(
    await supabase.from('reservations').update({ status: 'cancelled' }).eq('id', reservationId),
    (error) => `The reservation wasn't cancelled: ${error.message}`,
  )
}

// ---------- Librarians (the database only shows your own shelf) ----------

// Map of member id -> name, for everyone connected to the signed-in
// librarian's shelf. Members can't read each other's profiles, so names
// come from library_people() in supabase/08_multiple_libraries.sql.
export async function loadPeople() {
  const rows = unwrap(await supabase.rpc('library_people'))
  return new Map(rows.map((row) => [row.member_id, row.name]))
}

// What's waiting for the signed-in librarian, for the top of the lending
// desk (see supabase/15_library_passes.sql):
//   requests       book requests from people without a pass, each with its request card
//   passRequests   people asking for a library pass
//   restricted     Restricted Section requests from pass holders
//   passQuestions  books back in the last week from someone without a pass:
//                  "Give Sara a library pass?"
export async function loadApprovalRequests(ownerId) {
  const [cards, passes, questions, pending, met] = await Promise.all([
    supabase.rpc('request_cards'),
    supabase.rpc('pass_requests'),
    supabase.rpc('pass_questions'),
    supabase
      .from('reservations')
      .select('id, book_id, member_id, created_at')
      .eq('owner_id', ownerId)
      .eq('status', 'pending_approval')
      .order('created_at'),
    supabase.rpc('met_at_meetup'),
  ])
  // "Also at the book club meet-up on 11 Dec", for people who came to one
  // the librarian came to too (see 21_meetup_attendance.sql).
  const metAt = new Map(unwrap(met).map((m) => [m.borrower_id, m.met_at]))
  const withMeetup = (rows) => rows.map((r) => ({ ...r, met_at: metAt.get(r.borrower_id) ?? null }))
  const requests = withMeetup(unwrap(cards))
  const asCards = new Set(requests.map((r) => r.reservation_id))
  return {
    requests,
    passRequests: withMeetup(unwrap(passes)),
    restricted: unwrap(pending).filter((r) => !asCards.has(r.id)),
    passQuestions: unwrap(questions),
  }
}

// Approve a request (into the queue) or decline it. Works for requests
// from people without a pass and for Restricted Section requests.
export async function decideRequest(reservationId, approve) {
  unwrap(
    await supabase
      .from('reservations')
      .update({ status: approve ? 'active' : 'declined' })
      .eq('id', reservationId),
    (error) => `That decision wasn't saved: ${error.message}`,
  )
}

const notSaved = (error) => `That wasn't saved: ${error.message}`

// ---------- Library passes ----------

// Ask a librarian for a pass, with an optional note.
export async function askForPass(ownerId, note = '') {
  unwrap(await supabase.rpc('ask_for_pass', { p_owner_id: ownerId, p_note: note || null }),
    (error) => `The request wasn't sent: ${error.message}`)
}

export async function withdrawPassRequest(ownerId) {
  unwrap(await supabase.rpc('withdraw_pass_request', { p_owner_id: ownerId }), notSaved)
}

// The librarian's answer to a pass request: a pass, or "Not now".
export async function decidePass(borrowerId, give) {
  unwrap(await supabase.rpc('decide_pass', { p_borrower_id: borrowerId, p_give: give }), notSaved)
}

// Give someone a pass at any time (from the search under "Library pass
// holders" on the lending desk).
export async function givePass(borrowerId) {
  unwrap(await supabase.rpc('give_pass', { p_borrower_id: borrowerId }), notSaved)
}

// Take a pass back: they go back to asking each time, see that it was
// taken back, and can't ask for it again (you can give it again).
export async function takeBackPass(borrowerId) {
  unwrap(await supabase.rpc('take_back_pass', { p_borrower_id: borrowerId }), notSaved)
}

// The question after a return: give a pass, or "Not now" (which only
// dismisses the question).
export async function answerPassQuestion(loanId, give) {
  unwrap(await supabase.rpc('answer_pass_question', { p_loan_id: loanId, p_give: give }), notSaved)
}

// Block someone (pass or not): their open reservation on your shelf is
// cancelled and they can't ask again; a book they have comes back as
// normal. In the database this is still "stop lending" (status 'stopped').
export async function blockBorrower(borrowerId) {
  unwrap(await supabase.rpc('stop_lending', { p_borrower_id: borrowerId }), notSaved)
}

// Unblock, from the Account page: they can ask again, one request at a time.
export async function unblockBorrower(borrowerId) {
  unwrap(await supabase.rpc('lend_again', { p_borrower_id: borrowerId }), notSaved)
}

// People the signed-in librarian can give a pass to, by name: anyone who
// has borrowed from them or asked to, joined with their invitation, or has
// a shelf. Leaves out pass holders and blocked people. See
// pass_candidates() in supabase/20_pass_holders_and_blocking.sql.
export async function findPassCandidates(query) {
  const rows = unwrap(await supabase.rpc('pass_candidates', { p_query: query }))
  return rows.map((row) => ({
    id: row.member_id,
    name: row.name,
    status: row.status,
    loans: row.loans_from_me,
    invitedByMe: row.invited_by_me,
    hasShelf: row.has_shelf,
  }))
}

// The signed-in librarian's borrowers: pass holders, people who've
// borrowed before without one, and anyone they've blocked.
export async function loadMyBorrowers() {
  const rows = unwrap(await supabase.rpc('my_borrowers'))
  return rows.map((row) => ({
    id: row.borrower_id,
    name: row.name,
    status: row.status,
    since: row.since,
    hasBook: row.has_my_book,
    loans: row.loans_from_me,
  }))
}

// Who can be lent a book in person: pass holders and anyone who has
// borrowed from you before (not people you've blocked).
const canLendTo = (borrowers) => borrowers.filter((b) => b.status !== 'stopped')

// For one title on the signed-in librarian's shelf: their copies with who
// has each one, their queue, and how many of their library pass holders
// want to read it (a number only; reading lists are private).
export async function loadLibrarianDetails(bookId, ownerId) {
  const copies = unwrap(
    await supabase.from('copies').select('id, edition_note').eq('book_id', bookId).eq('owner_id', ownerId).order('id'),
  )
  const [loans, queue, wanted, borrowers] = await Promise.all([
    supabase
      .from('loans')
      .select('id, copy_id, member_id, lent_on, due_on')
      .is('returned_on', null)
      .in('copy_id', copies.map((c) => c.id)),
    supabase
      .from('reservations')
      .select('id, status, created_at, member_id')
      .eq('book_id', bookId)
      .eq('owner_id', ownerId)
      .in('status', ['pending_approval', 'active'])
      .order('created_at'),
    supabase.rpc('wanted_by_my_pass_holders', { p_book_id: bookId }),
    loadMyBorrowers(),
  ])
  const loansByCopy = new Map(unwrap(loans).map((loan) => [loan.copy_id, loan]))
  return {
    copies: copies.map((copy) => ({ ...copy, loan: loansByCopy.get(copy.id) ?? null })),
    queue: unwrap(queue),
    wantedByPassHolders: unwrap(wanted) ?? 0,
    members: canLendTo(borrowers),
  }
}

// Put one of your titles in your Restricted Section (with a reason shown
// to members), or take it out again (reason = null).
export async function setRestricted(bookId, ownerId, reason) {
  const friendly = (error) => `The Restricted Section wasn't updated: ${error.message}`
  const mine = () => supabase.from('restricted_titles')
  if (!reason) {
    unwrap(await mine().delete().eq('book_id', bookId).eq('owner_id', ownerId), friendly)
    return
  }
  // Change the reason if the title is already restricted, otherwise add it.
  const changed = unwrap(
    await mine().update({ reason }).eq('book_id', bookId).eq('owner_id', ownerId).select('book_id'),
    friendly,
  )
  if (changed.length === 0) {
    unwrap(await mine().insert({ book_id: bookId, owner_id: ownerId, reason }), friendly)
  }
}

// ---------- Reading lists (private: only the member sees their own) ----------

// Your reading list, as a Map of book id -> entry: status ('want',
// 'reading', 'read' or 'dnf'), started_on, finished_on, and for the stats
// whether you borrowed it here (borrowed_here) or it's been on your own
// shelf (own_shelf). question_loan_id is set while the Reading page asks
// "Did you finish it?" after a return (question_returned_on: that day).
export async function loadMyReading() {
  const rows = unwrap(await supabase.rpc('my_reading'))
  return new Map(rows.map((row) => [row.book_id, row]))
}

// Your reading goals, as a Map of year -> number of books.
export async function loadReadingGoals() {
  const rows = unwrap(await supabase.from('reading_goals').select('year, books'))
  return new Map(rows.map((row) => [row.year, row.books]))
}

const readingNotSaved = (error) => `Your reading list wasn't updated: ${error.message}`

// Put a book that's in the library on your list, change its status, or
// (status null) take it off. finishedOn: 'YYYY-MM-DD' for Read and Didn't
// finish, or null if you don't remember.
export async function setReading(bookId, status, finishedOn = null) {
  unwrap(
    await supabase.rpc('set_reading', { p_book_id: bookId, p_status: status, p_finished_on: finishedOn }),
    readingNotSaved,
  )
}

// Put any book on your list: found on Open Library, or typed in by hand.
// Returns the book's id (an existing title if the library already has it).
export async function addToReading(book, status, finishedOn = null) {
  return unwrap(
    await supabase.rpc('add_to_reading', {
      p_title: book.title,
      p_author: book.author,
      p_genre: book.genre,
      p_language: book.language,
      p_year: book.year,
      p_cover_id: book.coverId,
      p_ol_work_key: book.workKey,
      p_prizes: book.prizes,
      p_status: status,
      p_finished_on: finishedOn,
    }),
    readingNotSaved,
  )
}

// The answer to "Did you finish it?": 'read', 'dnf' or 'still'.
export async function answerFinishQuestion(bookId, answer) {
  unwrap(await supabase.rpc('answer_finish_question', { p_book_id: bookId, p_answer: answer }), readingNotSaved)
}

// A goal for a year (books = null removes it).
export async function setReadingGoal(year, books) {
  unwrap(
    await supabase.rpc('set_reading_goal', { p_year: year, p_books: books }),
    (error) => `Your goal wasn't saved: ${error.message}`,
  )
}

// ---------- Lending (your own shelf) ----------

// Everything the lending desk needs in one go, for the signed-in librarian's shelf.
export async function loadDesk(ownerId) {
  const [copies, loans, reservations, borrowers] = await Promise.all([
    supabase.from('copies').select('id, book_id, edition_note').eq('owner_id', ownerId).order('id'),
    supabase
      .from('loans')
      .select('id, copy_id, member_id, lent_on, due_on')
      .eq('owner_id', ownerId)
      .is('returned_on', null),
    supabase
      .from('reservations')
      .select('id, book_id, member_id, status, created_at')
      .eq('owner_id', ownerId)
      .in('status', ['pending_approval', 'active'])
      .order('created_at'),
    loadMyBorrowers(),
  ])
  return {
    copies: unwrap(copies),
    loans: unwrap(loans),
    reservations: unwrap(reservations),
    borrowers,
    members: canLendTo(borrowers),
  }
}

// Lends a copy (and closes the member's reservation for it, if they had one)
// in a single database step: see lend_copy() in supabase/08_multiple_libraries.sql.
export async function lendCopy(copyId, memberId, reservationId = null) {
  unwrap(
    await supabase.rpc('lend_copy', {
      p_copy_id: copyId,
      p_member_id: memberId,
      p_lent_on: localDate(),
      p_reservation_id: reservationId,
    }),
  )
}

export async function returnLoan(loanId) {
  unwrap(
    await supabase.from('loans').update({ returned_on: localDate() }).eq('id', loanId),
    (error) => `The return wasn't saved: ${error.message}`,
  )
}

// ---------- Adding and removing books (your own shelf) ----------

// Adds a copy to your shelf, and the book to the catalogue if it's new.
// restricted: also put the title in your Restricted Section, in the same step.
// Returns the book's id. See add_book() in supabase/19_restricted_when_adding.sql.
export async function addBook(book, editionNote = '', restricted = false) {
  return unwrap(
    await supabase.rpc('add_book', {
      p_title: book.title,
      p_author: book.author,
      p_genre: book.genre,
      p_language: book.language,
      p_year: book.year || null,
      p_description: book.description || null,
      p_cover_id: book.coverId || null,
      p_ol_work_key: book.workKey || null,
      p_prizes: book.prizes ?? [],
      p_edition_note: editionNote || null,
      p_restricted: restricted,
    }),
    (error) => `The book wasn't added: ${error.message}`,
  )
}

// Adds your copy of a title that's already in the catalogue, and with
// restricted, puts the title in your Restricted Section in the same step.
// See add_copy() in supabase/19_restricted_when_adding.sql.
export async function addCopy(bookId, editionNote = '', restricted = false) {
  unwrap(
    await supabase.rpc('add_copy', {
      p_book_id: bookId,
      p_edition_note: editionNote || null,
      p_restricted: restricted,
    }),
    (error) => `Your copy wasn't added: ${error.message}`,
  )
}

export async function removeCopy(copyId) {
  unwrap(
    await supabase.rpc('remove_copy', { p_copy_id: copyId }),
    (error) => `The copy wasn't removed: ${error.message}`,
  )
}

// ---------- Reviews and replies ----------

// All reviews of a book (newest first) with their replies (oldest first),
// plus each author's name and whether they've borrowed the book.
export async function loadDiscussion(bookId) {
  const [reviews, people] = await Promise.all([
    supabase
      .from('reviews')
      .select('id, member_id, body, has_spoilers, created_at, edited_at, replies:review_replies(id, member_id, body, created_at, edited_at)')
      .eq('book_id', bookId)
      .order('created_at', { ascending: false })
      .order('created_at', { referencedTable: 'replies', ascending: true }),
    supabase.rpc('book_discussion_people', { p_book_id: bookId }),
  ])
  return attachAuthors(unwrap(reviews), unwrap(people))
}

const duplicateReview = (error) =>
  error.code === '23505'
    ? "You've already reviewed this book. Edit your review instead."
    : `Your review wasn't saved: ${error.message}`

export async function postReview(bookId, memberId, body, hasSpoilers) {
  unwrap(
    await supabase
      .from('reviews')
      .insert({ book_id: bookId, member_id: memberId, body: body.trim(), has_spoilers: hasSpoilers }),
    duplicateReview,
  )
}

export async function updateReview(reviewId, body, hasSpoilers) {
  unwrap(
    await supabase.from('reviews').update({ body: body.trim(), has_spoilers: hasSpoilers }).eq('id', reviewId),
    (error) => `Your changes weren't saved: ${error.message}`,
  )
}

export async function deleteReview(reviewId) {
  unwrap(
    await supabase.from('reviews').delete().eq('id', reviewId),
    (error) => `The review wasn't deleted: ${error.message}`,
  )
}

export async function postReply(reviewId, memberId, body) {
  unwrap(
    await supabase.from('review_replies').insert({ review_id: reviewId, member_id: memberId, body: body.trim() }),
    (error) => `Your reply wasn't posted: ${error.message}`,
  )
}

export async function updateReply(replyId, body) {
  unwrap(
    await supabase.from('review_replies').update({ body: body.trim() }).eq('id', replyId),
    (error) => `Your changes weren't saved: ${error.message}`,
  )
}

export async function deleteReply(replyId) {
  unwrap(
    await supabase.from('review_replies').delete().eq('id', replyId),
    (error) => `The reply wasn't deleted: ${error.message}`,
  )
}

// ---------- Loan messages (see supabase/16_loan_messages.sql) ----------

// The signed-in member's conversations, newest activity first, each with
// the book, the other person, where the loan stands and how many unread.
export async function loadThreads() {
  return unwrap(await supabase.rpc('my_threads'))
}

// One conversation's messages, oldest first. The database only returns
// conversations the signed-in member is part of.
export async function loadMessages(threadId) {
  return unwrap(
    await supabase
      .from('messages')
      .select('id, sender_id, kind, body, created_at, deleted_at')
      .eq('thread_id', threadId)
      .order('created_at')
      .order('id'),
  )
}

export async function sendMessage(threadId, body) {
  unwrap(
    await supabase.rpc('send_message', { p_thread_id: threadId, p_body: body }),
    (error) => `Your message wasn't sent: ${error.message}`,
  )
}

export async function deleteMessage(messageId) {
  unwrap(
    await supabase.rpc('delete_message', { p_message_id: messageId }),
    (error) => `The message wasn't deleted: ${error.message}`,
  )
}

export async function markThreadRead(threadId) {
  unwrap(await supabase.rpc('mark_thread_read', { p_thread_id: threadId }))
}

// Calls onChange whenever a message the signed-in member can see is
// sent or deleted (Supabase Realtime applies the same rules as reading).
// Returns a function that stops listening. With a threadId, only that
// conversation.
export function watchMessages(onChange, threadId = null) {
  const channel = supabase
    .channel(threadId ? `messages-${threadId}` : 'messages')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'messages', ...(threadId ? { filter: `thread_id=eq.${threadId}` } : {}) },
      onChange,
    )
    .subscribe()
  return () => {
    supabase.removeChannel(channel)
  }
}

// "Extend by two weeks", on the lending desk. Returns the new due date.
export async function extendLoan(loanId) {
  return unwrap(
    await supabase.rpc('extend_loan', { p_loan_id: loanId }),
    (error) => `The loan wasn't extended: ${error.message}`,
  )
}
