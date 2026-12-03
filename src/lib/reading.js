// The reading tracker: what the Reading page and the book pop-up need to
// sort a member's list, describe it and count it up. Nothing here talks to
// the database (that's in library.js).

export const READING_STATUSES = [
  { value: 'want', label: 'Want to read' },
  { value: 'reading', label: 'Reading' },
  { value: 'read', label: 'Read' },
  { value: 'dnf', label: "Didn't finish" },
]

export function statusLabel(value) {
  return READING_STATUSES.find((s) => s.value === value)?.label ?? ''
}

// Read and Didn't finish come with a date (finished, or stopped).
export const needsDate = (status) => status === 'read' || status === 'dnf'

const yearOf = (date) => Number(String(date).slice(0, 4))
const monthOf = (date) => Number(String(date).slice(5, 7)) - 1

// Newest first; entries without the date go last.
const byDateDesc = (key) => (a, b) => (b[key] ?? '').localeCompare(a[key] ?? '')

// A member's list, split the way the Reading page shows it.
//   questions     returned books waiting for "Did you finish it?"
//   reading       Reading, most recently started first
//   want          Want to read, most recently added first
//   readThisYear  Read, finished this year, newest first
//   dnf           Didn't finish
//   earlier       Read in an earlier year, or without a date
export function groupReading(entries, year) {
  const list = [...entries]
  const pick = (test) => list.filter(test)
  return {
    questions: pick((e) => e.question_loan_id).sort(byDateDesc('question_returned_on')),
    reading: pick((e) => e.status === 'reading').sort(
      (a, b) => byDateDesc('started_on')(a, b) || byDateDesc('updated_at')(a, b),
    ),
    want: pick((e) => e.status === 'want').sort(byDateDesc('added_at')),
    readThisYear: pick((e) => e.status === 'read' && e.finished_on && yearOf(e.finished_on) === year).sort(
      byDateDesc('finished_on'),
    ),
    dnf: pick((e) => e.status === 'dnf').sort((a, b) => byDateDesc('finished_on')(a, b) || byDateDesc('updated_at')(a, b)),
    earlier: pick((e) => e.status === 'read' && (!e.finished_on || yearOf(e.finished_on) !== year)).sort(
      byDateDesc('finished_on'),
    ),
  }
}

// The numbers behind "Your year in books": books read that year (with a
// date), per month, per genre, and where they came from. A book borrowed
// here counts as borrowed even if it's also on your own shelf.
export function readingStats(entries, booksById, year) {
  const read = [...entries].filter((e) => e.status === 'read' && e.finished_on && yearOf(e.finished_on) === year)
  const perMonth = Array(12).fill(0)
  const genres = new Map()
  const sources = { borrowed: 0, own: 0, elsewhere: 0 }
  for (const e of read) {
    perMonth[monthOf(e.finished_on)] += 1
    const genre = booksById.get(e.book_id)?.genre ?? 'Other'
    genres.set(genre, (genres.get(genre) ?? 0) + 1)
    if (e.borrowed_here) sources.borrowed += 1
    else if (e.own_shelf) sources.own += 1
    else sources.elsewhere += 1
  }
  const byGenre = [...genres]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre))
  return { total: read.length, perMonth, byGenre, sources }
}

// Which year "Your year in books" opens on: this year, unless nothing is
// finished yet this year and last year has books (early January).
export function defaultStatsYear(year, thisYearTotal, lastYearTotal) {
  return thisYearTotal === 0 && lastYearTotal > 0 ? year - 1 : year
}

// The "Per month" chart puts last year and this year side by side, older on
// the left (Asad, 3 Dec). A year with no finished books is left out, so a
// new member doesn't see a row of empty bars, and in January the chart
// shows only last year until the first book of the new year is finished.
// Both years share one scale, so the bars compare fairly.
export function monthComparison(year, thisYearPerMonth, lastYearPerMonth) {
  const years = [
    { year: year - 1, perMonth: lastYearPerMonth, last: true },
    { year, perMonth: thisYearPerMonth, last: false },
  ].filter((y) => y.perMonth.some((n) => n > 0))
  const most = Math.max(1, ...years.flatMap((y) => y.perMonth))
  return { years, most }
}

// Next year's goal can be set from 1 December (Asad, 2 Dec).
export function nextGoalOpen(date = new Date()) {
  return date.getMonth() === 11
}

// Progress towards a goal, as a whole percentage (at most 100).
export function goalProgress(done, goal) {
  if (!goal) return 0
  return Math.min(100, Math.round((done / goal) * 100))
}

// Where a book on your Want to read list is: on someone's shelf here, on
// several, on your own, or nowhere yet.
export function shelfLine(rows, memberId, ownerName) {
  const others = rows.filter((r) => r.owner_id !== memberId)
  if (others.length === 1) return `On ${ownerName(others[0].owner_id)}'s shelf`
  if (others.length > 1) return `On ${others.length} shelves`
  if (rows.length > 0) return 'On your own shelf'
  return 'Not on a shelf here yet'
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
