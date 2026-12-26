// Pomade — T-068: whether the window has the focus, for what counts as seen (docs/contracts/ipc-app.md
// `windowFocused`). Asked of the window, not of a document: `document.hasFocus()` changes without an event
// in Pomade's own document while an app's frame holds the keyboard.

export interface FocusWindow {
  on(event: 'focus' | 'blur', listener: () => void): unknown
}

/** Follow `win` from its creation; `changed` hears each change. Returns whether it has the focus now.
 *  `focused`: what it starts as — true for the window of a test run, which never takes the focus: a spec
 *  that means it to be away emits `blur` on it. */
export function followWindowFocused(
  win: FocusWindow,
  { focused, changed }: { focused: boolean; changed: (focused: boolean) => void }
): () => boolean {
  let now = focused
  const set = (next: boolean): void => {
    if (next === now) return
    now = next
    changed(next)
  }
  win.on('focus', () => set(true))
  win.on('blur', () => set(false))
  return () => now
}
