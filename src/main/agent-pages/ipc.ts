// Pomade — T-420: the agents' pages for Pomade's own window (docs/contracts/agent-pages.md). The window
// names a page by its app and key and gets everything the service lets the user do with it; an app's frame
// has no way here. What the window sends is checked before the service sees it (`view-checks.ts`).
//
// Pictures go to the window that watches and nowhere else: as bytes, the newest one only, and the next one
// after the view has drawn the last, so a slow window makes the page's pictures rarer and never late.

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import type { AgentPageFrame, AgentPageRef, AgentPageResult } from '@shared/agent-pages'
import { CH, EV, type ChannelMap } from '@shared/ipc-api'
import { defineHandler, type Handler } from '../ipc'
import { agentPages } from './index'
import type { AgentPages, AgentPageWatch } from './service'

type Checks = typeof import('./view-checks')
type Picture = { data: string; width: number; height: number }

interface Watch {
  sender: WebContents
  page: AgentPageWatch | null
  /** A picture is on its way and not drawn yet. */
  drawing: boolean
  newest: Picture | null
  ended: boolean
}

const watches = new Map<string, Watch>()
const followed = new WeakSet<WebContents>()

function send(id: string, watch: Watch, { data, width, height }: Picture): void {
  if (watch.ended || watch.sender.isDestroyed()) return
  watch.drawing = true
  watch.newest = null
  const frame: AgentPageFrame = { watchId: id, data: Buffer.from(data, 'base64'), width, height }
  watch.sender.send(EV.agentPageFrame, frame)
}

function endWatch(id: string): void {
  const watch = watches.get(id)
  if (!watch) return
  watches.delete(id)
  watch.ended = true
  watch.newest = null
  watch.page?.stop()
}

/** A window that reloads, crashes or closes watches nothing any more. */
function follow(sender: WebContents): void {
  if (followed.has(sender)) return
  followed.add(sender)
  const endAll = (): void => {
    for (const [id, watch] of [...watches]) if (watch.sender === sender) endWatch(id)
  }
  sender.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) endAll()
  })
  sender.on('render-process-gone', endAll)
  sender.once('destroyed', endAll)
}

async function startWatch(sender: WebContents, id: string, ref: AgentPageRef): Promise<void> {
  endWatch(id)
  follow(sender)
  const watch: Watch = { sender, page: null, drawing: false, newest: null, ended: false }
  watches.set(id, watch)
  const pages = await agentPages()
  if (watch.ended) return
  watch.page = pages.watch(ref, (frame) => {
    if (watch.drawing) watch.newest = frame
    else send(id, watch, frame)
  })
}

const owned = (event: IpcMainInvokeEvent, id: unknown): [string, Watch] | null => {
  const watch = typeof id === 'string' ? watches.get(id) : undefined
  return watch && watch.sender === event.sender ? [id as string, watch] : null
}

export function registerAgentPagesIpc(ipc: IpcMain): void {
  /** One channel: its arguments are checked, then the service answers. */
  const serve = <K extends keyof ChannelMap & `agentPages.${string}`>(
    channel: K,
    answer: (pages: AgentPages, checks: Checks, ...args: Parameters<Extract<ChannelMap[K], (...a: never[]) => unknown>>) => unknown
  ): void => {
    const handler = async (_event: IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      const [pages, checks] = await Promise.all([agentPages(), import('./view-checks')])
      return answer(pages, checks, ...(args as Parameters<Extract<ChannelMap[K], (...a: never[]) => unknown>>))
    }
    defineHandler(ipc, channel, handler as unknown as Handler<K>)
  }
  const badInput: AgentPageResult & { ok: false } = { ok: false, text: 'This page cannot take that input.' }

  serve(CH.agentPages.get, (pages, checks, ref) => pages.page(checks.ref(ref)))
  defineHandler(ipc, CH.agentPages.watch, async (event, id, ref) => {
    const checks = await import('./view-checks')
    await startWatch(event.sender, checks.id(id), checks.ref(ref))
  })
  defineHandler(ipc, CH.agentPages.unwatch, (event, id) => {
    const own = owned(event, id)
    if (own) endWatch(own[0])
  })
  defineHandler(ipc, CH.agentPages.drawn, (event, id) => {
    const own = owned(event, id)
    if (!own) return
    const [watchId, watch] = own
    watch.drawing = false
    if (watch.newest) send(watchId, watch, watch.newest)
  })
  defineHandler(ipc, CH.agentPages.size, async (event, id, size) => {
    const checks = await import('./view-checks')
    owned(event, id)?.[1].page?.size(size === null ? null : checks.size(size))
  })
  serve(CH.agentPages.take, (pages, checks, ref, handle) => pages.take(checks.ref(ref), checks.handle(handle)))
  serve(CH.agentPages.input, (pages, checks, ref, input) => {
    const own = checks.input(input)
    return own ? pages.input(checks.ref(ref), own) : badInput
  })
  serve(CH.agentPages.giveBack, (pages, checks, ref, handle, options) =>
    pages.giveBack(checks.ref(ref), checks.handle(handle), checks.returning(options))
  )
  serve(CH.agentPages.answerAsk, (pages, checks, ref, handle, ask, allow) =>
    pages.answerAsk(checks.ref(ref), checks.handle(handle), checks.place(ask), allow === true)
  )
  serve(CH.agentPages.stop, (pages, checks, ref, handle) => pages.stopByUser(checks.ref(ref), checks.handle(handle)))
  serve(CH.agentPages.reopen, (pages, checks, ref) => pages.reopen(checks.ref(ref)))
  serve(CH.agentPages.useSignIn, (pages, checks, ref, handle, site) =>
    pages.useSignIn(checks.ref(ref), checks.handle(handle), checks.id(site))
  )
  serve(CH.agentPages.signIns, (pages) => pages.signIns())
  serve(CH.agentPages.setSignInRule, (pages, checks, site, id, automatic) =>
    pages.setSignInRule(checks.id(site), checks.id(id), automatic === true)
  )
  serve(CH.agentPages.removeSignIn, (pages, checks, site) => pages.removeSignIn(checks.id(site)))
  serve(CH.agentPages.removeAllSignIns, (pages) => pages.removeAllSignIns())
  serve(CH.agentPages.privateSites, (pages) => pages.privateSites())
  serve(CH.agentPages.addPrivateSite, (pages, checks, site) => pages.addPrivateSite(checks.id(site)))
  serve(CH.agentPages.removePrivateSite, (pages, checks, site) => pages.removePrivateSite(checks.id(site)))
}
