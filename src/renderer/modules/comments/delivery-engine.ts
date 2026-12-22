// Pomade — T-387 (E-057): sends a review's comments to the session in an agent tab, through the code of
// `agentTabs.sendText` (`sendTextToAgent`), and follows the session until it has answered (`delivery.ts`).
//
// One delivery per review, one try at a time. Only `sent: true` marks the comments sent, and a delivery
// that got it is never tried again, so the message arrives once. A session that needs the user gets nothing
// typed: the delivery waits and is tried again when the session's state changes. The text is written anew
// for every try, so it names the file as it is called by then.

import { nanoid } from 'nanoid'
import { AGENT_PROMPT_MAX, type AgentTabInfo } from 'pomade-kit/protocol'

import {
  commentsMessage,
  finishMessage,
  finishReview,
  isFinishable,
  markSent,
  SESSION_CLOSE_DELAY_MS,
  shotsOf,
  subjectKey,
  takeOf,
  type Review,
  type ReviewSubject,
  type Take
} from '@shared/doc-comments'
import type { TerminalTab } from '@shared/types'
import { useToastStore } from '../../hooks/useToast'
import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { cleanIpcError } from '../../lib/ipc-errors'
import { sendTextToAgent } from '../agents/agent-tab-send'
import { currentAgentTabs } from '../agents/agent-tabs'
import { findDocChannelsFor } from '../editor/doc-buffers'
import { docAbsolutePath } from '../editor/doc-io'
import { closingAfter, restRefusal, stay, whileClosing } from './closing'
import { follow, isFollowed, isPending, LULL_MS, sent, type Delivery, type RefusalReason } from './delivery'
import { reviewEntry, setDelivery, updateReview, useReviewStore, type ReviewEntry } from './review-store'

/** A waiting delivery is also tried this often: an input box hidden behind a menu is no state of its own. */
const WAITING_RETRY_MS = 5000

function hasUnsavedEdits(subject: ReviewSubject): boolean {
  if (subject.kind !== 'file') return false
  return findDocChannelsFor(subject.path).some((ch) => {
    const text = ch.pageText()
    return text !== null && text !== 'as-shown' && text.unsaved
  })
}

/** The delivery's entry now: a rename may have re-keyed it. */
function entryOf(id: string): [key: string, entry: ReviewEntry, delivery: Delivery] | null {
  for (const [key, entry] of Object.entries(useReviewStore.getState().entries)) {
    if (entry.delivery?.id === id) return [key, entry, entry.delivery]
  }
  return null
}

export const refuse = (d: Delivery, reason: RefusalReason, detail?: string): Delivery => ({ ...d, phase: 'refused', reason, detail })

/** Change the delivery `id`; null when it is gone. */
export function changeDelivery(id: string, step: (d: Delivery) => Delivery): Delivery | null {
  const at = entryOf(id)
  if (!at) return null
  const next = step(at[2])
  setDelivery(at[0], next)
  return next
}

/** Where the screenshots of the comments that go are, by id. */
async function shotPathsOf({ review }: ReviewEntry, { ns }: Take): Promise<Record<string, string>> {
  const ids = shotsOf(review.comments.filter((c) => ns.includes(c.n)))
  return ids.length === 0 ? {} : window.pomade.comments.shotPaths(ids).catch(() => ({}))
}

/** The review as the message names it: a file by its full path, since the session may run in any folder. */
function named(review: Review): Review {
  const { subject } = review
  if (subject.kind !== 'file') return review
  return { ...review, subject: { ...subject, path: docAbsolutePath(subject.path, useWorkspaceStore.getState().root) } }
}

