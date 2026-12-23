// Pomade — T-415: whether the person can see an app frame (docs/HOST-API.md §4 "Visibility"): no hidden
// ancestor — an inactive tab's pane, a panel not shown, the columns behind an app's screen, a screen not
// in front — and the window itself visible (main: not minimized, not fully covered). What hides a frame
// is always a class, a style or `hidden` on one of its ancestors, so those are watched; a frame never
// changes parents (that would load it again).

let windowVisible = true
const windowListeners = new Set<() => void>()

/** Follow the window's visibility from main. Returns the stop function; mounted once, in `App`. */
export function startWindowVisible(): () => void {
  let told = false
  const set = (visible: boolean): void => {
    if (visible === windowVisible) return
    windowVisible = visible
    for (const listener of [...windowListeners]) listener()
  }
  const off = window.pomade.app.onWindowVisible((visible) => {
    told = true
    set(visible)
  })
  // A change that came while the answer was on its way is the later word.
  void window.pomade.app.windowVisible().then((visible) => {
    if (!told) set(visible)
  })
  return off
}

/** Whether the frame is on screen in Pomade's window, wherever the window is. */
export function isFrameShown(iframe: HTMLIFrameElement): boolean {
  return iframe.isConnected && iframe.checkVisibility({ visibilityProperty: true })
}

/** Whether the person can see the frame now. */
export function isFrameVisible(iframe: HTMLIFrameElement): boolean {
  return windowVisible && isFrameShown(iframe)
}

/** Call `changed` on each change of `isFrameVisible(iframe)` from now on; returns the stop function. */
export function watchFrameVisible(iframe: HTMLIFrameElement, changed: (visible: boolean) => void): () => void {
  let last = isFrameVisible(iframe)
  const look = (): void => {
    const now = isFrameVisible(iframe)
    if (now === last) return
    last = now
    changed(now)
  }
  const observer = new MutationObserver(look)
  for (let el = iframe.parentElement; el; el = el.parentElement) {
    observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
  }
  windowListeners.add(look)
  return () => {
    observer.disconnect()
    windowListeners.delete(look)
  }
}
