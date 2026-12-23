// Pomade — T-425: a page out of sight never has the keyboard (docs/HOST-API.md §5 "Keyboard"): an app's frame,
// or the `<webview>` of a web or file page. A page keeps the keyboard when it is hidden, an app's page can take it
// at any time with `window.focus()`, and a frame hidden right after it was given the keyboard takes it a moment
// later, when its process answers. Chromium offers no way to refuse that, so Pomade takes the keyboard back: to
// what had it last, if that is in view, else to nothing.
//
// When Pomade looks: a page goes out of view, the focus moves within Pomade's document (`focusin`) or from it
// into a page (the window's `blur`). Focus moving from one page to another fires no event in Pomade's document,
// so between the window's `blur` and its `focus` it also looks every `LOOK_MS`.
//
// `document.activeElement` names the page that has the keyboard only while no `<iframe>` is the focused element of
// Pomade's document. `iframe.focus()` makes it that, and it stays the answer when another page takes the keyboard:
// every app frame is focused through its window here, never with `iframe.focus()`.

import { isFrameShown } from './frame-visible'

const LOOK_MS = 100

/** What in view had the keyboard last. */
let holder: HTMLElement | null = null
/** The page that had the keyboard when it went out of view: back in view, it gets it back. */
let leftWith: HTMLElement | null = null

/** A page's element: its keys go to the page, not to Pomade's document. */
const isPage = (el: HTMLElement): boolean => el instanceof HTMLIFrameElement || el.localName === 'webview'
const isHiddenPage = (el: HTMLElement): boolean => isPage(el) && !isFrameShown(el)

function hold(el: HTMLElement): void {
  if (holder && holder !== el && holder.isConnected && isHiddenPage(holder)) leftWith = holder
  holder = el
}

/** The element with the keyboard in Pomade's document; null = none. */
function focused(): HTMLElement | null {
  const at = document.activeElement
  return at instanceof HTMLElement && at !== document.body ? at : null
}

/** Take the keyboard back from a page out of sight; otherwise remember what has it. */
function look(): void {
  const at = focused()
  if (!at) return
  if (!isHiddenPage(at)) {
    hold(at)
    return
  }
  at.blur()
  if (holder && isFrameShown(holder)) giveKeyboard(holder)
}

/** Give an app frame the keyboard, keeping the element focused inside it. A frame out of sight gets nothing. */
export function focusAppFrame(iframe: HTMLIFrameElement): void {
  if (!isFrameShown(iframe)) return
  iframe.contentWindow?.focus()
  hold(iframe)
}

/** A frame's document is there (its first message, its `load`): the keyboard given to the frame before that went
 *  with the empty document it had, and is given again unless something else has taken it. */
export function frameLoaded(iframe: HTMLIFrameElement): void {
  if (holder === iframe && !focused()) focusAppFrame(iframe)
}

/** Give the keyboard back to an element that had it: an app frame, or anything else in Pomade's document. */
export function giveKeyboard(el: HTMLElement): void {
  if (el instanceof HTMLIFrameElement) focusAppFrame(el)
  else el.focus({ preventScroll: true })
}

/** An app frame or a `<webview>` came into view or went out of it. */
export function pageVisibleChanged(el: HTMLElement): void {
  if (!isFrameShown(el)) {
    if (holder === el) leftWith = el
    look()
    return
  }
  if (leftWith !== el) return
  leftWith = null
  const at = focused()
  if (!at || isHiddenPage(at)) giveKeyboard(el)
}

/** Keep the keyboard out of hidden pages. Returns the stop function; mounted once, in `App`. */
export function startPageKeyboard(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  const inDocument = (): void => {
    clearInterval(timer)
    timer = undefined
  }
  const outside = (): void => {
    // After the event: the keyboard taken back while Chromium still moves it stays with the page in the browser
    // process, though `document.activeElement` says otherwise.
    setTimeout(look, 0)
    timer ??= setInterval(look, LOOK_MS)
  }
  window.addEventListener('focusin', look)
  window.addEventListener('blur', outside)
  window.addEventListener('focus', inDocument)
  return () => {
    inDocument()
    window.removeEventListener('focusin', look)
    window.removeEventListener('blur', outside)
    window.removeEventListener('focus', inDocument)
  }
}
