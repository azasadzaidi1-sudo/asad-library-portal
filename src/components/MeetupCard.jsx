import { useCallback, useEffect, useState } from 'react'
import {
  FORMAT_LINE,
  MEETUP_TITLE,
  SHELVES_LEAD,
  cantMakeIt,
  comingLine,
  countMeIn,
  hideMeetupNudge,
  loadMeetupCard,
  mapsLink,
  meetupWhen,
  nudgeLine,
} from '../lib/meetups'

// The top of the Catalogue, for everyone:
//   * while a meet-up is coming up (until the end of its day): when, where,
//     the format, Asad's note, how many are coming, and "Count me in"
//   * for a week after one you came to (as Asad recorded it): "Presented a
//     book? Add it to your shelf" (for librarians: one that isn't on it
//     yet; gone once you add a book), and the shelves of the others who
//     came, each filtering the Catalogue to that shelf. One "Hide this".
// Shows nothing at all otherwise, or if it can't load (the catalogue matters more).
export default function MeetupCard({ isLibrarian, onBrowseShelf }) {
  const [card, setCard] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const reload = useCallback(
    () => loadMeetupCard().then(setCard).catch((e) => console.warn('The meet-up card could not load:', e.message)),
    [],
  )
  useEffect(() => {
    reload()
  }, [reload])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
      await reload()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (!card || (!card.meetup_id && !card.after_meetup_id)) return null
  const shelves = card.after_shelves ?? []

  return (
    <>
      {card.meetup_id && (
        <section className="meetup" aria-labelledby="meetup-title">
          <h2 id="meetup-title" className="meetup-title">{MEETUP_TITLE}</h2>
          <p className="meetup-when">{meetupWhen(card.starts_at)}</p>
          <p className="meetup-place">
            <a href={mapsLink(card.place)} target="_blank" rel="noreferrer">{card.place}</a>
          </p>
          <p className="meetup-format">{FORMAT_LINE}</p>
          {card.note && <p className="meetup-note">{card.note}</p>}
          <div className="meetup-actions">
            {card.i_am_coming ? (
              <>
                <span className="meetup-in">You're in</span>
                <button type="button" className="link-button" disabled={busy}
                  onClick={() => run(() => cantMakeIt(card.meetup_id))}>
                  Can't make it after all
                </button>
              </>
            ) : (
              <button type="button" className="button" disabled={busy}
                onClick={() => run(() => countMeIn(card.meetup_id))}>
                Count me in
              </button>
            )}
            <span className="meetup-count">{comingLine(card.coming)}</span>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </section>
      )}

      {card.after_meetup_id && (
        <section className="meetup meetup-nudge" aria-label="After the meet-up">
          {card.after_add_book && (
            <div className="meetup-after">
              <p>{nudgeLine(isLibrarian)}</p>
              <a className="button button-quiet" href="#add-book">
                {isLibrarian ? 'Add it to your shelf' : 'Start your shelf with it'}
              </a>
            </div>
          )}
          {shelves.length > 0 && (
            <p className="meetup-shelves">
              {SHELVES_LEAD}{' '}
              {shelves.map((shelf, i) => (
                <span key={shelf.owner_id}>
                  {i > 0 && <span aria-hidden="true"> · </span>}
                  <button type="button" className="link-button" onClick={() => onBrowseShelf(shelf.owner_id)}>
                    {shelf.name}
                  </button>
                </span>
              ))}
            </p>
          )}
          <button type="button" className="link-button meetup-hide" disabled={busy}
            onClick={() => run(() => hideMeetupNudge(card.after_meetup_id))}>
            Hide this
          </button>
        </section>
      )}
    </>
  )
}
