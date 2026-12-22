// Pomade — T-387 (E-057): sends a review's comments to the session in an agent tab, through the code of
// `agentTabs.sendText` (`sendTextToAgent`), and follows the session until it has answered (`delivery.ts`).
//
// One delivery per review, one try at a time. Only `sent: true` marks the comments sent, and a delivery
// that got it is never tried again, so the message arrives once. A session that needs the user gets nothing
// typed: the delivery waits and is tried again when the session's state changes. The text is written anew
// for every try, so it names the file as it is called by then.

import { nanoid } from 'nanoid'
import { AGENT_PROMPT_MAX, type AgentTabInfo } from 'pomade-kit/protocol'

import { commentsMessage, markSent, subjectKey, unsentComments, type ReviewSubject } from '@shared/doc-comments'
import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { cleanIpcError } from '../../lib/ipc-errors'
import { sendTextToAgent } from '../agents/agent-tab-send'
import { currentAgentTabs } from '../agents/agent-tabs'
import { findDocChannelsFor } from '../editor/doc-buffers'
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

const refuse = (d: Delivery, reason: RefusalReason, detail?: string): Delivery => ({ ...d, phase: 'refused', reason, detail })

async function attempt(id: string): Promise<void> {
  const start = entryOf(id)
  if (!start) return
  const [key, { review }, delivery] = start
  const text = commentsMessage({ ...review, note: delivery.note }, delivery.ns, hasUnsavedEdits(review.subject))
  if (text.length > AGENT_PROMPT_MAX) {
    const count = (n: number): string => n.toLocaleString('en-US')
    setDelivery(key, refuse(delivery, 'too-long', `${count(text.length)} of ${count(AGENT_PROMPT_MAX)} characters`))
    return
  }
  // Read before the text goes in: right after it the session may be at work on it already.
  const before = currentAgentTabs().find((t) => t.tabId === delivery.tabId)?.state ?? 'exited'
  setDelivery(key, { ...delivery, phase: 'sending' })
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
      updateReview(nowKey, (r) => markSent(r, d.ns, d.note, Date.now()))
      setDelivery(nowKey, sent(d, before))
    } else if (d.cancelled) setDelivery(nowKey, null)
    else setDelivery(nowKey, result.reason === 'needs-you' ? { ...d, phase: 'waiting', waited: true } : refuse(d, result.reason))
    return
  }
  if (d.cancelled) setDelivery(nowKey, null)
  else if (outcome.error.code === 'not-found') setDelivery(nowKey, refuse(d, 'closed'))
  else if (outcome.error.code === 'not-ready') setDelivery(nowKey, refuse(d, 'not-ready'))
  else setDelivery(nowKey, refuse(d, 'failed', outcome.error.message))
}

/** Send everything of the subject's review that is not sent yet to the session in `tab`. */
export function sendComments(subject: ReviewSubject, tab: AgentTabInfo): void {
  const key = subjectKey(subject)
  const entry = reviewEntry(key)
  if (!entry || isPending(entry.delivery)) return
  const ns = unsentComments(entry.review).map((c) => c.n)
  if (ns.length === 0 && !entry.review.note.trim()) return
  const id = nanoid()
  setDelivery(key, {
    id,
    tabId: tab.tabId,
    sessionId: tab.sessionId,
    title: tab.title,
    phase: 'sending',
    ns,
    note: entry.review.note,
    ours: false,
    lull: false,
    waited: false,
    cancelled: false
  })
  void attempt(id)
}

/** "Don't send". A try that is under way may still get through; then the comments show as sent. */
export function cancelDelivery(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  const d = reviewEntry(key)?.delivery
  if (d?.phase === 'waiting') setDelivery(key, null)
  else if (d?.phase === 'sending') setDelivery(key, { ...d, cancelled: true })
}

export function dismissDelivery(subject: ReviewSubject): void {
  const key = subjectKey(subject)
  if (!isPending(reviewEntry(key)?.delivery ?? null)) setDelivery(key, null)
}

/** Bring the session's tab to the front. */
export function openSession(tabId: string): void {
  const tab = currentAgentTabs().find((t) => t.tabId === tabId)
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

  const step = (key: string, d: Delivery, tabs: readonly AgentTabInfo[]): void => {
    const tab = tabs.find((t) => t.tabId === d.tabId)
    if (d.phase === 'waiting') {
      const state = tab?.state ?? 'exited'
      if (state !== 'needs-you' && seen.get(d.id) !== state) void attempt(d.id)
      seen.set(d.id, state)
      return
    }
    // The user has the answer in front of them.
    if ((d.phase === 'replied' || d.phase === 'finished') && tab && inFront(tab)) return setDelivery(key, null)
    if (!isFollowed(d)) return
    const moved = tab && d.sessionId !== null && tab.sessionId !== null && tab.sessionId !== d.sessionId
    const next = follow(d, !tab || moved ? 'exited' : tab.state)
    const title = tab?.title ?? d.title
    if (next.phase === d.phase && next.lull === d.lull && title === d.title) return
    setDelivery(key, { ...next, title })
    if (next.lull && !d.lull) {
      clearTimeout(lulls.get(d.id))
      lulls.set(
        d.id,
        setTimeout(() => {
          lulls.delete(d.id)
          const now = entryOf(d.id)
          if (now) setDelivery(now[0], follow(now[2], 'lull-over'))
        }, LULL_MS)
      )
    } else if (!next.lull) {
      clearTimeout(lulls.get(d.id))
      lulls.delete(d.id)
    }
  }

  const sync = (): void => {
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
    for (const timer of lulls.values()) clearTimeout(timer)
  }
}
