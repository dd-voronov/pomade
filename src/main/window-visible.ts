// Pomade — T-415: whether the window can be seen, for an app frame's `visible` (docs/HOST-API.md §4
// "Visibility"). Not minimized, and not hidden: Electron says `hide` / `show` on macOS as the window's
// occlusion changes too — fully covered by other windows, on another Space, the screen locked or asleep.

export interface VisibilityWindow {
  on(event: 'hide' | 'show' | 'minimize' | 'restore', listener: () => void): unknown
}

/** Follow `win` from its creation; `changed` hears each change. Returns whether it can be seen now.
 *  `occlusion: false` leaves `hide` / `show` out: the transparent, parked window of a test run is
 *  hidden to macOS all along. */
export function followWindowVisible(
  win: VisibilityWindow,
  { occlusion, changed }: { occlusion: boolean; changed: (visible: boolean) => void }
): () => boolean {
  let minimized = false
  let hidden = false
  const visible = (): boolean => !minimized && !hidden
  const on = (event: 'hide' | 'show' | 'minimize' | 'restore', apply: () => void): void => {
    win.on(event, () => {
      const before = visible()
      apply()
      if (visible() !== before) changed(visible())
    })
  }
  on('minimize', () => (minimized = true))
  on('restore', () => (minimized = false))
  if (occlusion) {
    on('hide', () => (hidden = true))
    on('show', () => (hidden = false))
  }
  return visible
}
