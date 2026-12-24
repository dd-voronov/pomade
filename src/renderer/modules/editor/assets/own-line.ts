// Pomade — E-060: a line of its own for a block. An image is shown in place only when it ends its line
// (`liveImages`, `imagesInPlace`), so a block written into the middle of a text parts that text's line.

/** Stands for an image in the text around a block. */
export const IMAGE = '\uFFFC'

/**
 * Whether a block between `before` and `after`, the rest of its line on both sides, needs a line break before
 * and after it to be shown in place. Text before it alone is fine, and so are images after it; with text after
 * it, it gets a line of its own.
 */
export function ownLineBreaks(before: string, after: string): { before: boolean; after: boolean } {
  const parted = after.split(IMAGE).join('').trim() !== ''
  return { before: parted && before.trim() !== '', after: parted }
}

/** Where a backslash keeps `line`, the part of a paragraph that now starts a line, from being read as a list, a
 *  heading, a quote, a fence or a rule; -1 when it needs none. */
export function lineStartEscape(line: string): number {
  if (/^(?:[-+*](?:\s|$)|#{1,6}(?:\s|$)|>|`{3}|~{3}|(?:=+|-+|\*{3,}|_{3,})\s*$)/.test(line)) return 0
  const number = /^\d{1,9}(?=[.)](?:\s|$))/.exec(line)
  return number ? number[0].length : -1
}
