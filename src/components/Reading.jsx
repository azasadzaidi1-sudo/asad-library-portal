import { useCallback, useEffect, useMemo, useState } from 'react'
import { countBy, filterBooks, formatDate, LANGUAGE_NAMES } from '../lib/catalogue'
import { localDate } from '../lib/desk'
import { addToReading, answerFinishQuestion, setReading, setReadingGoal } from '../lib/library'
import { findAwards, findInCatalogue, isbnFrom, searchOpenLibrary } from '../lib/openLibrary'
import {
  defaultStatsYear,
  goalProgress,
  groupReading,
  monthComparison,
  MONTHS,
  needsDate,
  nextGoalOpen,
  READING_STATUSES,
  readingStats,
  shelfLine,
  statusLabel,
} from '../lib/reading'
import { Picked } from './AddBook'
import BarcodeScanner, { canScanBarcodes } from './BarcodeScanner'
import Cover from './Cover'
import Field from './Field'

const WANT_SHOWN = 20 // the rest of Want to read behind "Show all"

// The Reading page: your own reading list (Want to read, Reading, Read,
// Didn't finish), your goal for the year and your year in books. Only you
// can see it. #reading/add finds a book to put on it.
export default function Reading({ library, adding, onOpenBook }) {
  const [message, setMessage] = useState('')

  if (adding) {
    return (
      <ReadingAdd library={library} onOpenBook={onOpenBook}
        onDone={(text) => {
          setMessage(text)
          window.location.hash = 'reading'
        }} />
    )
  }
  return <ReadingList library={library} message={message} onOpenBook={onOpenBook} />
}

