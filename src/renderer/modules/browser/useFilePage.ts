// Pomade — E-054: keeps the page of a local html file in step with the file. While the tab shows the page:
// - the unsaved text of the tab's Editor is given to main, which serves it to this page, and the page
//   loads again when it shows another one;
// - a file the page was made from has changed on disk: the page loads again.
// A page that is out of sight only remembers that it is out of date, and loads again when it shows. A
// reload keeps the page's scroll position.

import { useCallback, useEffect, useRef, type RefObject } from 'react'

import type { Id } from '@shared/types'
import { docChannelOf, onDocChannels } from '../editor/doc-buffers'
import type { PageHandle } from './PageView'

export function useFilePage(params: {
  tabId: Id
  /** The file's absolute path; null on the web. */
  path: string | null
  /** The page is on screen. */
  visible: boolean
  attached: boolean
  page: RefObject<PageHandle | null>
}): {
  /** A file the page was made from has changed. */
  changed: () => void
  /** The page is about to load anyway. */
  loadsAnew: () => void
} {
  const { tabId, path, visible, attached, page } = params
  const stale = useRef(false)
  const live = useRef(false)
  live.current = visible && path !== null
  const reload = useCallback((): void => {
    stale.current = false
    page.current?.reload()
  }, [page])

  useEffect(() => {
    if (path === null || !visible || !attached) return
    let on = true
    let sent: string | null | undefined
    let offState: (() => void) | null = null
    const sync = async (): Promise<void> => {
      const channel = docChannelOf(tabId)
      const guest = page.current?.guestId() ?? null
      // An Editor that has not read the file yet knows of no edits, nor that there are none.
      if (!channel?.state().loaded || channel.path() === '' || guest === null) return
      const text = channel.unsaved()
      if (text === sent) return
      sent = text
      const outdated = await window.pomade.browser.unsaved(guest, path, text).catch(() => false)
      if (on && (outdated || stale.current)) reload()
    }
    const follow = (): void => {
      offState?.()
      offState = docChannelOf(tabId)?.subscribe(() => void sync()) ?? null
      void sync()
    }
    const off = onDocChannels(follow)
    follow()
    return () => {
      on = false
      off()
      offState?.()
    }
  }, [tabId, path, visible, attached, page, reload])

  // The page left the file, or the file its place: the text is served no more under that path.
  useEffect(() => {
    if (path === null || !attached) return
    const guest = page.current?.guestId() ?? null
    return () => {
      if (guest !== null) void window.pomade.browser.unsaved(guest, path, null).catch(() => false)
    }
  }, [path, attached, page])

  return {
    changed: useCallback(() => {
      if (live.current) reload()
      else stale.current = true
    }, [reload]),
    loadsAnew: useCallback(() => {
      stale.current = false
    }, [])
  }
}
