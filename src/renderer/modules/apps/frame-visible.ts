// Pomade — T-415: whether the person can see an app frame (docs/HOST-API.md §4 "Visibility") or the view of an
// agent's page (T-421): no hidden ancestor — an inactive tab's pane, a panel not shown, the columns behind an
// app's screen, a screen not in front — and the window itself visible (main: not minimized, not fully
// covered). What hides one is always a class, a style or `hidden` on one of its ancestors, so those are
// watched. A frame that gets other ancestors loads again.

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
export function isFrameShown(iframe: HTMLElement): boolean {
  return iframe.isConnected && iframe.checkVisibility({ visibilityProperty: true })
}

/** Whether the person can see the frame now. */
export function isFrameVisible(iframe: HTMLElement): boolean {
  return windowVisible && isFrameShown(iframe)
}

/** Call `changed` on each change of `isFrameVisible(iframe)` from now on; returns the stop function. */
export function watchFrameVisible(iframe: HTMLElement, changed: (visible: boolean) => void): () => void {
  let last = false
  let stopped = false
  const look = (): void => {
    const now = isFrameVisible(iframe)
    if (now === last) return
    last = now
    changed(now)
  }
  const observer = new MutationObserver(look)
  const observe = (): void => {
    observer.disconnect()
    for (let el = iframe.parentElement; el; el = el.parentElement) {
      observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
    }
  }
  // A pane's body joins the document at the end of the commit that mounts its frame (PaneHost).
  queueMicrotask(() => {
    if (stopped) return
    last = isFrameVisible(iframe)
    observe()
  })
  const loaded = (): void => {
    observe()
    look()
  }
  iframe.addEventListener('load', loaded)
  windowListeners.add(look)
  return () => {
    stopped = true
    iframe.removeEventListener('load', loaded)
    observer.disconnect()
    windowListeners.delete(look)
  }
}
