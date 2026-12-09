/**
 * Bridge between the write surfaces and the guest sheet.
 *
 * `useRequireAuth` lives in `state/session`, which must not import a component
 * (the dialog), and the dialog must not be opened by a component that can be
 * unmounted. A tiny listener list keeps the dependency one-way and keeps
 * `state/session` free of React context lookups: whoever needs an account calls
 * `openGuestAccountSheet()`, and `<GuestSignupDialog>` — mounted once in the
 * shell — subscribes and opens itself.
 *
 * Nothing here is guest-specific state: the caller decides *when*; the dialog
 * decides how that is explained.
 */

type Listener = () => void

const listeners = new Set<Listener>()

/** Ask the shell to explain why a guest cannot do this, and offer a way out. */
export function openGuestAccountSheet() {
  for (const listener of listeners) listener()
}

/** @returns an unsubscribe function. */
export function onGuestAccountSheetRequested(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
