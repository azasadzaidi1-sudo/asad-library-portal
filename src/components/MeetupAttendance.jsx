import { useEffect, useMemo, useState } from 'react'
import {
  GUESTS_MAX,
  cameLine,
  loadAttendance,
  loadMeetupPeople,
  matchPeople,
  meetupDay,
  saveAttendance,
} from '../lib/meetups'
import Field from './Field'

// "Who came?", on Asad's Account page from the meet-up day until the names
// are deleted a week later. Everyone who counted themselves in is listed,
// unticked, plus Asad; he ticks who's there, adds anyone who came without
// counting in, and the guests who aren't on the app yet. What follows the
// meet-up (the card with the others' shelves, the request card line) goes
// only to those ticked here.
export default function MeetupAttendance({ meetup, onSaved }) {
  const [list, setList] = useState(null)
  const [came, setCame] = useState(new Set())
  const [guests, setGuests] = useState(String(meetup.guests ?? 0))
  const [people, setPeople] = useState(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  useEffect(() => {
    let current = true
    loadAttendance(meetup.id)
      .then((rows) => {
        if (!current) return
        setList(rows)
        setCame(new Set(rows.filter((r) => r.came).map((r) => r.member_id)))
      })
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [meetup.id])

  const listedIds = useMemo(() => new Set((list ?? []).map((r) => r.member_id)), [list])
  const matches = people ? matchPeople(people, query, listedIds) : []

  function toggle(id) {
    const next = new Set(came)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setCame(next)
    setSaved('')
  }

  function search(value) {
    setQuery(value)
    if (!people) loadMeetupPeople().then(setPeople).catch((e) => setError(e.message))
  }

  function add(person) {
    setList([...list, { member_id: person.member_id, name: person.name, counted_in: false, came: true }])
    setCame(new Set([...came, person.member_id]))
    setQuery('')
    setSaved('')
  }

  async function save(event) {
    event.preventDefault()
    const number = guests.trim() === '' ? 0 : Number(guests)
    if (!Number.isInteger(number) || number < 0 || number > GUESTS_MAX) {
      setError(`The number of guests should be between 0 and ${GUESTS_MAX}.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      const total = await saveAttendance(meetup.id, [...came], number)
      setSaved(`Saved. ${cameLine({ attendance_taken: true, came: total, guests: number })}`)
      onSaved()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="meetup-attendance" onSubmit={save} noValidate>
      <h3 className="meetup-attendance-title">Who came? {meetupDay(meetup.starts_at)}</h3>
      <p className="field-hint">
        Tick who's there. You can change it for a week; then the names are deleted and only the numbers stay.
        From the next morning, those you tick see the shelves of the others who came.
      </p>

      {!list && !error && <p className="shelf-note">Loading the list…</p>}
      {list && (
        <ul className="meetup-attendance-list">
          {list.map((person) => (
            <li key={person.member_id}>
              <label className="checkbox">
                <input type="checkbox" checked={came.has(person.member_id)} onChange={() => toggle(person.member_id)} />
                <span>
                  {person.name}
                  {person.counted_in && <span className="meetup-attendance-tag"> counted in</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      {list && (
        <div className="meetup-attendance-add">
          <Field label="Add someone who came without counting in">
            <input type="search" value={query} placeholder="Name" autoComplete="off"
              onChange={(e) => search(e.target.value)} />
          </Field>
          {matches.length > 0 && (
            <ul className="meetup-attendance-matches">
              {matches.map((p) => (
                <li key={p.member_id}>
                  <button type="button" className="link-button" onClick={() => add(p)}>+ {p.name}</button>
                </li>
              ))}
            </ul>
          )}
          {people && query.trim() && matches.length === 0 && (
            <p className="field-hint">No member by that name who isn't on the list already.</p>
          )}
        </div>
      )}

      {list && (
        <Field label="Guests not on the app yet" hint="People to invite, perhaps.">
          <input type="number" inputMode="numeric" min="0" max={GUESTS_MAX} value={guests}
            onChange={(e) => {
              setGuests(e.target.value)
              setSaved('')
            }} />
        </Field>
      )}

      {list && (
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy}>Save who came</button>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {saved && <p className="shelf-note" role="status">{saved}</p>}
    </form>
  )
}