function ReadingList({ library, message, onOpenBook }) {
  const year = new Date().getFullYear()
  const entries = useMemo(() => [...library.reading.values()], [library.reading])
  const groups = useMemo(() => groupReading(entries, year), [entries, year])
  const stats = useMemo(() => readingStats(entries, library.booksById, year), [entries, library.booksById, year])
  const lastYearStats = useMemo(
    () => readingStats(entries, library.booksById, year - 1),
    [entries, library.booksById, year],
  )
  const statsYear = defaultStatsYear(year, stats.total, lastYearStats.total)
  const months = useMemo(
    () => monthComparison(year, stats.perMonth, lastYearStats.perMonth),
    [year, stats.perMonth, lastYearStats.perMonth],
  )
  const goal = library.goals.get(year) ?? null
  const [showAllWant, setShowAllWant] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
      await library.refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const row = (entry, detail, actions = null) => {
    const book = library.booksById.get(entry.book_id)
    if (!book) return null
    return (
      <ReadingRow key={entry.book_id} book={book} onOpen={() => onOpenBook(book.id)}>
        <p>{detail}</p>
        {actions}
      </ReadingRow>
    )
  }
  const finished = (e, word) => (e.finished_on ? `${word} ${formatDate(e.finished_on)}` : `${word}, date not saved`)
  const want = showAllWant ? groups.want : groups.want.slice(0, WANT_SHOWN)

  return (
    <div className="reading">
      <h1 className="page-title">Reading</h1>
      <p className="page-lede">
        Your own reading list: what you want to read, what you're reading and what you've read, from the shelves
        here or anywhere else. Only you can see it.
      </p>
      {message && <p className="add-done" role="status">{message}</p>}
      <p className="reading-add">
        <a className="button" href="#reading/add">Add a book</a>
      </p>

      <Goal year={year} goal={goal} done={stats.total} onSaved={library.refresh} />
      {nextGoalOpen() && (
        <Goal year={year + 1} goal={library.goals.get(year + 1) ?? null} ahead onSaved={library.refresh} />
      )}

      {groups.questions.map((entry) => {
        const book = library.booksById.get(entry.book_id)
        if (!book) return null
        return (
          <section key={entry.book_id} className="reading-question" aria-label={`Did you finish ${book.title}?`}>
            <p>
              You gave back <em>{book.title}</em> on {formatDate(entry.question_returned_on)}. Did you finish it?
            </p>
            <div className="row-buttons">
              <button type="button" className="button" disabled={busy}
                onClick={() => run(() => answerFinishQuestion(entry.book_id, 'read'))}>Yes, I finished it</button>
              <button type="button" className="button button-quiet" disabled={busy}
                onClick={() => run(() => answerFinishQuestion(entry.book_id, 'dnf'))}>No, I stopped</button>
              <button type="button" className="link-button" disabled={busy}
                onClick={() => run(() => answerFinishQuestion(entry.book_id, 'still'))}>Still reading it</button>
            </div>
          </section>
        )
      })}
      {error && <p className="form-error" role="alert">{error}</p>}

      <section className="shelf" aria-labelledby="reading-now-title">
        <h2 id="reading-now-title" className="shelf-title">Reading <Count n={groups.reading.length} /></h2>
        {groups.reading.length === 0 && (
          <p className="shelf-empty">Nothing on the go. A book you borrow here moves to Reading when you pick it up.</p>
        )}
        {groups.reading.map((e) =>
          row(e, e.started_on ? `Since ${formatDate(e.started_on)}` : 'Reading',
            <div className="row-buttons">
              <button type="button" className="button button-quiet" disabled={busy}
                onClick={() => run(() => setReading(e.book_id, 'read', localDate()))}>Finished it</button>
            </div>),
        )}
      </section>

      <section className="shelf" aria-labelledby="read-title">
        <h2 id="read-title" className="shelf-title">Read in {year} <Count n={groups.readThisYear.length} /></h2>
        {groups.readThisYear.length === 0 && <p className="shelf-empty">Nothing finished yet this year.</p>}
        {groups.readThisYear.map((e) => row(e, finished(e, 'Finished')))}
      </section>

      <section className="shelf" aria-labelledby="want-title">
        <h2 id="want-title" className="shelf-title">Want to read <Count n={groups.want.length} /></h2>
        {groups.want.length === 0 && (
          <p className="shelf-empty">
            Nothing yet. Open a book in the catalogue and set "Your reading list" to Want to read, or add any other
            book here.
          </p>
        )}
        {want.map((e) =>
          row(e, shelfLine(library.availability.get(e.book_id) ?? [], library.memberId, library.ownerName)),
        )}
        {groups.want.length > WANT_SHOWN && (
          <button type="button" className="link-button reading-more" onClick={() => setShowAllWant(!showAllWant)}>
            {showAllWant ? 'Show fewer' : `Show all ${groups.want.length}`}
          </button>
        )}
      </section>

      {groups.dnf.length > 0 && (
        <section className="shelf" aria-labelledby="dnf-title">
          <h2 id="dnf-title" className="shelf-title">Didn't finish <Count n={groups.dnf.length} /></h2>
          {groups.dnf.map((e) => row(e, finished(e, 'Stopped')))}
        </section>
      )}

      {groups.earlier.length > 0 && (
        <details className="shelf reading-earlier">
          <summary className="shelf-title">Read before {year}, or without a date <Count n={groups.earlier.length} /></summary>
          {groups.earlier.map((e) => row(e, finished(e, 'Finished')))}
        </details>
      )}

      {(stats.total > 0 || lastYearStats.total > 0) && (
        <YearInBooks year={statsYear} months={months}
          stats={statsYear === year ? stats : lastYearStats} goal={library.goals.get(statsYear) ?? null} />
      )}
    </div>
  )
}

function Count({ n }) {
  return <span className="count">{n}</span>
}

function ReadingRow({ book, onOpen, children }) {
  return (
    <article className="book-row">
      <Cover book={book} className="row-cover" />
      <div className="book-row-text">
        <h3 className="row-title">
          <button type="button" className="link-button" aria-haspopup="dialog" onClick={onOpen}>
            {book.title}
          </button>
        </h3>
        <p className="card-author">{book.author}</p>
        <div className="row-detail">{children}</div>
      </div>
    </article>
  )
}