/** One try to send the delivery `id`. */
export async function attempt(id: string): Promise<void> {
  const asked = entryOf(id)
  if (!asked) return
  // No other try begins while the screenshots are looked up.
  setDelivery(asked[0], { ...asked[2], phase: 'sending' })
  const shots = await shotPathsOf(asked[1], asked[2])
  const start = entryOf(id)
  if (!start) return
  const [key, { review }, delivery] = start
  if (delivery.cancelled) return setDelivery(key, null)
  const about = named(review)
  const text = delivery.end ? finishMessage(about) : commentsMessage(about, delivery, hasUnsavedEdits(review.subject), shots)
  if (text.length > AGENT_PROMPT_MAX) {
    const count = (n: number): string => n.toLocaleString('en-US')
    setDelivery(key, refuse(delivery, 'too-long', `${count(text.length)} of ${count(AGENT_PROMPT_MAX)} characters`))
    return
  }
  // Read before the text goes in: right after it the session may be at work on it already.
  const before = currentAgentTabs().find((t) => t.tabId === delivery.tabId)?.state ?? 'exited'
  const outcome = await sendTextToAgent({
    tabId: delivery.tabId,
    text,
    ...(delivery.sessionId === null ? {} : { sessionId: delivery.sessionId })
  }).catch((err: unknown) => ({ ok: false as const, error: { code: 'failed', message: cleanIpcError(err) } }))

  const end = entryOf(id)
  if (!end) return
  const [nowKey, , d] = end
  if (outcome.ok) {
    const result = outcome.value as { sent: true } | { sent: false; reason: Exclude<RefusalReason, 'closed'> | 'needs-you' }
    if (result.sent) {
      if (d.end) updateReview(nowKey, (r) => finishReview(r, d.resolved))
      else updateReview(nowKey, (r) => withSession(markSent(r, d, Date.now()), d))
      setDelivery(nowKey, d.end === 'finish' ? null : sent(d, before))
      if (d.end === 'finish') toast('Review finished. The session was told.')
    } else if (d.cancelled) setDelivery(nowKey, null)
    else setDelivery(nowKey, result.reason === 'needs-you' ? { ...d, phase: 'waiting', waited: true } : refuse(d, result.reason))
    return
  }
  if (d.cancelled) setDelivery(nowKey, null)
  else if (outcome.error.code === 'not-found') setDelivery(nowKey, refuse(d, 'closed'))
  else if (outcome.error.code === 'not-ready') setDelivery(nowKey, refuse(d, 'not-ready'))
  else setDelivery(nowKey, refuse(d, 'failed', outcome.error.message))
}

const toast = (message: string): void => useToastStore.getState().push(message)

const withSession = (r: Review, { tabId, sessionId, startedHere }: Delivery): Review => ({
  ...r,
  session: { tabId, sessionId, startedHere: startedHere === true || (r.session?.tabId === tabId && r.session.startedHere) }
})

type To = Pick<Delivery, 'tabId' | 'sessionId' | 'title' | 'phase' | 'startedHere'>

/** A delivery of everything of the subject's review that is not sent yet, as it is now: its id, or null when
 *  there is nothing to send or another one is on its way. */
export function beginDelivery(subject: ReviewSubject, to: To): string | null {
  const key = subjectKey(subject)
  const entry = reviewEntry(key)
  if (!entry || isPending(entry.delivery)) return null
  const take = takeOf(entry.review)
  if (take.ns.length === 0 && !take.note.trim()) return null
  return begin(key, to, { ...take, end: null })
}

function begin(key: string, to: To, what: Take & Pick<Delivery, 'end'>): string {
  const id = nanoid()
  setDelivery(key, {
    ...to,
    id,
    ...what,
    ours: false,
    lull: false,
    waited: false,
    cancelled: false
  })
  return id
}

const inTab = (tab: AgentTabInfo): To => ({ tabId: tab.tabId, sessionId: tab.sessionId, title: tab.title, phase: 'sending' })

/** Send everything of the subject's review that is not sent yet to the session in `tab`. */
export function sendComments(subject: ReviewSubject, tab: AgentTabInfo): void {
  const id = beginDelivery(subject, inTab(tab))
  if (id !== null) void attempt(id)
}

/** The open tab that is still on the review's session and can be told that the review is finished. */
export function sessionTab(r: Review, tabs: readonly AgentTabInfo[]): AgentTabInfo | null {
  const { session } = r
  const tab = session && tabs.find((t) => t.tabId === session.tabId && t.state !== 'exited')
  return tab && (session.sessionId === null || tab.sessionId === session.sessionId) ? tab : null
}

const terminalTab = (tab: AgentTabInfo): TerminalTab | undefined =>
  useTabsStore.getState().tabsByProject[tab.projectId]?.find((t): t is TerminalTab => t.id === tab.tabId && t.kind === 'agent')

/** An app opened the tab: Pomade does not close it. */
export const isAppsTab = (tab: AgentTabInfo): boolean => terminalTab(tab)?.startedByApp !== undefined

/** "Finish review", and with `close` "Finish and close session". The review goes once the session was told;
 *  without a session to tell, at once. */
export function finish(subject: ReviewSubject, close: boolean): void {
  const key = subjectKey(subject)
  const entry = reviewEntry(key)
  if (!entry || isPending(entry.delivery) || !isFinishable(entry.review)) return
  const resolved = entry.review.comments.map((c) => c.n)
  const tab = sessionTab(entry.review, currentAgentTabs())
  if (tab) {
    const end = close && !isAppsTab(tab) ? 'close' : 'finish'
    return void attempt(begin(key, inTab(tab), { ns: [], counts: [], resolved, note: '', end }))
  }
  updateReview(key, (r) => finishReview(r, resolved))
  setDelivery(key, null)
  toast('Review finished. Its session is not open, so it was not told.')
}

