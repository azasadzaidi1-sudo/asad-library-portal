import { describe, expect, it } from 'vitest'
import {
  bookCountLine,
  borrowerLine,
  candidateLine,
  giveLabel,
  noteLabel,
  passDeclineText,
  passStanding,
  passTakenBackText,
} from './passes'

describe('bookCountLine', () => {
  it('counts books and copies like before', () => {
    expect(bookCountLine({ titles: 1, copies: 1 })).toBe('1 book')
    expect(bookCountLine({ titles: 35, copies: 40 })).toBe('35 books, 40 copies')
  })

  it('mentions Restricted books for pass holders', () => {
    expect(bookCountLine({ titles: 35, copies: 35, hidden_titles: 5 })).toBe('35 books, plus 5 for library pass holders')
  })

  it("doesn't make an all-Restricted shelf look empty", () => {
    expect(bookCountLine({ titles: 0, copies: 0, hidden_titles: 12 })).toBe('12 books, all for library pass holders')
  })
})

describe('passDeclineText', () => {
  it('is warm, and never says "you"', () => {
    const open = passDeclineText('Mira', true)
    const closed = passDeclineText('Mira', false)
    expect(open).toBe(
      "A library pass from Mira's shelf isn't on its way just yet. Mira's books can still be borrowed one request at a time.",
    )
    expect(closed).toBe(
      "A library pass from Mira's shelf isn't on its way just yet. There are plenty of other shelves to wander through in the meantime.",
    )
    for (const text of [open, closed]) expect(text).not.toMatch(/\byou(r)?\b/i)
  })
})

describe('passStanding', () => {
  const today = new Date('2026-11-24T12:00:00')
  const mira = { name: 'Mira', titles: 10 }

  it('describes each standing', () => {
    expect(passStanding({ ...mira, my_status: 'approved' }, today).canAsk).toBe(false)
    expect(passStanding({ ...mira, my_status: 'pending' }, today)).toMatchObject({ pending: true, canAsk: false })
    expect(passStanding({ ...mira, my_status: 'stopped' }, today).text).toBe('Not lending at the moment.')
    expect(passStanding({ ...mira, my_status: null }, today)).toEqual({
      text: "Mira OKs each request. With a library pass, you'd reserve without asking.",
      canAsk: true,
    })
    expect(passStanding({ name: 'Jonas', titles: 0, my_status: null }, today).text)
      .toBe("Jonas's shelf is open to library pass holders.")
  })

  it('says plainly when a pass was taken back, with no way to ask again', () => {
    expect(passStanding({ ...mira, my_status: 'taken_back' }, today)).toEqual({
      text: "Mira has taken back the library pass for this shelf. Mira's books can still be asked for one request at a time.",
      canAsk: false,
      takenBack: true,
    })
    expect(passTakenBackText('Jonas', false)).toBe('Jonas has taken back the library pass for this shelf.')
  })

  it('shows the warm note for a week after a "Not now"', () => {
    const declined = { ...mira, my_status: 'declined', decided_at: '2026-11-20T10:00:00Z', ask_again_on: '2027-02-20' }
    expect(passStanding(declined, today)).toMatchObject({ declined: true, canAsk: false })
  })

  it('then says when they can ask again', () => {
    const declined = { ...mira, my_status: 'declined', decided_at: '2026-11-01T10:00:00Z', ask_again_on: '2027-02-01' }
    expect(passStanding(declined, today).text).toBe("A pass from Mira's shelf can be asked for again from 1 February 2027.")
  })

  it('lets them ask once the wait is over or lifted', () => {
    const lifted = { ...mira, my_status: 'declined', decided_at: '2026-11-01T10:00:00Z', ask_again_on: null }
    expect(passStanding(lifted, today).canAsk).toBe(true)
  })
})

describe('noteLabel', () => {
  it('keeps the first-time prompt, then asks openly', () => {
    expect(noteLabel('Mira', true)).toBe('Remind Mira how you know each other')
    expect(noteLabel('Mira', false)).toBe('Anything Mira should know?')
  })
})

describe('borrowerLine', () => {
  const date = () => '3 Nov 2026'
  it('describes pass holders and blocked people', () => {
    expect(borrowerLine({ status: 'pass', since: 'x', hasBook: true }, date))
      .toBe('Library pass since 3 Nov 2026. Has one of your books.')
    expect(borrowerLine({ status: 'pass' }, date)).toBe('Library pass.')
    expect(borrowerLine({ status: 'stopped', since: 'x' }, date)).toBe('Blocked on 3 Nov 2026.')
    expect(borrowerLine({ status: 'stopped', hasBook: true }, date)).toBe('Blocked. Has one of your books.')
  })
})

describe('candidateLine', () => {
  it('says how someone in the search is connected to you', () => {
    expect(candidateLine({ invitedByMe: true })).toBe('Joined with your invitation.')
    expect(candidateLine({ hasShelf: true, loans: 1 })).toBe('Borrowed from you once · Has a shelf.')
    expect(candidateLine({ status: 'taken_back', loans: 3 })).toBe('You took back their pass · Borrowed from you 3 times.')
    expect(candidateLine({ status: 'pending' })).toBe('Asked for your pass.')
    expect(candidateLine({ status: 'declined' })).toBe('Asked for your pass before.')
  })

  it('falls back to a request, the only other way to know your shelf', () => {
    expect(candidateLine({ status: null, loans: 0 })).toBe('Asked to borrow from you.')
  })

  it('labels the button', () => {
    expect(giveLabel('taken_back')).toBe('Give the pass again')
    expect(giveLabel(null)).toBe('Give a library pass')
  })
})
