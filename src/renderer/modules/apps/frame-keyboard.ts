// Pomade — T-425: an app frame out of sight never has the keyboard (docs/HOST-API.md §5 "Keyboard"), whatever
// its page does: a page can take it at any time with `window.focus()`, and a frame hidden right after it was
// given the keyboard takes it a moment later, when its process answers. Chromium offers no way to refuse that,
// so Pomade takes the keyboard back: to what had it last, if that is in view, else to nothing.
//
// When Pomade looks: a frame goes out of view, the focus moves within Pomade's document (`focusin`) or from it
// into a frame (the window's `blur`). Focus moving from one frame to another fires no event in Pomade's
// document, so between the window's `blur` and its `focus` it also looks every `LOOK_MS`.
//
// `document.activeElement` names the frame that has the keyboard only while Pomade's document has no focused
// element of its own. `iframe.focus()` makes the iframe that element, and it stays the answer when another frame
// takes the keyboard: every frame is focused through its window here, never with `iframe.focus()`.

import { isFrameShown } from './frame-visible'

const LOOK_MS = 100

/** What in view had the keyboard last. */
let holder: HTMLElement | null = null
/** The frame that had the keyboard when it went out of view: back in view, it gets it back. */
let leftWith: HTMLElement | null = null

function hold(el: HTMLElement): void {
  if (holder !== el && holder instanceof HTMLIFrameElement && holder.isConnected && !isFrameShown(holder)) leftWith = holder
  holder = el
}

/** The element with the keyboard in Pomade's document; null = none. */
function focused(): HTMLElement | null {
  const at = document.activeElement
  return at instanceof HTMLElement && at !== document.body ? at : null
}

const isHiddenFrame = (el: HTMLElement): boolean => el instanceof HTMLIFrameElement && !isFrameShown(el)

/** Take the keyboard back from a frame out of sight; otherwise remember what has it. */
function look(): void {
  const at = focused()
  if (!at) return
  if (!isHiddenFrame(at)) {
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

/** An app frame came into view or went out of it. */
export function frameVisibleChanged(iframe: HTMLIFrameElement): void {
  if (!isFrameShown(iframe)) {
    if (holder === iframe) leftWith = iframe
    look()
    return
  }
  if (leftWith !== iframe) return
  leftWith = null
  const at = focused()
  if (!at || isHiddenFrame(at)) focusAppFrame(iframe)
}

/** Keep the keyboard out of hidden app frames. Returns the stop function; mounted once, in `App`. */
export function startFrameKeyboard(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  const inDocument = (): void => {
    clearInterval(timer)
    timer = undefined
  }
  const outside = (): void => {
    // After the event: the keyboard taken back while Chromium still moves it stays with the frame in the browser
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