/** "Keep open": the tab does not close any more. */
export function keepSessionOpen(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  if (reviewEntry(key)?.delivery?.end !== 'close') return
  setDelivery(key, null)
  toast('The session stays open.')
}

/** The delivery `id` while its tab's minute runs, and the tab; null once anything ended that. */
function closingNow(id: string): { key: string; d: Delivery; tab: AgentTabInfo } | null {
  const now = entryOf(id)
  const tab = now && currentAgentTabs().find((t) => t.tabId === now[2].tabId)
  return now && tab && now[2].phase === 'closing' ? { key: now[0], d: now[2], tab } : null
}

/** Whether the tab may still close. If not, it stays open and the strip says why. */
async function mayClose(id: string): Promise<boolean> {
  const at = closingNow(id)
  const term = at && terminalTab(at.tab)
  if (!term) return false
  const rest = await window.pomade.pty.agentRest(term.termId).catch(() => 'busy' as const)
  const now = closingNow(id)
  if (!now) return false
  // Another document's comments may be on their way to the same session.
  const wanted = Object.values(useReviewStore.getState().entries).some(
    ({ delivery: d }) => d !== null && d.id !== id && d.tabId === now.tab.tabId && (isPending(d) || isFollowed(d))
  )
  const refusal = restRefusal(rest) ?? (wanted ? 'working' : null)
  if (refusal) setDelivery(now.key, stay(now.d, refusal))
  return refusal === null
}

/** A session with a text of the user's in its input box reads as one that needs them: say what it is. */
async function nameDraft(id: string): Promise<void> {
  const stays = (): [key: string, d: Delivery, term: TerminalTab] | null => {
    const now = entryOf(id)
    const tab = now?.[2].stays === 'needs-you' && currentAgentTabs().find((t) => t.tabId === now[2].tabId)
    const term = tab ? terminalTab(tab) : undefined
    return now && term ? [now[0], now[2], term] : null
  }
  const term = stays()?.[2]
  if (!term || (await window.pomade.pty.agentRest(term.termId).catch(() => 'busy')) !== 'draft') return
  const now = stays()
  if (now) setDelivery(now[0], stay(now[1], 'draft'))
}

/** Close the tab as its × does once confirmed, and set its session Done where the agents app is there. */
async function closeSession(id: string): Promise<void> {
  if (!(await mayClose(id))) return
  const at = closingNow(id)
  if (!at) return
  setDelivery(at.key, null)
  useTabsStore.getState().closeTab(at.tab.projectId, at.tab.tabId)
  const { sessionId } = at.tab
  const done = sessionId !== null && (await window.pomade.comments.sessionDone(sessionId).catch(() => false))
  toast(done ? 'Session closed. You can resume it from Sessions.' : 'Session closed.')
}

/** "Don't send". A try that is under way may still get through; then the comments show as sent. */
export function cancelDelivery(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  const d = reviewEntry(key)?.delivery
  if (d?.phase === 'waiting' || d?.phase === 'starting') setDelivery(key, null)
  else if (d?.phase === 'sending') setDelivery(key, { ...d, cancelled: true })
}

export function dismissDelivery(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  if (!isPending(reviewEntry(key)?.delivery ?? null)) setDelivery(key, null)
}

/** Bring the session's tab to the front. */
export function openSession(tabId: string): void {
  // Any tab: one whose agent ended is a terminal, and shows why.
  const tab = Object.values(useTabsStore.getState().tabsByProject)
    .flat()
    .find((t) => t.id === tabId)
  if (!tab) return
  const ws = useWorkspaceStore.getState()
  if (ws.activeProjectId !== tab.projectId) ws.setActiveProject(tab.projectId)
  useTabsStore.getState().setActive(tab.projectId, tabId)
}

const inFront = (tab: AgentTabInfo): boolean =>
  useWorkspaceStore.getState().activeProjectId === tab.projectId &&
  useTabsStore.getState().activeTabByProject[tab.projectId] === tab.tabId

