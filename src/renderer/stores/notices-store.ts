// Pomade — E-032 notices-store (renderer). Every notice posted this run — by an app frame
// or a backend (`notices.post`), or through the closed-Pomade queue — newest last, and the notice toasts on
// screen. Runtime-only: the list starts empty each launch (queued notices arrive at launch). A
// command's notice — on the socket or queued — belongs to the project of the terminal tab it ran in
// (`commandProject`), else to the Workspace project. A notice posted with a key replaces its source's
// notice of that key and can be withdrawn (T-383).

import { create } from 'zustand'
import { nanoid } from 'nanoid'

import type { CommandTab } from 'pomade-kit/protocol'

import type { DrainedQueueItem, Id } from '@shared/types'
import {
  admitToast,
  appendNotice,
  commandProject,
  NOTICES_PANEL_KEY,
  unreadCounts,
  withoutNotices,
  withPostingProject,
  noticeProject,
  noticeWithKey,
  repeatsNotice,
  withdrawn,
  type AnyNoticeAction,
  type Notice,
  type NoticeToast
} from '../modules/notices/notice-model'
import { useAppSettingsStore } from './app-settings-store'
import { stripTarget, useMarksStore } from './marks-store'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'

export interface NoticeInput {
  source: string
  title: string
  body?: string
  action?: AnyNoticeAction
  key?: string
  /** The project the notice was posted from: it belongs there unless its action names another, and an action without a `projectId` opens there. */
  postingProject: string
  /** Epoch ms; default now. */
  postedAt?: number
}

interface NoticesState {
  notices: Notice[]
  toasts: NoticeToast[]
  /** Add a notice and show it. One whose `key` the source has listed replaces that notice: the same
   *  title, body and action change nothing; anything else is news — unread, on top, with a toast. */
  post: (input: NoticeInput) => Notice
  /** Take back `source`'s notice with `key`: its row, its toast and its count go. */
  withdraw: (source: string, key: string) => void
  dismissToast: (toastId: string) => void
  /** Mute a source: its toasts go at once; its notices stay listed. */
  mute: (source: string) => void
  markRead: (noticeId: string) => void
  markAllRead: () => void
  /** Delete these notices (and a toast showing one of them). */
  remove: (noticeIds: readonly string[]) => void
  clear: () => void
}

export const useNoticesStore = create<NoticesState>((set, get) => ({
  notices: [],
  toasts: [],
  post: (input) => {
    const listed = noticeWithKey(get().notices, input.source, input.key)
    if (listed && repeatsNotice(listed, input)) return listed
    const action = withPostingProject(input.action, input.postingProject)
    const notice: Notice = {
      id: listed?.id ?? nanoid(),
      source: input.source,
      title: input.title,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(action !== undefined ? { action } : {}),
      ...(input.key !== undefined ? { key: input.key } : {}),
      projectId: noticeProject(input.action, input.postingProject),
      postedAt: input.postedAt ?? Date.now(),
      read: false
    }
    const muted = useAppSettingsStore.getState().mutedNoticeSources
    set((s) => ({ notices: appendNotice(s.notices, notice), toasts: admitToast(s.toasts, notice, nanoid(), muted) }))
    return notice
  },
  withdraw: (source, key) => {
    const listed = noticeWithKey(get().notices, source, key)
    if (listed) set((s) => withdrawn(s.notices, s.toasts, listed.id))
  },
  dismissToast: (toastId) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== toastId) })),
  mute: (source) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.source !== source) }))
    void useAppSettingsStore.getState().setNoticeSourceMuted(source, true)
  },
  markRead: (noticeId) =>
    set((s) => ({ notices: s.notices.map((n) => (n.id === noticeId && !n.read ? { ...n, read: true } : n)) })),
  markAllRead: () => set((s) => ({ notices: s.notices.map((n) => (n.read ? n : { ...n, read: true })) })),
  remove: (noticeIds) => set((s) => withoutNotices(s.notices, s.toasts, noticeIds)),
  clear: () => set({ notices: [], toasts: [] })
}))

// The Notices icon's badge: every unread notice — those of unmuted sources a mark from the source
// `notices`, those of muted sources a quiet mark from `notices-muted`, so the badge counts them all
// and is grey only when every unread notice is muted.
function markUnread(): void {
  const counts = unreadCounts(useNoticesStore.getState().notices, useAppSettingsStore.getState().mutedNoticeSources)
  const target = stripTarget(NOTICES_PANEL_KEY)
  useMarksStore.getState().setMark(target, 'notices', { count: counts.unmuted, urgent: false })
  useMarksStore.getState().setMark(target, 'notices-muted', { count: counts.muted, urgent: false, quiet: true })
}
useNoticesStore.subscribe((s, prev) => {
  if (s.notices !== prev.notices) markUnread()
})
useAppSettingsStore.subscribe((s, prev) => {
  if (s.mutedNoticeSources !== prev.mutedNoticeSources) markUnread()
})

/** T-332 — the project a command's notice is posted from, against the stores now. */
export function commandProjectNow(origin: CommandTab | undefined): Id {
  return commandProject(origin, useTabsStore.getState().tabsByProject, useWorkspaceStore.getState().projects)
}

/** Resolves once the workspace's projects are loaded (at once when they are). */
function workspaceLoaded(): Promise<void> {
  if (useWorkspaceStore.getState().hydrated) return Promise.resolve()
  return new Promise((resolve) => {
    const off = useWorkspaceStore.subscribe((s) => {
      if (!s.hydrated) return
      off()
      resolve()
    })
  })
}

/** E-032 — serve the closed-Pomade queue: what was queued while Pomade was closed shows now, and
 *  anything posted while it runs as it lands. A backend's notice, or a command's from outside a
 *  Pomade terminal tab, belongs to the Workspace project; one that names its command's tab waits for
 *  the workspace's projects to load (the queue is drained at launch), so its project is known.
 *  Notices show, and withdrawals take them back, in posting order. Mounted once, in `App`. */
export function startNoticeQueue(): () => void {
  const off = window.pomade.notices.onQueued(serveQueued)
  void window.pomade.notices.attach().then(serveQueued)
  return off
}

/** Everything that waits for its turn, last one last. */
let order: Promise<void> = Promise.resolve()

function serveQueued(queued: DrainedQueueItem[]): void {
  const ready = queued.some((q) => 'origin' in q) ? workspaceLoaded() : Promise.resolve()
  order = order.then(() => ready).then(() => {
    for (const q of queued) {
      if ('withdraw' in q) {
        useNoticesStore.getState().withdraw(q.source, q.withdraw)
        continue
      }
      useNoticesStore.getState().post({
        source: q.source,
        title: q.title,
        ...(q.body !== undefined ? { body: q.body } : {}),
        ...(q.action !== undefined ? { action: q.action } : {}),
        ...(q.key !== undefined ? { key: q.key } : {}),
        postingProject: commandProjectNow(q.origin),
        postedAt: Date.parse(q.postedAt)
      })
    }
  })
}

/** T-383 — run `act`, a call about a notice with a key, after what is in the queue now: a notice posted
 *  while Pomade was closed must not come back after its withdrawal, nor replace a later post. */
export async function afterQueuedNotices(act: () => void): Promise<void> {
  // A queue that cannot be read holds nothing up.
  serveQueued(await window.pomade.notices.attach().catch(() => []))
  const turn = order.then(act)
  order = turn.catch(() => undefined)
  await turn
}
