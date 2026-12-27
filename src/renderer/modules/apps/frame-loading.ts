// Pomade — T-441: an app frame that loads is not seen until its page has the theme (docs/HOST-API.md §5
// "Theme and design tokens"). A page paints before its script has met Pomade, in its own colours: a flash of
// white or of another theme. Until then the surface under the frame shows, which is the theme's already.
//
// When it is shown: a page whose `hello` promises `drawn`, on that message; one that promises nothing (an
// older kit), at its `hello`; and any page `WAIT_MS` after it has loaded or said hello, whichever came first —
// one that knows no Pomade or broke, or a frame in a hidden panel, which paints nothing to tell of.

const WAIT_MS = 2000

/** On the frame's element while it is not to be seen: AppPane.module.css. */
export const LOADING_ATTRIBUTE = 'data-loading'

/** What follows one frame's loading; each call may come again (a page reloads itself) and then does nothing. */
export interface FrameLoading {
  hello(willSayDrawn: boolean): void
  /** The page has painted in the theme, or has nothing to wait for. */
  shown(): void
  loaded(): void
  dispose(): void
}

export function startFrameLoading(iframe: Pick<HTMLElement, 'toggleAttribute'>): FrameLoading {
  let timer: ReturnType<typeof setTimeout> | undefined
  let heard = false
  const showLater = (): void => {
    timer ??= setTimeout(shown, WAIT_MS)
  }
  iframe.toggleAttribute(LOADING_ATTRIBUTE, true)
  function shown(): void {
    clearTimeout(timer)
    iframe.toggleAttribute(LOADING_ATTRIBUTE, false)
  }
  return {
    hello(willSayDrawn) {
      if (heard) return
      heard = true
      if (willSayDrawn) showLater()
      else shown()
    },
    shown,
    loaded: showLater,
    dispose: () => clearTimeout(timer)
  }
}
