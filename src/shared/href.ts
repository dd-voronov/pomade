// Pomade — what the destination of a markdown link names, before the disk is asked. The editor's links, the
// assets of a document and the moves of documents (`shared/asset-moves.ts`) read it one way.

/** What a markdown link destination points at. */
export type HrefTarget = { kind: 'url'; url: string } | { kind: 'path'; path: string }

/**
 * Normalize a markdown link destination: unwrap `<…>`; http(s) ⇒ URL; `file://` ⇒ its decoded
 * absolute path; any other scheme (`mailto:`, `obsidian:` …) or a pure `#anchor` ⇒ not a file link
 * (null); otherwise a path with its `?query` / `#fragment` dropped and percent-escapes decoded
 * (`my%20note.md` names `my note.md`). Pure — shared by the Cmd+click layer and the Live popover's
 * Open.
 */
export function normalizeHref(raw: string): HrefTarget | null {
  let href = raw.trim()
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1).trim()
  if (!href || href.startsWith('#')) return null
  if (/^https?:\/\//i.test(href)) return { kind: 'url', url: href }
  if (/^file:/i.test(href)) {
    try {
      const url = new URL(href)
      if (url.host && url.host !== 'localhost') return null // a remote host is not a local file
      const path = decodeURIComponent(url.pathname)
      return path ? { kind: 'path', path } : null
    } catch {
      return null
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null
  const cut = href.search(/[?#]/)
  if (cut >= 0) href = href.slice(0, cut)
  if (!href) return null
  try {
    href = decodeURIComponent(href)
  } catch {
    /* a stray `%` — keep the literal text */
  }
  return { kind: 'path', path: href }
}

/** The path a link's target names; null for a web address and anything else that is no path. */
export function pathOfTarget(target: string): string | null {
  const href = normalizeHref(target)
  return href?.kind === 'path' ? href.path : null
}