// This year's goal, with progress; or a way to set one.
function Goal({ year, goal, done = 0, ahead = false, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(goal ? String(goal) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(books) {
    setBusy(true)
    setError('')
    try {
      await setReadingGoal(year, books)
      await onSaved()
      setEditing(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <form className={`reading-goal${ahead ? ' reading-goal-ahead' : ''}`} onSubmit={(e) => {
        e.preventDefault()
        const books = Number(value)
        if (!Number.isInteger(books) || books < 1 || books > 500) {
          setError('Enter a number of books between 1 and 500.')
          return
        }
        save(books)
      }}>
        <Field label={`How many books do you want to read in ${year}?`} error={error}>
          <input inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div className="form-actions">
          <button type="submit" className="button" disabled={busy}>Save goal</button>
          {goal && (
            <button type="button" className="button button-quiet" disabled={busy} onClick={() => save(null)}>
              Remove goal
            </button>
          )}
          <button type="button" className="link-button" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form>
    )
  }

  if (!goal) {
    return (
      <p className={`reading-goal reading-goal-none${ahead ? ' reading-goal-ahead' : ''}`}>
        <button type="button" className="link-button" onClick={() => setEditing(true)}>
          Set a reading goal for {year}
        </button>
      </p>
    )
  }

  if (ahead) {
    return (
      <p className="reading-goal reading-goal-none reading-goal-ahead">
        Your {year} goal: {goal} {goal === 1 ? 'book' : 'books'}.{' '}
        <button type="button" className="link-button" onClick={() => {
          setValue(String(goal))
          setEditing(true)
        }}>Change</button>
      </p>
    )
  }

  const percent = goalProgress(done, goal)
  return (
    <section className="reading-goal" aria-labelledby="goal-title">
      <h2 id="goal-title" className="goal-title">{year} goal</h2>
      <p className="goal-line">
        <strong>{done}</strong> of {goal} {goal === 1 ? 'book' : 'books'}
        {done >= goal && ': goal reached'}
      </p>
      <div className="goal-bar" role="progressbar" aria-valuemin={0} aria-valuemax={goal}
        aria-valuenow={Math.min(done, goal)} aria-label={`${done} of ${goal} books read`}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <button type="button" className="link-button" onClick={() => {
        setValue(String(goal))
        setEditing(true)
      }}>Change goal</button>
    </section>
  )
}

// "Your 2026 in books": the total, by genre and where the books came from are
// for this year (last year in January, until the first book of the new year
// is finished); the month chart puts last year and this year side by side,
// with no switch between them (Asad, 3 Dec).
function YearInBooks({ year, months, stats, goal }) {
  return (
    <section className="shelf reading-stats" aria-labelledby="year-title">
      <h2 id="year-title" className="shelf-title">Your {year} in books</h2>
      <YearNumbers stats={stats} goal={goal} months={months} />
    </section>
  )
}

function YearNumbers({ stats, goal, months }) {
  const topGenre = stats.byGenre[0]?.count ?? 1
  const { borrowed, own, elsewhere } = stats.sources
  return (
    <>
      <p>
        {stats.total} {stats.total === 1 ? 'book' : 'books'} read{goal ? `, of your goal of ${goal}` : ''}.
      </p>

      <h3 className="panel-heading">Per month</h3>
      <MonthBars months={months} />

      <h3 className="panel-heading">By genre</h3>
      <ul className="genre-bars">
        {stats.byGenre.slice(0, 6).map((g) => (
          <li key={g.genre}>
            <span className="genre-name">{g.genre}</span>
            <span className="genre-bar" aria-hidden="true">
              <span style={{ width: `${(g.count / topGenre) * 100}%` }} />
            </span>
            <span className="genre-count">{g.count}</span>
          </li>
        ))}
      </ul>

      <h3 className="panel-heading">Where they came from</h3>
      <ul className="source-list">
        <li><strong>{borrowed}</strong> borrowed on The Common Shelf</li>
        <li><strong>{own}</strong> from your own shelf</li>
        <li><strong>{elsewhere}</strong> from elsewhere</li>
      </ul>
    </>
  )
}

// Per month: last year (faded tan) and this year (green) side by side, with
// the count above each bar (Asad, 3 Dec). With only one year to show, there's
// nothing to tell apart: no key, and the bars stay green like the rest of
// the section (in January that one year is last year).
function MonthBars({ months }) {
  const { years, most } = months
  const paired = years.length > 1
  const height = (n) => `${n === 0 ? 0.15 : Math.max((n / most) * 5, 0.4)}rem`
  return (
    <>
      {paired && (
        <p className="month-key" aria-hidden="true">
          {years.map((y) => (
            <span key={y.year}>
              <span className={`month-swatch${y.last ? ' month-last' : ''}`} />
              {y.year}
            </span>
          ))}
        </p>
      )}
      <ol className={`month-bars${paired ? ' month-bars-paired' : ''}`}>
        {MONTHS.map((month, i) => (
          <li key={month}>
            <span className="month-pair" aria-hidden="true">
              {years.map((y) => {
                const n = y.perMonth[i]
                return (
                  <span key={y.year} className="month-column">
                    <span className="month-count">{n > 0 ? n : ''}</span>
                    <span className={`month-bar${paired && y.last ? ' month-last' : ''}${n === 0 ? ' month-bar-empty' : ''}`}
                      style={{ height: height(n) }} />
                  </span>
                )
              })}
            </span>
            <span className="month-label" aria-hidden="true">{month[0]}</span>
            <span className="visually-hidden">
              {month}: {years.map((y) => `${y.perMonth[i]} in ${y.year}`).join(', ')}
            </span>
          </li>
        ))}
      </ol>
    </>
  )
}

// Status, plus the date for Read and Didn't finish (empty = don't know).
function StatusFields({ status, setStatus, date, setDate }) {
  return (
    <>
      <Field label="On your list as">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          {READING_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </Field>
      {needsDate(status) && (
        <Field label={status === 'read' ? 'Finished on' : 'Stopped on'} hint="Leave it empty if you don't remember.">
          <input type="date" value={date} max={localDate()} onChange={(e) => setDate(e.target.value)} />
        </Field>
      )}
    </>
  )
}

// Find a book for your reading list: one in the library already (on a
// shelf here, or on your list), or any book from Open Library or typed in
// by hand. Search or scan, like Add book.
function ReadingAdd({ library, onDone, onOpenBook }) {
  const { books, availability } = library
  const [query, setQuery] = useState('')
  const [scanning, setScanning] = useState(false)
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState(null)
  const [picked, setPicked] = useState(null)
  const [error, setError] = useState('')
  const genres = useMemo(() => countBy(books ?? [], (b) => [b.genre]).map((g) => g.value), [books])

  const search = useCallback(
    async (text) => {
      const q = text.trim()
      if (!q) {
        setError('Type a title, an author or an ISBN first.')
        return
      }
      setSearching(true)
      setError('')
      setPicked(null)
      try {
        const found = await searchOpenLibrary(q)
        // One list (Asad, 2 Dec). A book that's already in the library is
        // shown once, as the library's book, so it keeps its place on your
        // list and its copies; books on a shelf here come first.
        const list = []
        const seen = new Set()
        const addLibraryBook = (book) => {
          if (seen.has(book.id)) return
          seen.add(book.id)
          list.push({ key: `book-${book.id}`, kind: 'library', book })
        }
        if (!isbnFrom(q)) {
          for (const b of filterBooks(books, { query: q }).slice(0, 5)) addLibraryBook(b)
        }
        for (const r of found) {
          const match = findInCatalogue(books, r)
          if (match) addLibraryBook(match)
          else list.push({ key: `ol-${r.workKey ?? r.title}`, kind: 'new', book: r })
        }
        const onShelf = (item) =>
          item.kind === 'library' && (availability.get(item.book.id) ?? []).length > 0
        setResults([...list.filter(onShelf), ...list.filter((item) => !onShelf(item))])
      } catch (e) {
        setError(e.message)
      } finally {
        setSearching(false)
      }
    },
    [books, availability],
  )

  const onIsbn = useCallback(
    (isbn) => {
      setScanning(false)
      setQuery(isbn)
      search(isbn)
    },
    [search],
  )

  async function finish(bookId, title, status) {
    await library.refresh()
    onDone(`${title} is on your reading list as ${statusLabel(status)}.`)
  }

  return (
    <div className="add-book reading-add-page">
      <h1 className="page-title">Add to your reading list</h1>
      <p className="page-lede">
        Any book: one on a shelf here, or one from anywhere else. Only you see your list.{' '}
        <a className="link-button" href="#reading">Back to your reading list</a>
      </p>

      {!picked && (
        <form className="add-search" onSubmit={(event) => {
          event.preventDefault()
          search(query)
        }}>
          <label>
            Title, author or ISBN
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" />
          </label>
          <div className="form-actions">
            <button type="submit" className="button" disabled={searching}>{searching ? 'Searching…' : 'Search'}</button>
            {canScanBarcodes() && (
              <button type="button" className="button button-quiet" onClick={() => setScanning(true)}>Scan barcode</button>
            )}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </form>
      )}

      {scanning && <BarcodeScanner onIsbn={onIsbn} onClose={() => setScanning(false)} />}

      {picked?.kind === 'library' && (
        <KnownBookForm book={picked.book} entry={library.reading.get(picked.book.id)}
          onBack={() => setPicked(null)} onOpenBook={onOpenBook} onDone={finish} />
      )}
      {(picked?.kind === 'new' || picked?.kind === 'manual') && (
        <NewBookForm found={picked.book} genres={genres} onBack={() => setPicked(null)} onDone={finish} />
      )}

      {!picked && results && (
        <div className="add-results">
          {results.length > 0 ? (
            <ul className="result-list" aria-label="Search results">
              {results.map((item) => {
                if (item.kind === 'new') {
                  const r = item.book
                  return (
                    <SearchResult key={item.key} cover={r.coverId} title={r.title}
                      byline={[r.author, r.year].filter(Boolean).join(', ')}
                      action="Add to my list" onPick={() => setPicked(item)} />
                  )
                }
                const book = item.book
                const entry = library.reading.get(book.id)
                return (
                  <SearchResult key={item.key} cover={book.cover_id} title={book.title}
                    byline={[book.author, book.year_published].filter(Boolean).join(', ')}
                    here={(availability.get(book.id) ?? []).length > 0}
                    onList={entry ? `On your list as ${statusLabel(entry.status)}` : null}
                    action={entry ? 'Change' : 'Add to my list'} onPick={() => setPicked(item)} />
                )
              })}
            </ul>
          ) : (
            <p className="shelf-empty">Nothing found. Try fewer words, or the ISBN from the back of the book.</p>
          )}
          <p className="add-manual">
            Can't find it?{' '}
            <button type="button" className="link-button" onClick={() => setPicked({ kind: 'manual', book: null })}>
              Add it by hand
            </button>
          </p>
        </div>
      )}
    </div>
  )
}

// One search result: cover, title, author and year, and under them whether
// the book is on a shelf here and whether it's already on your list.
function SearchResult({ cover, title, byline, here = false, onList = null, action, onPick }) {
  return (
    <li className="result">
      <Cover book={{ cover_id: cover, title }} className="row-cover" />
      <div className="result-text">
        <p className="result-title">{title}</p>
        {byline && <p className="card-author">{byline}</p>}
        {here && <p className="result-here">On The Common Shelf</p>}
        {onList && <p className="result-detail">{onList}</p>}
        <button type="button" className="button button-quiet" onClick={onPick}>
          {action}
        </button>
      </div>
    </li>
  )
}

function KnownBookForm({ book, entry, onBack, onOpenBook, onDone }) {
  const [status, setStatus] = useState(entry?.status ?? 'want')
  const [date, setDate] = useState(needsDate(entry?.status) ? entry.finished_on ?? '' : localDate())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await setReading(book.id, status, needsDate(status) ? date || null : null)
      await onDone(book.id, book.title, status)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <form className="add-form" onSubmit={submit}>
      <Picked cover={book.cover_id} title={book.title} author={book.author} onBack={onBack} />
      {entry && <p className="dialog-note">It's on your list as {statusLabel(entry.status)}.</p>}
      <StatusFields status={status} setStatus={setStatus} date={date} setDate={setDate} />
      <div className="form-actions">
        <button type="submit" className="button" disabled={busy}>{entry ? 'Save' : 'Add to my list'}</button>
        <button type="button" className="link-button" onClick={() => onOpenBook(book.id)}>Open the book</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  )
}

function NewBookForm({ found, genres, onBack, onDone }) {
  const manual = !found
  const [title, setTitle] = useState(found?.title ?? '')
  const [author, setAuthor] = useState(found?.author ?? '')
  const [year, setYear] = useState(found?.year ? String(found.year) : '')
  const [genre, setGenre] = useState('')
  const [language, setLanguage] = useState(found?.language ?? 'en')
  const [status, setStatus] = useState('want')
  const [date, setDate] = useState(localDate())
  const [awards, setAwards] = useState(found?.workKey ? null : [])
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')

  // Prizes from Wikidata, as for Add book, so the title is ready for the
  // catalogue if it ever lands on a shelf here.
  const workKey = found?.workKey
  useEffect(() => {
    let current = true
    if (workKey) findAwards(workKey).then((list) => current && setAwards(list))
    return () => {
      current = false
    }
  }, [workKey])

  async function submit(event) {
    event.preventDefault()
    const problems = {}
    if (!title.trim()) problems.title = 'Enter the title.'
    if (!genre) problems.genre = 'Pick a genre.'
    if (year && !/^\d{1,4}$/.test(year.trim())) problems.year = 'Enter a year, like 2004.'
    setErrors(problems)
    if (Object.keys(problems).length) return

    setBusy(true)
    setError('')
    try {
      const book = {
        title: title.trim(),
        author: author.trim(),
        year: year ? Number(year) : null,
        genre,
        language,
        coverId: found?.coverId ?? null,
        workKey: found?.workKey ?? null,
        prizes: awards ?? [],
      }
      const bookId = await addToReading(book, status, needsDate(status) ? date || null : null)
      await onDone(bookId, book.title, status)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <form className="add-form" onSubmit={submit} noValidate>
      {manual ? (
        <>
          <div className="add-picked-head">
            <h2 className="shelf-title">Add a book by hand</h2>
            <button type="button" className="link-button" onClick={onBack}>Back to results</button>
          </div>
          <Field label="Title" error={errors.title}>
            <input value={title} onChange={(e) => { setTitle(e.target.value); setErrors({ ...errors, title: '' }) }} />
          </Field>
          <Field label="Author">
            <input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </Field>
          <Field label={<>First published <span className="optional">(year, optional)</span></>} error={errors.year}>
            <input inputMode="numeric" value={year} onChange={(e) => { setYear(e.target.value); setErrors({ ...errors, year: '' }) }} />
          </Field>
        </>
      ) : (
        <Picked cover={found.coverId} title={found.title}
          author={[found.author, found.year].filter(Boolean).join(', ')} onBack={onBack} />
      )}

      <p className="dialog-note">This book isn't in the library yet, so it needs a genre (it also counts in your stats).</p>
      <Field label="Genre" error={errors.genre}>
        <select value={genre} onChange={(e) => { setGenre(e.target.value); setErrors({ ...errors, genre: '' }) }}>
          <option value="">Choose a genre</option>
          {genres.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </Field>
      <Field label="Language">
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          {Object.entries(LANGUAGE_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Field>
      <StatusFields status={status} setStatus={setStatus} date={date} setDate={setDate} />

      <div className="form-actions">
        <button type="submit" className="button" disabled={busy}>Add to my list</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  )
}
