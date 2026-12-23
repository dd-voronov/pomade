// Pomade — T-421: an agent's page on the screen and the pointer over it. The page keeps its own size
// (1280×800) and shrinks to fit; a point of the picture is a point of the page at the size it had when that
// picture was taken. Taking points from the picture's own size follows Infinitary (MIT),
// src/renderer/src/cards/TaskBrowserView.tsx at commit 205dcebba.

import type { AgentPageInput, AgentPageSize } from '@shared/agent-pages'

type PointerButton = Extract<AgentPageInput, { kind: 'pointer' }>['button']

/** The size a page has while nobody gives it another. */
export const PAGE_SIZE: AgentPageSize = { width: 1280, height: 800 }
/** What the contract takes as a size (docs/contracts/agent-pages.md `size`). */
const SIZE_MIN: AgentPageSize = { width: 320, height: 240 }
const SIZE_MAX: AgentPageSize = { width: 3840, height: 2400 }

const within = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n))

/** The size the view asks for its page: the room itself when it is enlarged or as wide as the page's own;
 *  null leaves the page at its own size. */
export function roomFor(room: AgentPageSize, enlarged: boolean): AgentPageSize | null {
  if (room.width <= 0 || room.height <= 0) return null
  if (!enlarged && room.width < PAGE_SIZE.width) return null
  return {
    width: within(Math.floor(room.width), SIZE_MIN.width, SIZE_MAX.width),
    height: within(Math.floor(room.height), SIZE_MIN.height, SIZE_MAX.height)
  }
}

/** Where the picture of a page lies in its room: whole, never enlarged, in the middle, at the top. */
export function fitPage(page: AgentPageSize, room: AgentPageSize): { left: number; width: number; height: number } {
  const scale = Math.min(1, room.width / page.width, room.height / page.height)
  const width = page.width * scale
  return { left: Math.max(0, Math.round((room.width - width) / 2)), width, height: page.height * scale }
}

/** The page's point under a point of the window; null off the page, unless `edge` holds it to the page's
 *  edge (a drag, and the button let go off it). */
export function pagePoint(
  box: { left: number; top: number; width: number; height: number },
  page: AgentPageSize,
  at: { clientX: number; clientY: number },
  edge = false
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null
  const x = ((at.clientX - box.left) * page.width) / box.width
  const y = ((at.clientY - box.top) * page.height) / box.height
  if (!edge && (x < 0 || y < 0 || x > page.width || y > page.height)) return null
  return { x: within(x, 0, page.width), y: within(y, 0, page.height) }
}

/** Alt 1, Ctrl 2, Meta 4, Shift 8, added up. */
export function modifiersOf(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (e.altKey ? 1 : 0) + (e.ctrlKey ? 2 : 0) + (e.metaKey ? 4 : 0) + (e.shiftKey ? 8 : 0)
}

/** The button of a press, by the event's `button`; null for one a page does not get. */
export function pressedButton(button: number): PointerButton | null {
  return (['left', 'middle', 'right'] as const)[button] ?? null
}

/** The button a move holds, by the event's `buttons`: a move with one held is a drag. */
export function heldButton(buttons: number): PointerButton {
  if (buttons & 1) return 'left'
  if (buttons & 2) return 'right'
  return buttons & 4 ? 'middle' : 'none'
}

const WHEEL_MAX = 10_000
export const wheelDelta = (delta: number): number => within(delta, -WHEEL_MAX, WHEEL_MAX)
