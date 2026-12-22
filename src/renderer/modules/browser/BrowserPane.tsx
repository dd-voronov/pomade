// Pomade — E-054: the browser of a tab — the browser bar over the page. The tab is whatever the page
// shows now: on a local html file it is that file's tab, on the web a browser tab whose address and
// title follow the page (`tabs-store.showInTab`), and its icon goes into the page-icons store; the
// tab's id never changes. The page itself is `PageView`, hidden and never unmounted like every pane, so
// switching tabs, projects and between Rendered and Raw never reloads it.
//
// Under Raw (`shown` false) the tab stays the file's whatever the hidden page does; a page that went
// elsewhere meanwhile is brought back to the file when it shows again.
//
// The page shows its file as the Editor holds it, unsaved edits included (`useFilePage`). While there are unsaved edits the tab stays on the file: whatever
// leads elsewhere (a link, the address field, Back and Forward) opens in a new tab.

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { BLANK_PAGE, hostOf, isWebAddress, pageTitle, pageSourceAddress, parseAddress, sourcePage, type LoadFailure } from '@shared/browser'
import { fileAddress, isHtmlPath, parseFileAddress } from '@shared/local-pages'
import { pageQuote, pageQuoteText, type PageQuote, type QuoteSource } from '@shared/page-quote'
import { isHtmlTab } from '@shared/page-tab'
import type { BrowserTab, DocTab, Id, Project, Tab } from '@shared/types'
import { ContextMenu } from '../../components/ContextMenu'
import { FindPanel } from '../../components/FindPanel'
import { useToast, useToastStore } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useJumpStore } from '../../stores/jump-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useLentHost } from '../../stores/pane-lend-store'
import { buildAllProjects, useWorkspaceStore } from '../../stores/workspace-store'
import { docChannelOf } from '../editor/doc-buffers'
import { docAbsolutePath } from '../editor/doc-io'
import { BrowserBar, type BrowserBarHandle } from './BrowserBar'
import { ClearBrowserData } from './ClearBrowserData'
import { startAgentChat, useProjectAgents } from '../terminal/agent-chat'
import { routeProbe } from '../terminal/term-link-open'
import { htmlAddressOf, openLinkedFile } from './open-browser'
import { pageMenuItems, type PageMenuActions, type PageSpot } from './page-menu'
import { usePageIconsStore } from './page-icons-store'
import { PageView, type PageEvents, type PageHandle, type PageHistory } from './PageView'
import { SitePermissionsDialog } from './SitePermissionsDialog'
import { useFilePage } from './useFilePage'
import { usePageComments } from './usePageComments'
import { PageDialog, PermissionBar, useClosePage, usePageQuestion } from './PageQuestions'
import { usePageFind } from './usePageFind'
import { openBrowserTab } from './web-links'
import styles from './BrowserPane.module.css'

/** The tab `tabId` as the store holds it now, wherever its project is. */
function currentTab(tabId: Id): DocTab | BrowserTab | undefined {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => t.id === tabId)
    if (tab && (tab.kind === 'browser' || isHtmlTab(tab))) return tab
  }
  return undefined
}

/** The address the browser shows for the tab. */
function addressOf(tab: DocTab | BrowserTab): string {
  if (tab.kind === 'browser') return tab.url
  return fileAddress(docAbsolutePath(tab.path, useWorkspaceStore.getState().root), tab.pageSuffix)
}

/** The tab path of the file at the absolute `path`: workspace-relative inside the workspace. */
function tabPath(path: string): string {
  const root = useWorkspaceStore.getState().root
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path
}

