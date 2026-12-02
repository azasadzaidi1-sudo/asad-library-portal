import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useLibrary } from './lib/useLibrary'
import Login from './components/Login'
import Join from './components/Join'
import { joinCodeFromHash } from './lib/invites'
import CompleteProfile from './components/CompleteProfile'
import Header from './components/Header'
import Catalogue, { NO_FILTERS } from './components/Catalogue'
import BorrowingLists from './components/BorrowingLists'
import BookDialog from './components/BookDialog'
import LendingDesk from './components/LendingDesk'
import Libraries from './components/Libraries'
import AddBook from './components/AddBook'
import AcceptRules from './components/AcceptRules'
import Account from './components/Account'
import LegalPage from './components/LegalPage'
import Footer from './components/Footer'
import Messages from './components/Messages'
import Reading from './components/Reading'
import { MEMBER_COLUMNS, needsToAcceptRules } from './lib/legal'
import { ownShelfLine } from './lib/shelves'

// The app has four screens, chosen by who is visiting:
//   not signed in                 -> Login (or Join, when they came from an invitation link)
//   signed in, no name yet        -> CompleteProfile (first visit after an invite)
//   house rules not yet accepted  -> AcceptRules (once; new members accept on the Join page)
//   otherwise                     -> the library (catalogue, Borrowing lists, …)
export default function App() {
  // undefined = still checking, null = signed out, object = signed in
  const [session, setSession] = useState(undefined)
  // Arriving from an invitation link ("#join=…") shows the Join page instead of Login.
  const [joinCode, setJoinCode] = useState(() => joinCodeFromHash())

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, newSession) => setSession(newSession))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <p className="status-page">Opening the library…</p>
  if (!session) {
    if (joinCode) {
      return <Join code={joinCode} onSignIn={() => {
        window.history.replaceState(null, '', window.location.pathname)
        setJoinCode(null)
      }} />
    }
    return <Login />
  }
  return <MemberArea userId={session.user.id} email={session.user.email} />
}

function MemberArea({ userId, email }) {
  const [member, setMember] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase
      .from('members')
      .select(MEMBER_COLUMNS)
      .eq('id', userId)
      .single()
      .then(({ data, error }) => (error ? setError(error.message) : setMember(data)))
  }, [userId])

  if (error) {
    return (
      <p className="status-page" role="alert">
        Your member profile couldn't load: {error}. Refresh the page to try again.
      </p>
    )
  }
  if (!member) return <p className="status-page">Finding your library card…</p>
  if (!member.name) return <CompleteProfile member={member} onSaved={setMember} />
  if (needsToAcceptRules(member)) return <AcceptRules member={member} onAccepted={setMember} />
  return <Library member={member} email={email} />
}

// Which page to show comes from the end of the address (#libraries, #borrowing,
// #desk), so the browser's back button and bookmarks work without a routing library.
// One conversation is #messages/42; adding a book to your reading list is #reading/add.
const PAGES = ['catalogue', 'libraries', 'borrowing', 'reading', 'desk', 'messages', 'add-book', 'account', 'privacy', 'rules']
// Old addresses that still work: "My books" was renamed "Borrowing lists".
const OLD_PAGES = { 'my-books': 'borrowing' }

function readPage() {
  const [hash, param] = window.location.hash.slice(1).split('/')
  const page = OLD_PAGES[hash] ?? hash
  return PAGES.includes(page) ? { page, param: param ?? null } : { page: 'catalogue', param: null }
}

function usePage() {
  const [where, setWhere] = useState(readPage)
  useEffect(() => {
    const onChange = () => {
      setWhere(readPage())
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return where
}

function Library({ member, email }) {
  const library = useLibrary(member)
  const { page, param } = usePage()
  const [filters, setFilters] = useState(NO_FILTERS) // kept here so they survive a visit to another page
  const [openBookId, setOpenBookId] = useState(null)

  let content
  // Account, privacy notice and house rules work even if the catalogue didn't load.
  if (page === 'account') {
    const ownShelf = library.libraries.find((l) => l.is_me)
    const shelfLine = !library.books ? undefined : ownShelf ? ownShelfLine(ownShelf, library.restricted, member.id) : null
    content = <Account member={member} email={email} isLibrarian={library.isLibrarian} shelfLine={shelfLine} />
  } else if (page === 'privacy' || page === 'rules') {
    content = <LegalPage which={page} />
  } else if (library.error) {
    content = (
      <p className="status-page" role="alert">
        The library couldn't load: {library.error}. Refresh the page to try again.
      </p>
    )
  } else if (!library.books) {
    content = <p className="status-page">Opening the catalogue drawers…</p>
  } else if (page === 'desk' && library.isLibrarian) {
    content = <LendingDesk library={library} onOpenBook={setOpenBookId} />
  } else if (page === 'libraries') {
    content = (
      <Libraries library={library}
        onBrowse={(ownerId) => {
          setFilters({ ...NO_FILTERS, library: ownerId })
          window.location.hash = 'catalogue'
        }} />
    )
  } else if (page === 'add-book') {
    content = <AddBook library={library} onOpenBook={setOpenBookId} />
  } else if (page === 'messages') {
    content = <Messages library={library} member={member} threadId={param ? Number(param) : null} />
  } else if (page === 'borrowing') {
    content = <BorrowingLists library={library} onOpenBook={setOpenBookId} />
  } else if (page === 'reading') {
    content = <Reading library={library} adding={param === 'add'} onOpenBook={setOpenBookId} />
  } else {
    content = (
      <Catalogue library={library} filters={filters} setFilters={setFilters} onOpenBook={setOpenBookId} />
    )
  }

  return (
    <>
      <Header member={member} page={page} isLibrarian={library.isLibrarian} unread={library.unread} />
      <main className="catalogue">{content}</main>
      <Footer />
      {openBookId && library.booksById.has(openBookId) && (
        <BookDialog
          key={openBookId}
          book={library.booksById.get(openBookId)}
          library={library}
          member={member}
          onClose={() => setOpenBookId(null)}
        />
      )}
    </>
  )
}
