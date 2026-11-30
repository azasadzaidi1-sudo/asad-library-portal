import ConfirmButton from './ConfirmButton'

// "Block" on a pass holder's row on the lending desk, and on request cards.
// Blocked people are listed on the Account page, where they can be
// unblocked. (In the database this is "stop lending", status 'stopped'.)
export default function BlockButton({ name, busy, onBlock }) {
  return (
    <ConfirmButton label="Block" busy={busy} className="link-button"
      question={`Block ${name}? Any reservation they have with you is cancelled and they can't ask to borrow from you again; a book they have comes back as normal. You can unblock them from your account.`}
      confirmLabel="Block" onConfirm={onBlock} />
  )
}