/** Follow the sessions that have comments, and retry the deliveries that wait. Mounted once, in `App`. */
export function startCommentDeliveries(): () => void {
  const lulls = new Map<string, ReturnType<typeof setTimeout>>()
  const seen = new Map<string, string>()
  const minutes = new Map<string, ReturnType<typeof setTimeout>>()
  let closeDelay = SESSION_CLOSE_DELAY_MS
  void window.pomade.comments.closeDelay().then((ms) => (closeDelay = ms))

  /** The minute has begun: look at the tab now, and again when it is over. */
  const startMinute = (d: Delivery): void => {
    void mayClose(d.id)
    minutes.set(
      d.id,
      setTimeout(() => {
        minutes.delete(d.id)
        void closeSession(d.id)
      }, closeDelay)
    )
  }

  const step = (key: string, d: Delivery, tabs: readonly AgentTabInfo[]): void => {
    const tab = tabs.find((t) => t.tabId === d.tabId)
    // The user opened the tab before the end of the review went: it goes, and the tab stays open.
    if (d.end === 'close' && isPending(d) && tab && inFront(tab)) return setDelivery(key, { ...d, end: 'finish' })
    if (d.phase === 'sending') return
    if (d.phase === 'starting') {
      const waited = tab?.state === 'needs-you'
      if (waited !== d.waited) setDelivery(key, { ...d, waited })
      return
    }
    if (d.phase === 'waiting') {
      const state = tab?.state ?? 'exited'
      if (state !== 'needs-you' && seen.get(d.id) !== state) void attempt(d.id)
      seen.set(d.id, state)
      return
    }
    // Opened, the tab stays open; closed by hand, there is nothing left to do.
    if (d.end === 'close' && d.phase !== 'refused' && (!tab || inFront(tab))) return setDelivery(key, null)
    // The user has the answer in front of them.
    if ((d.phase === 'replied' || d.phase === 'finished') && tab && inFront(tab)) return setDelivery(key, null)
    const moved = tab && d.sessionId !== null && tab.sessionId !== null && tab.sessionId !== d.sessionId
    if (d.phase === 'closing' && tab) {
      const now = whileClosing(d, moved ? 'exited' : tab.state)
      setDelivery(key, now)
      if (now.stays === 'needs-you') void nameDraft(d.id)
      return
    }
    if (!isFollowed(d)) return
    // The first prompt of a tab binds its session a moment later.
    if (d.sessionId === null && tab?.sessionId) {
      return setDelivery(key, { ...d, sessionId: tab.sessionId })
    }
    const next = closingAfter(follow(d, !tab || moved ? 'exited' : tab.state), Date.now(), closeDelay)
    const title = tab?.title ?? d.title
    if (next.phase === d.phase && next.lull === d.lull && title === d.title) return
    setDelivery(key, { ...next, title })
    if (next.phase === 'closing') startMinute(next)
    if (next.stays === 'needs-you') void nameDraft(next.id)
    if (next.lull && !d.lull) {
      clearTimeout(lulls.get(d.id))
      lulls.set(
        d.id,
        setTimeout(() => {
          lulls.delete(d.id)
          const now = entryOf(d.id)
          if (now) setDelivery(now[0], closingAfter(follow(now[2], 'lull-over'), Date.now(), closeDelay))
        }, LULL_MS)
      )
    } else if (!next.lull) {
      clearTimeout(lulls.get(d.id))
      lulls.delete(d.id)
    }
  }

  /** The first prompt of a tab binds its session a moment later: then the review knows it too. */
  const bindSessions = (): void => {
    for (const [key, { review }] of Object.entries(useReviewStore.getState().entries)) {
      const { session } = review
      if (session?.sessionId !== null) continue
      const sessionId = currentAgentTabs().find((t) => t.tabId === session.tabId)?.sessionId
      if (sessionId) updateReview(key, (r) => ({ ...r, session: { ...session, sessionId } }))
    }
  }

  const sync = (): void => {
    bindSessions()
    const open = Object.entries(useReviewStore.getState().entries).filter(([, e]) => e.delivery !== null)
    if (open.length === 0) {
      seen.clear()
      return
    }
    const tabs = currentAgentTabs()
    for (const [key, { delivery }] of open) if (delivery) step(key, delivery, tabs)
  }

  const offs = [
    useAgentLiveStore.subscribe(sync),
    useTabsStore.subscribe((s, prev) => {
      if (s.tabsByProject !== prev.tabsByProject || s.activeTabByProject !== prev.activeTabByProject) sync()
    }),
    useWorkspaceStore.subscribe((s, prev) => {
      if (s.activeProjectId !== prev.activeProjectId) sync()
    }),
    useReviewStore.subscribe(sync)
  ]
  const retry = setInterval(() => {
    const tabs = currentAgentTabs()
    for (const { delivery: d } of Object.values(useReviewStore.getState().entries)) {
      if (d?.phase === 'waiting' && tabs.find((t) => t.tabId === d.tabId)?.state !== 'needs-you') void attempt(d.id)
    }
  }, WAITING_RETRY_MS)
  return () => {
    for (const off of offs) off()
    clearInterval(retry)
    for (const timer of [...lulls.values(), ...minutes.values()]) clearTimeout(timer)
  }
}
