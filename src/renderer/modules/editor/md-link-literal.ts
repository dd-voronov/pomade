// T-336 — GFM autolink literals survive a Rendered save byte-for-byte.
//
// GFM turns a bare `https://example.com`, `www.example.com` or `user@example.com` into a link node
// (so Rendered shows it clickable), but mdast carries no trace of the source form: a literal, an
// `<autolink>` and an inline `[text](url)` all parse to the same `link`. The default serializer then
// picks a form from the node alone — `<https://example.com>` when text equals url, otherwise
// `[www.example.com](http://www.example.com)` — so a save rewrote text the user never touched.
//
// The fix carries the form through the document:
//   • parse — a link whose source span is exactly its text (no `<`, `[`, `](…)` around it) is a
//     literal; the link mark records that in its `literal` attr;
//   • serialize — the mark hands `data.literal` to mdast, and the `link` handler writes the bare
//     text back, but only after VERIFYING it: the text, between the characters that end up around
//     it on disk, must re-parse to the very same link (same text, same url). A literal the user
//     edited out of shape (text no longer matching its url, a letter typed against it) fails the
//     check and falls back to the default explicit form, so a save never changes what the
//     document links to.

import { linkSchema } from '@milkdown/kit/preset/commonmark'
import type { Mark } from '@milkdown/kit/prose/model'
import type { Link, Nodes } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { defaultHandlers, type Handle } from 'mdast-util-to-markdown'
import { gfm } from 'micromark-extension-gfm'

/** The link's single text child, or null when it holds anything else (emphasis, code, several runs). */
function soleText(node: Link): string | null {
  const [child, ...rest] = node.children
  return child?.type === 'text' && rest.length === 0 ? child.value : null
}

/** True iff a PARSED link node was written in the source as a bare GFM autolink literal: its
 *  source span is exactly as long as its text, so no `<…>`, `[…](…)` or reference syntax wraps it. */
export function isLiteralLink(node: Link): boolean {
  const text = soleText(node)
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  return text !== null && start !== undefined && end !== undefined && end - start === text.length
}

const verifyCache = new Map<string, boolean>()
const CACHE_MAX = 4096

function firstLink(node: Nodes): Link | null {
  if (node.type === 'link') return node
  if (!('children' in node)) return null
  for (const child of node.children) {
    const found = firstLink(child)
    if (found) return found
  }
  return null
}

/** True iff `value`, written bare between `before` and `after`, re-parses (commonmark+gfm, the
 *  editor's own stack) to a literal link spanning exactly `value`, with text `value` and `url`. */
export function literalRoundTrips(value: string, url: string, before: string, after: string): boolean {
  const key = `${before}\u0000${value}\u0000${after}\u0000${url}`
  const cached = verifyCache.get(key)
  if (cached !== undefined) return cached
  let ok = false
  try {
    const tree = fromMarkdown(before + value + after, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()]
    })
    const link = firstLink(tree)
    ok =
      link !== null &&
      link.url === url &&
      soleText(link) === value &&
      link.position?.start.offset === before.length &&
      link.position.end.offset === before.length + value.length
  } catch {
    ok = false
  }
  if (verifyCache.size >= CACHE_MAX) verifyCache.clear()
  verifyCache.set(key, ok)
  return ok
}

/** The literal's bare text when it may be written back as typed, else null. */
function bareText(link: Link, before: string, after: string): string | null {
  const text = soleText(link)
  const marked = (link.data as { literal?: unknown } | undefined)?.literal === true
  return marked && text !== null && !link.title && literalRoundTrips(text, link.url, before, after) ? text : null
}

/** mdast-util-to-markdown `link` handler: a link marked literal is written back bare when that
 *  round-trips (see `literalRoundTrips`); every other link takes the default handler. `peek` gives
 *  the first character of the output, which the preceding text's escaping looks at; no surrounding
 *  context exists yet there, so the literal is verified standalone. */
// A table cell's edge is not a character on disk the way `info` says: the table handler passes a
// conservative `|` there, but GFM splits a row into cells before parsing inlines, so a link at the
// edge of a cell's content (Milkdown wraps it in a paragraph) sits at the start or end of a line.
function cellEdge(
  node: Link,
  parent: Parameters<Handle>[1],
  state: Parameters<Handle>[2],
  side: 'before' | 'after',
  char: string
): string {
  if (!state.stack.includes('tableCell')) return char
  if (parent?.type !== 'tableCell' && parent?.type !== 'paragraph') return char
  const edge = side === 'before' ? parent.children[0] : parent.children[parent.children.length - 1]
  return edge === node ? '' : char
}

export const literalAwareLink: Handle = Object.assign(
  (node: Link, parent: Parameters<Handle>[1], state: Parameters<Handle>[2], info: Parameters<Handle>[3]) =>
    bareText(
      node,
      cellEdge(node, parent, state, 'before', info.before),
      cellEdge(node, parent, state, 'after', info.after)
    ) ??
    defaultHandlers.link(node, parent, state, info),
  {
    peek: (node: Link, parent: Parameters<Handle>[1], state: Parameters<Handle>[2]) =>
      bareText(node, '', '') ?? defaultHandlers.link.peek(node, parent, state)
  }
)

/** The link mark with a `literal` attr: set on parse for bare GFM literals, handed to mdast as
 *  `data.literal` on serialize. Kept off the DOM. Used identically by the live editor
 *  (RenderedMarkdown) and the headless parse check (md-roundtrip). */
export const linkLiteralFix = linkSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx)
  return {
    ...base,
    attrs: { ...base.attrs, literal: { default: false, validate: 'boolean' } },
    toDOM: (mark: Mark) => {
      const [tag, attrs] = base.toDOM!(mark, true) as [string, Record<string, unknown>]
      const { literal: _literal, ...rest } = attrs
      return [tag, rest]
    },
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, markType) => {
        const link = node as unknown as Link
        state.openMark(markType, { href: link.url, title: link.title, literal: isLiteralLink(link) })
        state.next(node.children)
        state.closeMark(markType)
      }
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, mark) => {
        state.withMark(mark, 'link', undefined, {
          title: mark.attrs.title as string | null,
          url: mark.attrs.href as string,
          ...(mark.attrs.literal === true ? { data: { literal: true } } : {})
        })
      }
    }
  }
})
