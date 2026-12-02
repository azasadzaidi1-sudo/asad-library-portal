import { useCallback, useEffect, useState } from 'react'
import { deleteMyAccount, loadDeletionBlockers } from '../lib/account'
import { formatDate } from '../lib/catalogue'
import { DELETE_WORD, deleteWordMatches, deletionBlockedReason, longDate } from '../lib/legal'
import { loadMyBorrowers, unblockBorrower } from '../lib/library'
import { borrowerLine } from '../lib/passes'
import Field from './Field'
import InviteFriend from './InviteFriend'
import MeetupAdmin from './MeetupAdmin'
import Notifications from './Notifications'

// Your account: your details, your shelf (with Add a book), the people
// you've blocked (librarians), the book club meet-up (Asad only), inviting a
// friend, notifications on this device, the house rules and privacy notice,
// and deleting the account. Reached by tapping your name at the top.
//   shelfLine: "38 books on your shelf." (see ownShelfLine), null without a
//              shelf, undefined while the library is still loading
export default function Account({ member, email, isLibrarian, shelfLine }) {
  return (
    <div className="account">
      <h1 className="page-title">Your account</h1>

      <section className="shelf" aria-labelledby="details-title">
        <h2 id="details-title" className="shelf-title">Your details</h2>
        <dl className="account-details">
          <dt>Name</dt>
          <dd>{member.name}</dd>
          <dt>City</dt>
          <dd>{member.city || '–'}</dd>
          <dt>Email</dt>
          <dd>{email}</dd>
          {member.created_at && (
            <>
              <dt>Member since</dt>
              <dd>{longDate(member.created_at)}</dd>
            </>
          )}
        </dl>
      </section>

      <YourShelf line={shelfLine} />

      <BlockedBorrowers isLibrarian={isLibrarian} />

      {member.is_admin && <MeetupAdmin />}

      <InviteFriend />

      <Notifications />

      <section className="shelf" aria-labelledby="rules-title">
        <h2 id="rules-title" className="shelf-title">House rules and privacy</h2>
        <p className="account-text">
          {member.rules_accepted_at
            ? `You accepted the house rules on ${longDate(member.rules_accepted_at)}.`
            : 'You accepted the house rules when you joined.'}{' '}
          Read the <a href="#rules">house rules</a> or the <a href="#privacy">privacy notice</a>.
        </p>
      </section>

      <DeleteAccount member={member} isLibrarian={isLibrarian} />
    </div>
  )
}

// Add a book from here as well as from the Libraries page. Members without
// a shelf start one here, with the same words as on the Libraries page.
function YourShelf({ line }) {
  const noShelf = line === null
  return (
    <section className="shelf account-shelf" aria-labelledby="your-shelf-title">
      <h2 id="your-shelf-title" className="shelf-title">Your shelf</h2>
      {line !== undefined && (
        <p className="account-text">
          {noShelf ? "No books on your shelf yet. Add the ones you're happy to lend, and friends can ask to borrow them." : line}
        </p>
      )}
      <a className="button" href="#add-book">{noShelf ? 'Add your first book' : 'Add a book'}</a>
    </section>
  )
}

// People you've blocked from the lending desk or a request card, with
// Unblock. Kept off the desk (Asad): it's for day-to-day lending. Shown to
// librarians, and to anyone who still has someone blocked after their shelf
// emptied.
function BlockedBorrowers({ isLibrarian }) {
  const [blocked, setBlocked] = useState(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    try {
      setBlocked((await loadMyBorrowers()).filter((b) => b.status === 'stopped'))
    } catch (e) {
      setError(`Couldn't load the people you've blocked: ${e.message}`)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function unblock(id) {
    setBusyId(id)
    setError('')
    try {
      await unblockBorrower(id)
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  if (!isLibrarian && !blocked?.length && !error) return null

  return (
    <section className="shelf" aria-labelledby="blocked-title">
      <h2 id="blocked-title" className="shelf-title">Blocked borrowers</h2>
      {blocked && blocked.length === 0 && <p className="account-text">You haven't blocked anyone.</p>}
      {blocked && blocked.length > 0 && (
        <>
          <p className="shelf-note">
            They can't ask to borrow from you; your shelf's card tells them "Not lending at the moment". Unblocked,
            they can ask again, one request at a time.
          </p>
          <ul className="borrower-list">
            {blocked.map((b) => {
              const name = b.name || 'A member (no name yet)'
              return (
                <li key={b.id} className="borrower">
                  <div>
                    <p className="borrower-name">{name}</p>
                    <p className="borrower-meta">{borrowerLine(b, formatDate)}</p>
                  </div>
                  <div className="borrower-actions">
                    <button type="button" className="button button-quiet" disabled={busyId === b.id}
                      onClick={() => unblock(b.id)}>
                      Unblock
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  )
}

function DeleteAccount({ member, isLibrarian }) {
  const [blockers, setBlockers] = useState(null)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    loadDeletionBlockers()
      .then(setBlockers)
      .catch((e) => setError(`Couldn't check your loans: ${e.message}`))
  }, [])

  const blocked = blockers ? deletionBlockedReason(blockers, member.is_admin) : ''
  const ready = blockers && !blocked

  async function remove(event) {
    event.preventDefault()
    if (!deleteWordMatches(typed)) {
      setError(`Type ${DELETE_WORD} to confirm.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      // Signs out afterwards; the sign-in page then says the account is gone.
      await deleteMyAccount()
    } catch (e) {
      setError(`Your account wasn't deleted: ${e.message}`)
      setBusy(false)
    }
  }

  return (
    <section className="shelf" aria-labelledby="delete-title">
      <h2 id="delete-title" className="shelf-title">Delete my account</h2>
      <div className="account-text">
        <p>This can't be undone.</p>
        <ul>
          <li><strong>Deleted:</strong> your sign-in, name, city, notes to librarians, reading list and goals, and invitations.</li>
          <li>
            <strong>Stays, without your name:</strong> records of past loans, and your reviews and replies, shown
            under "Former member". To take your reviews with you, delete them first.
          </li>
          {isLibrarian && (
            <li>
              <strong>Your shelf:</strong> your books leave the catalogue, and requests waiting for them are cancelled.
            </li>
          )}
        </ul>
      </div>

      {!blockers && !error && <p className="shelf-note">Checking your loans…</p>}
      {blocked && <p className="account-blocked">{blocked}</p>}

      {ready && (
        <form onSubmit={remove} className="form account-delete" noValidate>
          <Field label={`Type ${DELETE_WORD} to confirm`}>
            <input value={typed} autoComplete="off" autoCapitalize="characters" spellCheck={false}
              onChange={(e) => {
                setTyped(e.target.value)
                setError('')
              }} />
          </Field>
          <button type="submit" className="button button-danger" disabled={busy || !deleteWordMatches(typed)}>
            {busy ? 'Deleting…' : 'Delete my account'}
          </button>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  )
}