export function BrowserPane({
  tab,
  shown,
  noticesRef,
  reloadRef,
  onFilesChanged
}: {
  tab: Tab
  shown: boolean
  /** The place between the bar and the page for the Editor's notices. */
  noticesRef: (el: HTMLElement | null) => void
  /** Takes the tab's Reload, for the notice. */
  reloadRef: MutableRefObject<(() => void) | null>
  /** Another writer changed files the page loaded (true), or the page is up to date (false). */
  onFilesChanged: (changed: boolean) => void
}): React.JSX.Element {
  const t = tab as DocTab | BrowserTab
  const tabId = t.id
  const address = addressOf(t)
  const file = t.kind === 'doc' ? t.path : null
  const toast = useToast()
  const pageRef = useRef<PageHandle | null>(null)
  const barRef = useRef<BrowserBarHandle | null>(null)
  const [initialUrl] = useState(address)
  const [loading, setLoading] = useState(false)
  const [history, setHistory] = useState<PageHistory>({ canGoBack: false, canGoForward: false })
  const [failure, setFailure] = useState<(LoadFailure & { url: string }) | null>(null)
  // The address asked for from the field, shown until the page answers.
  const [pending, setPending] = useState<string | null>(null)
  const [spot, setSpot] = useState<PageSpot | null>(null)
  /** The menu's Comment, settled as it opens: the page may tell of another selection while it is open. */
  const [menuComment, setMenuComment] = useState<{ run: (() => void) | null }>({ run: null })
  // What the open menu hands to an agent, as the page was when the menu opened.
  const [quote, setQuote] = useState<PageQuote | null>(null)
  const [devTools, setDevTools] = useState(false)

  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId)
  const activeTabId = useTabsStore((s) => s.activeTabByProject[t.projectId])
  // T-402 — a popup over an app's screen shows this very pane while it holds it.
  const lent = useLentHost(tabId) !== null
  const visible = shown && (lent || (activeProjectId === t.projectId && activeTabId === tabId))

  const shownUrl = pending ?? address
  const blank = !shownUrl && !failure
  const find = usePageFind(pageRef, visible && !blank && !failure)

  // The page's icon, fetched by main in the browser's session. Chromium names it after the page has
  // loaded, and not again for a reload, so the last one stays until another is named or the site
  // changes; a page that cannot load hides it. A local file's tab has its file icon.
  const iconSeq = useRef(0)
  const lastIcon = useRef<string | null>(null)
  const setIcon = usePageIconsStore((s) => s.set)
  const keepIcon = useCallback(
    (icon: string | null) => {
      lastIcon.current = icon
      setIcon(tabId, icon)
    },
    [setIcon, tabId]
  )
  const fetchIcon = (url: string): void => {
    const now = currentTab(tabId)
    if (now?.kind !== 'browser') return
    // An icon written into the page itself (`data:`) is no address to keep.
    const iconUrl = isWebAddress(url) ? url : undefined
    if (now.iconUrl !== iconUrl) useTabsStore.getState().updateTab(now.projectId, tabId, { iconUrl })
    const seq = ++iconSeq.current
    void window.pomade.browser
      .favicon(url)
      .catch(() => null)
      .then((icon) => {
        if (seq === iconSeq.current) keepIcon(icon)
      })
  }
  const forgetIcon = useCallback(() => {
    iconSeq.current++
    keepIcon(null)
  }, [keepIcon])
  useEffect(() => forgetIcon, [forgetIcon])

  const [attached, setAttached] = useState(false)
  const filePage = useFilePage({
    tabId,
    path: file === null ? null : docAbsolutePath(file, useWorkspaceStore.getState().root),
    visible,
    attached,
    page: pageRef,
    onFilesChanged
  })
  const reload = filePage.reload
  useEffect(() => {
    reloadRef.current = reload
    return () => {
      reloadRef.current = null
    }
  }, [reload, reloadRef])

  const comments = usePageComments({ projectId: t.projectId, tabId, address, file, shown, visible, page: pageRef })

  const pageId = attached ? (pageRef.current?.guestId() ?? null) : null
  const question = usePageQuestion(pageId)
  useClosePage(t, pageId)
  const [permissionsOpen, setPermissionsOpen] = useState(false)
  const [clearing, setClearing] = useState(false)

  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const shownRef = useRef(shown)
  shownRef.current = shown
  /** The address the page is on; null until it answers first. */
  const pageAt = useRef<string | null>(null)
  /** The file the page could not load. */
  const failedFile = useRef<string | null>(null)
  /** The page went to another address while Raw was shown. */
  const strayed = useRef(false)

  /** The page is at `url`: the tab becomes what it shows. */
  const follow = (url: string): void => {
    const before = currentTab(tabId)
    if (!before) return
    const at = parseFileAddress(url)
    const next = url === BLANK_PAGE ? '' : url
    if (at || before.kind !== 'browser' || hostOf(before.url) !== hostOf(next)) forgetIcon()
    const unsaved = useTabsStore
      .getState()
      .showInTab(
        before.projectId,
        tabId,
        at ? { kind: 'file', path: tabPath(at.path), suffix: at.suffix } : { kind: 'web', url }
      )
    if (unsaved) toast(`The unsaved edits of ${before.title} are kept in its History.`)
  }

  const setTitle = (title: string): void => {
    const now = currentTab(tabId)
    if (now?.kind === 'browser' && now.title !== title) useTabsStore.getState().updateTab(now.projectId, tabId, { title })
  }

  /** Open the file a link leads to; says so when there is none. */
  const openFile = async (url: string, background: boolean): Promise<void> => {
    const now = currentTab(tabId)
    const to = parseFileAddress(url)
    if (!now || !to) return
    if (!(await openLinkedFile(now.projectId, to, { afterTabId: tabId, background }))) {
      toast(`There is no file at ${to.path}`, 'info')
    }
  }

  const events: PageEvents = {
    onAttached: () => setAttached(true),
    onAddress: (url, within) => {
      if (!within) {
        onFilesChanged(false)
        comments.onLeft()
      }
      setPending(null)
      pageAt.current = url
      if (shownRef.current) follow(url)
      // Chromium names no title for a source.
      if (sourcePage(url) !== null) setTitle(pageTitle('', url))
      // `address` is the one before this move: a tab that follows the page is where the page is.
      else strayed.current = !shownRef.current && parseFileAddress(url)?.path !== parseFileAddress(address)?.path
    },
    onShown: (url) => {
      const failed = failedFile.current
      failedFile.current = null
      if (failed !== null && parseFileAddress(url)?.path === failed) filePage.readAgain()
    },
    onTitle: (title) => {
      const now = currentTab(tabId)
      if (now?.kind === 'browser') setTitle(pageTitle(title, now.url))
    },
    onIcon: fetchIcon,
    onLoading: (on) => {
      setLoading(on)
      if (on) return
      setPending(null)
      find.pageLoaded()
    },
    onHistory: setHistory,
    onFailure: (f) => {
      setFailure(f)
      setIcon(tabId, f ? null : lastIcon.current)
      if (!f) return
      failedFile.current = parseFileAddress(f.url)?.path ?? null
      setPending(null)
      setTitle(pageTitle('', f.url))
    },
    onOpen: (url, background) => {
      const now = currentTab(tabId)
      if (parseFileAddress(url)) void openFile(url, background)
      else if (now) openBrowserTab(now.projectId, { url, afterTabId: tabId, background })
    },
    onChanged: filePage.changed,
    onReload: reload,
    onAddressKey: () => barRef.current?.focusAddress(),
    onMenu: (at) => {
      comments.hideButton()
      const now = currentTab(tabId)
      const from = parseFileAddress(at.address)
      const source: QuoteSource = from
        ? { kind: 'file', path: tabPath(from.path), unsaved: now?.kind === 'doc' && now.dirty }
        : { kind: 'page', address: at.address }
      setQuote(at.quote && pageQuote(at.quote, source))
      setMenuComment({ run: comments.commentOnMenuSelection(at.selection) })
      setSpot(at)
    },
    onFound: find.found,
    onComments: comments.onMessage,
    onDevTools: setDevTools
  }

  // The page keeps to its file: renamed or moved, it goes on at the new address; gone elsewhere under
  // Raw, it is loaded again.
  useEffect(() => {
    const at = pageAt.current
    if (!shown || file === null || at === null) return
    if (strayed.current) {
      strayed.current = false
      filePage.loadsAnew()
      pageRef.current?.load(address)
    } else if (parseFileAddress(at)?.path !== parseFileAddress(address)?.path) {
      pageRef.current?.moved(address)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `address` changes with `file`; its suffix follows the page
  }, [shown, file])

  /** Open `url` in a new tab when going there would take the tab from unsaved edits. */
  const keptBesides = (url: string): boolean => {
    const now = currentTab(tabId)
    if (now?.kind !== 'doc' || !now.dirty || parseFileAddress(url)?.path === parseFileAddress(addressOf(now))?.path) return false
    events.onOpen(url === BLANK_PAGE ? '' : url, false)
    toast(`${now.title} has unsaved edits, so this opens in a new tab.`, 'info')
    return true
  }
  /** Back (-1) or Forward (1). */
  const step = async (by: -1 | 1): Promise<void> => {
    const now = currentTab(tabId)
    const to = now?.kind === 'doc' && now.dirty ? await pageRef.current?.historyAddress(by) : null
    if (to && keptBesides(to)) return
    if (by < 0) pageRef.current?.back()
    else pageRef.current?.forward()
  }
  const load = (url: string): void => {
    if (keptBesides(url)) return
    setPending(url)
    pageRef.current?.load(url)
    pageRef.current?.focus()
  }
  /** Show the file at `path` (`null` base: absolute or from the home folder): an html file here, any
   *  other where Pomade's links open it. False when there is none. */
  const showFile = async (path: string, suffix: string, base?: string): Promise<boolean> => {
    const probe = await window.pomade.fs.probePath(path, base)
    if (!probe) return false
    const page = await htmlAddressOf(probe, suffix, t.projectId)
    if (page) load(page)
    else await routeProbe(probe)
    return true
  }
  const submit = async (text: string): Promise<void> => {
    const input = parseAddress(text)
    if (!input) return
    if (input.kind === 'unsupported') {
      toast(`The browser opens web addresses and files, not ${input.scheme}: addresses.`, 'info')
      return
    }
    if (input.kind === 'file') {
      if (await showFile(input.path, input.suffix)) return
      const path = input.path.startsWith('~/') ? window.pomade.env.home + input.path.slice(1) : input.path
      // The page says that the file is not there, with Retry.
      if (isHtmlPath(path)) load(fileAddress(path, input.suffix))
      else toast(`There is no file at ${input.path}`, 'info')
      return
    }
    if (input.kind === 'search' && input.path) {
      // A path as Pomade copies it: from the workspace, or from the project.
      const { root, projects } = useWorkspaceStore.getState()
      const project = buildAllProjects(projects).find((p) => p.id === t.projectId)?.rootPath
      for (const base of root ? [...(project ? [`${root}/${project}`] : []), root] : []) {
        if (await showFile(input.path, '', base)) return
      }
    }
    load(input.url)
  }

  // The visible browser tab takes the keyboard: its page, or the address field of a blank tab. A file's
  // page takes it as its Editor does, only when asked: the Rendered / Raw button, an app's open.
  useEffect(() => {
    if (!visible) return
    const raf = requestAnimationFrame(() => {
      const now = currentTab(tabId)
      if (now?.kind !== 'browser') return
      if (now.url) pageRef.current?.focus()
      else barRef.current?.focusAddress()
    })
    return () => cancelAnimationFrame(raf)
  }, [visible, tabId])

  // Cmd+L from anywhere in Pomade's window while the tab shows; a focused page's comes from main
  // (`onAddressKey`).
  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'KeyL' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      barRef.current?.focusAddress()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [visible])

  // Main hears when keyboard focus is on this tab — in the page or its bar — for the application
  // menu. Focus moving into the page fires no `focusin` in Pomade's document, only the window's `blur`;
  // `document.activeElement` names the page's element in every case. When a page goes with the focus on it
  // (its tab closed), Chromium leaves the window without focus and the next page would take it unheard, so
  // the window takes it first.
  const paneRef = useRef<HTMLDivElement | null>(null)
  const jump = useJumpStore((s) => s.request)
  useEffect(() => {
    if (!visible || !attached || jump?.tabId !== tabId || typeof jump.target === 'number') return
    useJumpStore.getState().take(tabId)
    pageRef.current?.focus()
  }, [visible, attached, jump, tabId])
  useEffect(() => {
    if (!visible || !attached) return
    let reported = false
    const report = (): void => {
      // Focus on nothing stays whose it was: a press on the bar takes it from the page for a moment.
      if (document.activeElement === document.body) return
      const focused = !!paneRef.current?.contains(document.activeElement)
      if (focused === reported) return
      reported = focused
      // Working in the page makes a preview tab a real one, like a click into an editor.
      if (focused) useTabsStore.getState().commitPreview(t.projectId, tabId)
      void window.pomade.browser.pageFocus(focused ? (pageRef.current?.guestId() ?? null) : null)
    }
    if (document.activeElement === document.body && !document.hasFocus()) window.focus()
    // After the event: the focus change it announces is complete then.
    const later = (): void => void setTimeout(report, 0)
    report()
    window.addEventListener('focusin', later)
    window.addEventListener('blur', later)
    return () => {
      window.removeEventListener('focusin', later)
      window.removeEventListener('blur', later)
      if (reported) void window.pomade.browser.pageFocus(null)
    }
  }, [visible, attached, t.projectId, tabId])

  /** The page takes the keyboard when nothing else has it: a press on the bar and a menu leave it with
   *  nothing, though the page had it. */
  const settleFocus = (tries = 3): void => {
    setTimeout(() => {
      if (!visibleRef.current || blank || document.activeElement !== document.body) return
      pageRef.current?.focus()
      // Chromium at times drops the request while the page's process still gives the focus up.
      if (tries > 1) settleFocus(tries - 1)
    }, 30)
  }

  /** Cmd+S in the page or its bar saves the file as its Editor does. */
  const onSaveKey = (e: React.KeyboardEvent): void => {
    if (file === null || e.code !== 'KeyS' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    e.stopPropagation()
    const channel = docChannelOf(tabId)
    if (channel?.state().dirty) void channel.save()
  }

  const openInDefaultBrowser = (): void => {
    const opened =
      file === null
        ? window.pomade.app.openExternal(sourcePage(address) ?? address)
        : window.pomade.browser.openFileOutside(address)
    opened.catch((err: unknown) => toast(cleanIpcError(err), 'error'))
  }
  /** The Save window and the notice are main's; the page is given focus back when they are gone. */
  const savePage = (): void => {
    if (pageId === null) return
    window.pomade.browser
      .savePage(pageId)
      .catch((err: unknown) => toast(cleanIpcError(err), 'error'))
      .finally(() => settleFocus())
  }
  const showRaw = (): void => {
    useTabsStore.getState().setDocMeta(t.projectId, tabId, { mode: 'raw' })
    useJumpStore.getState().focusTab(tabId, 'focus')
  }
  /** A local file's source is its Raw view; a website's opens beside the page. */
  const viewSource = (): void => {
    if (file !== null) showRaw()
    else openBrowserTab(t.projectId, { url: pageSourceAddress(address), afterTabId: tabId })
  }
  const project = useWorkspaceStore((s) => s.projectById(t.projectId))
  const agents = useProjectAgents(project)
  const quoteActions = (q: PageQuote, project: Project): PageMenuActions['quote'] => ({
    copy: () => {
      void window.pomade.app.clipboardWrite(pageQuoteText(q))
      // A right-clicked spot has no selection to show what was taken.
      const start = q.text.replace(/\s+/g, ' ')
      const shownStart = start.length > 60 ? `${start.slice(0, 60).trimEnd()}…` : start
      useToastStore.getState().push(`Copied for agent: “${shownStart}”`, 'info', { tag: 'page-quote' })
    },
    agents,
    // A blank line after the quote: what the Owner adds is not part of it.
    newChat: (agent) =>
      startAgentChat(project, agent, {
        path: q.source.kind === 'file' ? q.source.path : undefined,
        text: `${pageQuoteText(q)}\n\n`
      })
  })
  const menuItems =
    spot &&
    pageMenuItems(spot, {
      edit: (action) => pageRef.current?.edit(action),
      quote: quote && project ? quoteActions(quote, project) : undefined,
      comment: menuComment.run ?? undefined,
      openLink: (url) => events.onOpen(url, true),
      copyLink: (url) => {
        void window.pomade.app.clipboardWrite(url)
        toast('Copied link address')
      },
      saveImage: (url) => pageRef.current?.download(url),
      viewSource: file !== null || isWebAddress(address) ? viewSource : undefined,
      inspect: (at) => pageRef.current?.inspect(at)
    })

  return (
    <div ref={paneRef} className={styles.pane} data-testid={`browser-pane-${tabId}`} onKeyDownCapture={onSaveKey}>
      <BrowserBar
        ref={barRef}
        onPressed={() => settleFocus()}
        url={shownUrl}
        loading={loading && !!shownUrl}
        history={history}
        onBack={() => void step(-1)}
        onForward={() => void step(1)}
        onReload={reload}
        onStop={() => pageRef.current?.stop()}
        onSubmit={(text) => void submit(text)}
        onLeaveAddress={() => pageRef.current?.focus()}
        onCopyAddress={() => {
          void window.pomade.app.clipboardWrite(address)
          toast('Copied address')
        }}
        canSave={pageId !== null && !failure && (file !== null || isWebAddress(address))}
        onSavePage={savePage}
        onSitePermissions={() => setPermissionsOpen(true)}
        onClearData={() => setClearing(true)}
        onOpenInDefaultBrowser={openInDefaultBrowser}
        devTools={devTools}
        onDevTools={() => pageRef.current?.toggleDevTools()}
        onFind={find.start}
        readZoom={() => pageRef.current?.zoom() ?? 1}
        onZoom={(step) => pageRef.current?.zoomBy(step)}
        comments={comments.available ? comments : null}
        onRaw={file === null ? null : showRaw}
        onClose={() => useTabsStore.getState().requestClose(t.projectId, tabId)}
      />
      <div ref={noticesRef} hidden={!!failure} />
      <PermissionBar question={question} />
      <div className={styles.main}>
        <div className={styles.column}>
          {comments.strip}
          <div className={styles.body}>
            <PageView ref={pageRef} initialUrl={initialUrl} events={events} testId={`browser-page-${tabId}`} />
            {find.open && !blank && !failure && (
              <FindPanel
                mode="page"
                placeholder="Find on page"
                query={find.query}
                caseSensitive={find.matchCase}
                info={find.matches}
                focusRequest={find.focusRequest}
                onQueryChange={find.setQuery}
                onCaseSensitiveChange={find.setMatchCase}
                onNext={() => find.step(1)}
                onPrev={() => find.step(-1)}
                onClose={find.close}
              />
            )}
            {blank && (
              <div className={styles.message} data-testid="browser-blank">
                <span>Type an address, search words or a file path.</span>
              </div>
            )}
            {failure && (
              <div className={styles.message} role="alert" data-testid="browser-failure">
                <strong>{failure.headline}</strong>
                <span>{failure.hint}</span>
                <button
                  type="button"
                  className={styles.retry}
                  data-testid="browser-retry"
                  onClick={() => {
                    setPending(failure.url)
                    pageRef.current?.reload()
                  }}
                >
                  Retry
                </button>
              </div>
            )}
            <PageDialog question={question} visible={visible} onDone={() => pageRef.current?.focus()} />
            {permissionsOpen && pageId !== null && (
              <SitePermissionsDialog pageId={pageId} onClose={() => setPermissionsOpen(false)} />
            )}
          </div>
        </div>
        {comments.panel}
      </div>
      {comments.overlay}
      {clearing && (
        <ClearBrowserData
          onClose={() => {
            setClearing(false)
            settleFocus()
          }}
        />
      )}
      {spot && menuItems && (
        <ContextMenu
          x={spot.x}
          y={spot.y}
          items={menuItems}
          onClose={() => {
            setSpot(null)
            settleFocus()
          }}
          testId="page-menu"
          takesFocus
        />
      )}
    </div>
  )
}
