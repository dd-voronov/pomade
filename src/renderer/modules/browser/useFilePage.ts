// Pomade — E-054: keeps the page of a local html file in step with the tab's Editor: both show the same
// text, and neither follows another writer's change until the Owner presses Reload.
// - The Editor's text is given to main, which serves it to this page, while it is not what the disk
//   holds: it has unsaved edits, or another writer changed the file. The page loads again when it shows
//   another text.
// - A stylesheet, script, picture or data file of the page changed by another writer raises the tab's
//   notice; one that Pomade itself saved is no news, and the page loads again.
// A page out of sight only remembers that it is out of date, and loads again when it shows. A reload keeps
// the page's scroll position.

import { useCallback, useEffect, useRef, type RefObject } from 'react'

import type { PageChange } from '@shared/local-pages'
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
  /** Another writer changed files the page loaded; false once the page is up to date. */
  onFilesChanged: (changed: boolean) => void
}): {
  /** A file the page was made from has changed. */
  changed: (change: PageChange) => void
  /** The page is about to load anyway. */
  loadsAnew: () => void
  /** The page has loaded its file after it could not: the Editor reads it too, unless it has unsaved edits. */
  readAgain: () => void
  /** Reload: the page, and the Editor's text when it has no unsaved edits. */
  reload: () => void
} {
  const { tabId, path, visible, attached, page, onFilesChanged } = params
  const stale = useRef(false)
  const live = useRef(false)
  live.current = visible || path === null
  const load = useCallback((): void => {
    stale.current = false
    page.current?.refresh()
  }, [page])
  const loadWhenSeen = useCallback((): void => {
    if (live.current) load()
    else stale.current = true
  }, [load])

  useEffect(() => {
    if (path === null || !visible || !attached) return
    let on = true
    let run = 0
    let sent: { text: string; unsaved: boolean } | null | undefined
    let offState: (() => void) | null = null
    const sync = async (): Promise<void> => {
      const mine = ++run
      const channel = docChannelOf(tabId)
      const guest = page.current?.guestId() ?? null
      const state = channel?.state()
      // An Editor that has not read the file yet knows of no edits, nor that there are none.
      if (!channel || !(state?.loaded || state?.refused) || channel.path() === '' || guest === null) return
      // "The disk holds my text" is checked first: a change nobody noticed yet would load by itself.
      if (channel.pageText() === null) await channel.checkDisk()
      if (!on || mine !== run) return
      let held = channel.pageText()
      if (held === 'as-shown') {
        if (!sent) {
          if (stale.current) load()
          return
        }
        held = null
      }
      const known = sent !== undefined && sent?.text === held?.text && sent?.unsaved === held?.unsaved
      if (known && !stale.current) return
      sent = held
      const outdated = await window.pomade.browser.editorText(guest, path, held).catch(() => false)
      if (on && (outdated || stale.current)) load()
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
  }, [tabId, path, visible, attached, page, load])

  // The page left the file, or the file its place: the text is served no more under that path.
  useEffect(() => {
    if (path === null || !attached) return
    const guest = page.current?.guestId() ?? null
    return () => {
      if (guest !== null) void window.pomade.browser.editorText(guest, path, null).catch(() => false)
    }
  }, [path, attached, page])

  return {
    changed: useCallback(
      (change) => {
        if (change === 'page') void docChannelOf(tabId)?.checkDisk()
        else if (change === 'files') onFilesChanged(true)
        else loadWhenSeen()
      },
      [tabId, onFilesChanged, loadWhenSeen]
    ),
    loadsAnew: useCallback(() => {
      stale.current = false
    }, []),
    readAgain: useCallback(() => {
      const channel = docChannelOf(tabId)
      if (!channel) return
      const ready = (): boolean => {
        const { loaded, refused, dirty } = channel.state()
        if (!loaded && !refused) return false
        if (!dirty) channel.reload()
        return true
      }
      if (ready()) return
      // It is still opening the file that was not there.
      const off = channel.subscribe(() => {
        if (ready()) off()
      })
    }, [tabId]),
    reload: useCallback(() => {
      onFilesChanged(false)
      const channel = path === null ? null : docChannelOf(tabId)
      if (!channel) {
        loadWhenSeen()
        return
      }
      void channel.checkDisk().then(() => {
        const held = channel.pageText()
        if (held === null || (held !== 'as-shown' && held.unsaved)) {
          loadWhenSeen()
          return
        }
        // The page loads once, with the text read from disk.
        stale.current = true
        channel.reload()
      })
    }, [tabId, path, onFilesChanged, loadWhenSeen])
  }
}
