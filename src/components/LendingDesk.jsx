import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatDate, ordinal } from '../lib/catalogue'
import { buildDesk, daysBetween, findToLend, localDate, SEARCH_LIMIT } from '../lib/desk'
import {
  blockBorrower,
  cancelReservation,
  extendLoan,
  findPassCandidates,
  givePass,
  lendCopy,
  loadDesk,
  returnLoan,
  takeBackPass,
} from '../lib/library'
import { borrowerLine, candidateLine, giveLabel } from '../lib/passes'
import ApprovalBox from './ApprovalBox'
import BlockButton from './BlockButton'
import ConfirmButton from './ConfirmButton'
import Cover from './Cover'
import LendControls from './LendControls'
import MessagesLink from './MessagesLink'
import ReturnButton from './ReturnButton'

// The librarian's page: one scrolling page, like Borrowing lists, with the
// sections in the order a book moves through lending (Asad's "funnel"):
// Overdue, Lent out, Reserved, Available, then the library pass holders.
// Requests waiting for an answer sit above them all (ApprovalBox).
// Blocked people are on the Account page, not here.
export default function LendingDesk({ library, onOpenBook }) {
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  // An action that failed, shown in the section it was started from:
  // { where: 'overdue' | 'lentOut' | 'reserved' | 'available' | 'passes', message }
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')

  const reload = useCallback(async () => {
    try {
      setData(await loadDesk(library.memberId))
      setLoadError('')
    } catch (e) {
      setLoadError(e.message)
    }
  }, [library.memberId])

  useEffect(() => {
    reload()
  }, [reload])

  const desk = useMemo(
    () => data && { ...buildDesk({ books: library.books, ...data, today: localDate() }), borrowers: data.borrowers },
    [data, library.books],
  )

  if (loadError && !data) return <p className="status-page" role="alert">The lending desk couldn't load: {loadError}</p>
  if (!desk) return <p className="status-page">Opening the ledger…</p>

  // Runs an action, then refreshes the desk. Returns whether it worked.
  async function run(where, action) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await Promise.all([reload(), library.refresh()])
      return true
    } catch (e) {
      setError({ where, message: e.message })
      return false
    } finally {
      setBusy(false)
    }
  }

  const errorIn = (where) =>
    error?.where === where && <p className="form-error" role="alert">{error.message}</p>

  const today = localDate()
  const passHolders = desk.borrowers.filter((b) => b.status === 'pass')
  const found = findToLend(desk.available, query)

  const loanRows = (where, entries) =>
    entries.map(({ loan, book, daysLate }) => (
      <DeskRow key={loan.id} book={book} onOpenBook={onOpenBook}>
        <p>With {library.personName(loan.member_id)} since {formatDate(loan.lent_on)}</p>
        <p className={daysLate > 0 ? 'overdue' : undefined}>
          Due {formatDate(loan.due_on)}
          {daysLate > 0 && `, ${daysLate} ${daysLate === 1 ? 'day' : 'days'} overdue`}
        </p>
        <div className="row-buttons">
          <ReturnButton busy={busy} onReturn={() => run(where, () => returnLoan(loan.id))} />
          <MessagesLink thread={library.threadFor({ loanId: loan.id })} />
          <ConfirmButton label="Extend by 2 weeks" busy={busy} className="link-button"
            question={`Move the due date to ${formatDate(addDays(loan.due_on, 14))}?`}
            confirmLabel="Extend" onConfirm={() => run(where, () => extendLoan(loan.id))} />
        </div>
      </DeskRow>
    ))

  return (
    <div className="desk">
      <h1 className="page-title">Lending desk</h1>
      <ApprovalBox library={{ ...library, refresh: async () => { await Promise.all([reload(), library.refresh()]) } }}
        onOpenBook={onOpenBook} />
      {loadError && <p className="form-error desk-error" role="alert">The lending desk couldn't refresh: {loadError}</p>}

      <DeskSection id="overdue" title="Overdue" count={desk.overdue.length} alert>
        {desk.overdue.length === 0 && <p className="shelf-empty">Nothing is overdue.</p>}
        {loanRows('overdue', desk.overdue)}
        {errorIn('overdue')}
      </DeskSection>

      <DeskSection id="lent-out" title="Lent out" count={desk.lentOut.length}>
        {desk.lentOut.length === 0 && (
          <p className="shelf-empty">{desk.overdue.length ? 'No other books are lent out.' : 'No books are lent out right now.'}</p>
        )}
        {loanRows('lentOut', desk.lentOut)}
        {errorIn('lentOut')}
      </DeskSection>

      <DeskSection id="reserved" title="Reserved" count={desk.reserved.length}>
        {desk.reserved.length === 0 && <p className="shelf-empty">No one has reserved a book.</p>}
        {desk.reserved.map(({ reservation, book, place, state, onShelf }) => {
          const waited = daysBetween(localDate(new Date(reservation.created_at)), today)
          return (
            <DeskRow key={reservation.id} book={book} onOpenBook={onOpenBook}>
              <p>
                {library.personName(reservation.member_id)}, {ordinal(place)} in the queue since{' '}
                {formatDate(reservation.created_at)}
                {waited > 0 && ` (${waited} ${waited === 1 ? 'day' : 'days'})`}
              </p>
              {state === 'ready' && (
                <>
                  <p className="status-available">A copy is on the shelf for them.</p>
                  <LendControls copies={onShelf} member={{ id: reservation.member_id, name: library.people.get(reservation.member_id) }}
                    busy={busy}
                    onLend={(copyId, memberId) => run('reserved', () => lendCopy(copyId, memberId, reservation.id))} />
                </>
              )}
              {state === 'approval' && (
                <p>Waiting for your approval: see the top of this page.</p>
              )}
              {state === 'waiting' && <p className="shelf-empty">Waiting: every copy is out or promised to someone earlier.</p>}
              <MessagesLink thread={library.threadFor({ reservationId: reservation.id })} />
              {state !== 'approval' && (
                <button type="button" className="link-button desk-cancel" disabled={busy}
                  onClick={() => run('reserved', () => cancelReservation(reservation.id))}>
                  Cancel this reservation
                </button>
              )}
            </DeskRow>
          )
        })}
        {errorIn('reserved')}
      </DeskSection>

      <DeskSection id="available" title="Available" count={desk.available.length}>
        {desk.available.length === 0 ? (
          <p className="shelf-empty">No copies are free right now.</p>
        ) : (
          <label className="desk-search">
            Find a book to lend
            <input type="search" placeholder="Title, author or series" value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </label>
        )}
        {query.trim() && found.total === 0 && desk.available.length > 0 && (
          <p className="shelf-empty">No free copies match.</p>
        )}
        {found.shown.map(({ book, onShelf, unclaimed, total }) => (
          <DeskRow key={book.id} book={book} onOpenBook={onOpenBook}>
            <p>{total === 1 ? 'On the shelf' : `${unclaimed} of ${total} free`}</p>
            <LendControls copies={onShelf.slice(0, Math.max(unclaimed, 1))} members={data.members} busy={busy}
              onLend={(copyId, memberId) => run('available', () => lendCopy(copyId, memberId))} />
          </DeskRow>
        ))}
        {found.total > found.shown.length && (
          <p className="shelf-note">
            Showing {found.shown.length} of {found.total} matches. Keep typing to narrow it down.
          </p>
        )}
        {errorIn('available')}
      </DeskSection>

      <DeskSection id="passes" title="Library pass holders" count={passHolders.length}>
        <p className="shelf-note">
          They reserve from you without asking (Restricted books still need your OK) and see your Restricted
          Section. Everyone else asks each time.
        </p>
        {passHolders.length === 0 ? (
          <p className="shelf-empty">No one has your library pass yet.</p>
        ) : (
          <ul className="borrower-list">
            {passHolders.map((b) => {
              const name = b.name || 'A new member (no name yet)'
              return (
                <li key={b.id} className="borrower">
                  <div>
                    <p className="borrower-name">{name}</p>
                    <p className="borrower-meta">{borrowerLine(b, formatDate)}</p>
                  </div>
                  <div className="borrower-actions">
                    <ConfirmButton label="Take back pass" busy={busy} className="link-button"
                      question={`Take back ${name}'s library pass? ${name} sees that it was taken back and can't ask for it again. From now on each request needs your OK, and your Restricted Section is hidden from them. You can give the pass again with the search below.`}
                      confirmLabel="Take back pass" onConfirm={() => run('passes', () => takeBackPass(b.id))} />
                    <BlockButton name={name} busy={busy} onBlock={() => run('passes', () => blockBorrower(b.id))} />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        <GivePass busy={busy} onGive={(id) => run('passes', () => givePass(id))} />
        {errorIn('passes')}
      </DeskSection>
    </div>
  )
}

// One section of the desk: a heading with its count (in red when
// something is overdue), then its rows.
function DeskSection({ id, title, count, alert = false, children }) {
  return (
    <section className="shelf desk-section" aria-labelledby={`desk-${id}-title`}>
      <h2 id={`desk-${id}-title`} className="shelf-title">
        {title} <span className={`count${alert && count > 0 ? ' count-alert' : ''}`}>{count}</span>
      </h2>
      {children}
    </section>
  )
}

// Give someone a pass by name. Finds people who've borrowed from you or
// asked to, people you invited, and anyone with a shelf (pass_candidates()
// in supabase/20_pass_holders_and_blocking.sql); not everyone on the app,
// for privacy.
function GivePass({ busy, onGive }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null) // null until a search comes back
  const [error, setError] = useState('')
  const latest = useRef(0)

  useEffect(() => {
    const typed = query.trim()
    const ticket = ++latest.current
    if (!typed) {
      setResults(null)
      setError('')
      return undefined
    }
    // Wait for a pause in typing, and ignore answers to older searches.
    const timer = setTimeout(async () => {
      try {
        const found = await findPassCandidates(typed)
        if (ticket === latest.current) {
          setResults(found)
          setError('')
        }
      } catch (e) {
        if (ticket === latest.current) setError(`The search didn't work: ${e.message}`)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [query])

  const shown = results?.slice(0, SEARCH_LIMIT) ?? []

  return (
    <div className="give-pass">
      <label className="desk-search">
        Give a library pass
        <input type="search" placeholder="Name" value={query} autoComplete="off"
          onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p className="shelf-note">
        Finds people who've borrowed from you or asked to, people you invited, and anyone with a shelf.
      </p>
      {results && results.length === 0 && <p className="shelf-empty">No one by that name.</p>}
      {shown.length > 0 && (
        <ul className="borrower-list">
          {shown.map((c) => (
            <li key={c.id} className="borrower">
              <div>
                <p className="borrower-name">{c.name}</p>
                <p className="borrower-meta">{candidateLine(c)}</p>
              </div>
              <div className="borrower-actions">
                <ConfirmButton label={giveLabel(c.status)} busy={busy} className="button button-quiet"
                  question={`Give ${c.name} your library pass? They'll reserve from you without asking and see your Restricted Section.`}
                  confirmLabel="Give the pass"
                  onConfirm={async () => {
                    if (await onGive(c.id)) setQuery('')
                  }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {results && results.length > shown.length && (
        <p className="shelf-note">
          Showing {shown.length} of {results.length} people. Keep typing to narrow it down.
        </p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}

// "2026-12-01" plus 14 days, as a date (for the Extend question).
function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00`)
  d.setDate(d.getDate() + days)
  return d
}

// A book on the lending desk: cover, title and what the librarian needs to act.
// No author and no copy number (Asad, 1 Dec): it's their own shelf, and the
// cards stay short when a section holds several books.
function DeskRow({ book, onOpenBook, children }) {
  if (!book) return null
  return (
    <article className="book-row desk-row">
      <Cover book={book} className="row-cover" />
      <div className="book-row-text">
        <h3 className="row-title">
          <button type="button" className="link-button" aria-haspopup="dialog" onClick={() => onOpenBook(book.id)}>
            {book.title}
          </button>
        </h3>
        <div className="row-detail">{children}</div>
      </div>
    </article>
  )
}
