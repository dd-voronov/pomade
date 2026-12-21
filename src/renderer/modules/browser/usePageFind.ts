// Pomade — E-054: find on page. Chromium finds, highlights and scrolls (`PageHandle.find`), and goes on
// finding in what the page shows next while the panel is open; this holds the panel's state. The panel
// opens over the page from ⋯ and from the application menu's Find in Document (Cmd+F, which the page
// gets first).

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import type { PageHandle, PageMatches } from './PageView'

const NO_MATCHES: PageMatches = { count: 0, current: 0 }

export interface PageFind {
  open: boolean
  query: string
  matchCase: boolean
  matches: PageMatches
  focusRequest: number
  /** Open the panel, or focus its field again; text selected on the page becomes the query. */
  start: () => void
  setQuery: (query: string) => void
  setMatchCase: (on: boolean) => void
  step: (by: 1 | -1) => void
  close: () => void
  /** The page has counted its matches. */
  found: (matches: PageMatches) => void
  /** The page has loaded: words it did not have before are looked for again. */
  pageLoaded: () => void
}

export function usePageFind(page: RefObject<PageHandle | null>, enabled: boolean): PageFind {
  const [open, setOpen] = useState(false)
  const [query, setQueryState] = useState('')
  const [matchCase, setMatchCaseState] = useState(false)
  const [matches, setMatches] = useState<PageMatches>(NO_MATCHES)
  const [focusRequest, setFocusRequest] = useState(0)
  const queryRef = useRef('')

  const run = (text: string, exact: boolean): void => {
    queryRef.current = text
    setQueryState(text)
    if (text) page.current?.find(text, { matchCase: exact })
    else {
      page.current?.stopFind()
      setMatches(NO_MATCHES)
    }
  }

  const start = (): void => {
    if (!enabled) return
    const before = queryRef.current
    setOpen(true)
    setFocusRequest((n) => n + 1)
    void page.current?.selection().then((text) => {
      const line = text.trim().split('\n')[0]
      // Typing has gone on meanwhile: what was typed stays.
      if (!line || queryRef.current !== before) return
      run(line, matchCase)
      setFocusRequest((n) => n + 1)
    })
  }
  const startRef = useRef(start)
  startRef.current = start
  useEffect(() => {
    if (!enabled) return
    return window.pomade.app.onEditorFind(() => startRef.current())
  }, [enabled])

  return {
    open,
    query,
    matchCase,
    matches,
    focusRequest,
    start,
    setQuery: (text) => run(text, matchCase),
    setMatchCase: (on) => {
      setMatchCaseState(on)
      run(query, on)
    },
    step: (by) => {
      if (query) page.current?.find(query, { matchCase, step: by })
    },
    close: () => {
      run('', matchCase)
      setOpen(false)
      page.current?.focus()
    },
    found: useCallback((m: PageMatches) => {
      if (queryRef.current) setMatches(m)
    }, []),
    pageLoaded: () => {
      if (open && query && matches.count === 0) run(query, matchCase)
    }
  }
}
