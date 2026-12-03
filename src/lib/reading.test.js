import { describe, expect, it } from 'vitest'
import {
  defaultStatsYear,
  goalProgress,
  groupReading,
  monthComparison,
  needsDate,
  nextGoalOpen,
  readingStats,
  shelfLine,
  statusLabel,
} from './reading'

const entry = (book_id, status, more = {}) => ({ book_id, status, ...more })

describe('statuses', () => {
  it('has a label for each of the four', () => {
    expect(['want', 'reading', 'read', 'dnf'].map(statusLabel)).toEqual([
      'Want to read',
      'Reading',
      'Read',
      "Didn't finish",
    ])
  })
  it('asks for a date only for Read and Didn\'t finish', () => {
    expect(['want', 'reading', 'read', 'dnf'].map(needsDate)).toEqual([false, false, true, true])
  })
})

describe('groupReading', () => {
  const entries = [
    entry(1, 'want', { added_at: '2026-11-01T10:00:00Z' }),
    entry(2, 'want', { added_at: '2026-11-20T10:00:00Z' }),
    entry(3, 'reading', { started_on: '2026-11-02' }),
    entry(4, 'reading', { started_on: '2026-11-25', question_loan_id: 9, question_returned_on: '2026-11-30' }),
    entry(5, 'read', { finished_on: '2026-03-01' }),
    entry(6, 'read', { finished_on: '2026-10-01' }),
    entry(7, 'read', { finished_on: '2025-12-31' }),
    entry(8, 'read', { finished_on: null }),
    entry(9, 'dnf', { finished_on: '2026-06-01' }),
  ]
  const g = groupReading(entries, 2026)

  it('puts newest first in each list', () => {
    expect(g.want.map((e) => e.book_id)).toEqual([2, 1])
    expect(g.reading.map((e) => e.book_id)).toEqual([4, 3])
    expect(g.readThisYear.map((e) => e.book_id)).toEqual([6, 5])
  })
  it('keeps earlier years and undated reads apart from this year', () => {
    expect(g.earlier.map((e) => e.book_id)).toEqual([7, 8])
  })
  it('lists the returned books waiting for "Did you finish it?"', () => {
    expect(g.questions.map((e) => e.book_id)).toEqual([4])
  })
  it('keeps Didn\'t finish on its own', () => {
    expect(g.dnf.map((e) => e.book_id)).toEqual([9])
  })
})

describe('readingStats', () => {
  const books = new Map([
    [1, { genre: 'Fantasy' }],
    [2, { genre: 'Fantasy' }],
    [3, { genre: 'History' }],
  ])
  const entries = [
    entry(1, 'read', { finished_on: '2026-01-10', borrowed_here: true, own_shelf: true }),
    entry(2, 'read', { finished_on: '2026-01-20', own_shelf: true }),
    entry(3, 'read', { finished_on: '2026-05-02' }),
    entry(4, 'read', { finished_on: '2025-05-02', borrowed_here: true }),
    entry(5, 'read', { finished_on: null }),
    entry(6, 'dnf', { finished_on: '2026-02-01' }),
    entry(7, 'reading'),
  ]
  const s = readingStats(entries, books, 2026)

  it('counts only books read this year with a date', () => {
    expect(s.total).toBe(3)
  })
  it('counts per month', () => {
    expect(s.perMonth.slice(0, 6)).toEqual([2, 0, 0, 0, 1, 0])
  })
  it('counts per genre, biggest first', () => {
    expect(s.byGenre).toEqual([
      { genre: 'Fantasy', count: 2 },
      { genre: 'History', count: 1 },
    ])
  })
  it('borrowed here wins over your own shelf', () => {
    expect(s.sources).toEqual({ borrowed: 1, own: 1, elsewhere: 1 })
  })
})

describe('goalProgress', () => {
  it('is a whole percentage, at most 100', () => {
    expect(goalProgress(7, 20)).toBe(35)
    expect(goalProgress(25, 20)).toBe(100)
    expect(goalProgress(3, null)).toBe(0)
  })
})

describe('shelfLine', () => {
  const name = (id) => ({ mira: 'Mira', jonas: 'Jonas' })[id]
  it('names the one shelf, or counts several', () => {
    expect(shelfLine([{ owner_id: 'mira' }], 'me', name)).toBe("On Mira's shelf")
    expect(shelfLine([{ owner_id: 'mira' }, { owner_id: 'jonas' }, { owner_id: 'me' }], 'me', name)).toBe('On 2 shelves')
  })
  it('knows your own shelf, and no shelf at all', () => {
    expect(shelfLine([{ owner_id: 'me' }], 'me', name)).toBe('On your own shelf')
    expect(shelfLine([], 'me', name)).toBe('Not on a shelf here yet')
  })
})

describe('defaultStatsYear', () => {
  it('opens on this year once a book is finished', () => {
    expect(defaultStatsYear(2027, 1, 30)).toBe(2027)
  })
  it('opens on last year until then', () => {
    expect(defaultStatsYear(2027, 0, 30)).toBe(2026)
  })
  it('stays on this year when neither has books', () => {
    expect(defaultStatsYear(2027, 0, 0)).toBe(2027)
  })
})

describe('monthComparison', () => {
  const months = (...filled) => {
    const perMonth = Array(12).fill(0)
    for (const [month, n] of filled) perMonth[month] = n
    return perMonth
  }

  it('shows last year on the left and this year on the right', () => {
    const { years } = monthComparison(2026, months([0, 2]), months([5, 1]))
    expect(years.map((y) => y.year)).toEqual([2025, 2026])
    expect(years.map((y) => y.last)).toEqual([true, false])
  })
  it('scales both years to the busiest month of either', () => {
    expect(monthComparison(2026, months([0, 2]), months([5, 4])).most).toBe(4)
    expect(monthComparison(2026, months([0, 7]), months([5, 4])).most).toBe(7)
  })
  it('leaves out last year when it has no books', () => {
    const { years } = monthComparison(2026, months([0, 2]), months())
    expect(years.map((y) => y.year)).toEqual([2026])
  })
  it('shows only last year in January, before a book is finished', () => {
    const { years } = monthComparison(2027, months(), months([3, 1]))
    expect(years.map((y) => y.year)).toEqual([2026])
  })
  it('never divides by zero', () => {
    expect(monthComparison(2026, months(), months())).toEqual({ years: [], most: 1 })
  })
})

describe('nextGoalOpen', () => {
  it('is open in December only', () => {
    expect(nextGoalOpen(new Date(2026, 11, 1))).toBe(true)
    expect(nextGoalOpen(new Date(2026, 11, 31, 23, 59))).toBe(true)
    expect(nextGoalOpen(new Date(2026, 10, 30, 23, 59))).toBe(false)
    expect(nextGoalOpen(new Date(2027, 0, 1))).toBe(false)
  })
})
