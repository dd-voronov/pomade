// Pomade — E-032: the notices model, pure. A notice is kept in the list (newest last, capped) and
// shown as a toast — unless its source is muted. A notice keeps the project it belongs to (the one
// it was posted from, else the one it names), and so does its action. A burst from one source is ONE
// toast: while a source's toast is up, each new notice from it takes the toast over (the newest
// shows) and counts the rest ("4 more from Runner"), so a storm never stacks toasts. A notice posted
// with a key is the one its source names: posted again it replaces itself, and it can be withdrawn. A click on a
// toast never leaves the project in front (`toastRunsAction`). The toast list is what the toast host draws.

import { sameNoticeContent, type CommandTab, type NoticeAction } from 'pomade-kit/protocol'

import { publicProjectId } from '@shared/group-sessions'
import { WORKSPACE_PROJECT_ID, type Id, type Project, type RevealNoticeAction, type Tab } from '@shared/types'

/** What a click on a notice does: an app's or command's (the kit's), or one Pomade's own notices add. */
export type AnyNoticeAction = NoticeAction | RevealNoticeAction

/** One notice as Pomade keeps it. */
export interface Notice {
  id: string
  /** The poster: an app id, or a platform command's name (`pomade-git`). */
  source: string
  title: string
  body?: string
  action?: AnyNoticeAction
  /** The source's own name for the notice (T-383); two sources' same key are two notices. */
  key?: string
  /** The project the notice belongs to: the one its action names, else the one it was posted from. */
  projectId: string
  /** Epoch ms. */
  postedAt: number
  read: boolean
}

/** A toast on screen: the notice it shows. */
export interface NoticeToast {
  /** Stable while the toast is up. */
  id: string
  source: string
  /** The newest notice of the burst — the one it shows and opens. */
  noticeId: string
  /** The earlier notices of the same burst it stands for, oldest first ("4 more"). */
  earlier: string[]
  /** Bumped whenever the toast's content changes (its timer restarts). */
  seq: number
}

/** The Notices panel's strip key (its icon carries the unread count). */
export const NOTICES_PANEL_KEY = 'notices'

/** The most notices the list keeps; older ones fall off. */
export const NOTICES_MAX = 200
/** How long a notice toast stays (ms), unless hovered. */
export const NOTICE_TOAST_MS = 6000

/** The action as the notice keeps it: one without a `projectId` belongs to `postingProject` — the
 *  project the notice was posted from — so its click opens there whichever project is in front. */
export function withPostingProject(action: AnyNoticeAction | undefined, postingProject: string): AnyNoticeAction | undefined {
  if (!action || action.kind === 'revealInFinder' || namedProject(action) !== undefined) return action
  if (action.kind !== 'openPage') return { ...action, projectId: postingProject }
  // A screen belongs to no project.
  return 'tab' in action.page ? { ...action, page: { tab: { ...action.page.tab, projectId: postingProject } } } : action
}

/** The project an action names: a page's own, when it is a tab. */
function namedProject(action: AnyNoticeAction | undefined): string | undefined {
  if (!action || action.kind === 'revealInFinder') return undefined
  if (action.kind !== 'openPage') return action.projectId
  return 'tab' in action.page ? action.page.tab.projectId : undefined
}

/** The project a notice belongs to: the one its action names, else the one it was posted from. */
export function noticeProject(action: AnyNoticeAction | undefined, postingProject: string): string {
  return namedProject(action) ?? postingProject
}

/** The words a notice shows for its click action, when it is not an opening of Pomade's own tab; null for those. */
export function noticeActionLabel(action: AnyNoticeAction | undefined): string | null {
  return action?.kind === 'revealInFinder' ? 'Reveal in Finder' : null
}

/** The project a command's notice is posted from (T-332). A command run in a terminal tab of a
 *  project posts that project's notice; anything else — a command from Terminal.app, an app's
 *  attached terminal, a keeper, a backend — posts a Workspace notice (PLATFORM rule 9), even when its
 *  folder sits inside a project. The command names its tab by its origin: the project that holds the
 *  tab now (a tab can be dragged to another project) when it is a terminal or agent tab; the Workspace
 *  project when it is any other kind. A tab Pomade does not hold (closed, or its project's tabs not
 *  loaded yet) falls back to the project the tab was opened in, when that still exists. A group's
 *  session (T-403) posts a Workspace notice. */
export function commandProject(
  origin: CommandTab | undefined,
  tabsByProject: Readonly<Record<Id, readonly Pick<Tab, 'id' | 'kind'>[] | undefined>>,
  projects: readonly Pick<Project, 'id'>[]
): Id {
  if (!origin) return WORKSPACE_PROJECT_ID
  for (const [projectId, tabs] of Object.entries(tabsByProject)) {
    const tab = tabs?.find((t) => t.id === origin.tabId)
    if (tab) return tab.kind === 'terminal' || tab.kind === 'agent' ? publicProjectId(projectId) : WORKSPACE_PROJECT_ID
  }
  const named = origin.projectId
  if (named !== undefined && (named === WORKSPACE_PROJECT_ID || projects.some((p) => p.id === named))) return named
  return WORKSPACE_PROJECT_ID
}

/** The project's name as a notice shows it; null when no project is known by that id (a notice
 *  from a project since removed shows no name). */
export function projectLabel(projectId: string | undefined, projects: readonly Project[]): string | null {
  if (projectId === undefined) return null
  if (projectId === WORKSPACE_PROJECT_ID) return 'Workspace'
  return projects.find((p) => p.id === projectId)?.name ?? null
}

/** Does a click on the notice's toast run its action? Only when the notice has one and belongs to
 *  the project in front — an action that opens nothing in a project (Reveal in Finder) runs from
 *  any project; otherwise the click shows the Notices panel in that project, which stays in
 *  front — a click on the notice's row there switches to its project and runs the action. */
export function toastRunsAction(notice: Pick<Notice, 'action' | 'projectId'>, activeProjectId: string): boolean {
  if (notice.action?.kind === 'revealInFinder') return true
  return notice.action !== undefined && notice.projectId === activeProjectId
}

/** The notice `source` posted with `key`, while it is listed. */
export function noticeWithKey(notices: readonly Notice[], source: string, key: string | undefined): Notice | undefined {
  return key === undefined ? undefined : notices.find((n) => n.key === key && n.source === source)
}

/** Does a post for a key `posted` holds say the same (title, body, action)? An action that names no
 *  project is `posted`'s own: a frame may post it again from another project. */
export function repeatsNotice(posted: Notice, again: Pick<Notice, 'title' | 'body' | 'action'>): boolean {
  const said = (n: Pick<Notice, 'title' | 'body' | 'action'>): Parameters<typeof sameNoticeContent>[0] => ({
    title: n.title,
    body: n.body,
    // Only an app's or a command's notice has a key, and theirs are the kit's actions.
    action: withPostingProject(n.action, posted.projectId) as NoticeAction | undefined
  })
  return sameNoticeContent(said(posted), said(again))
}

/** The list after `notice` arrives: appended — a replaced notice (the same id) leaves its place — the
 *  oldest dropped beyond `NOTICES_MAX`. */
export function appendNotice(notices: readonly Notice[], notice: Notice): Notice[] {
  const next = [...notices.filter((n) => n.id !== notice.id), notice]
  return next.length > NOTICES_MAX ? next.slice(next.length - NOTICES_MAX) : next
}

/** The toasts after `notice` arrives: none for a muted source; the source's toast taken over
 *  when one is up (coalescing); else a new toast. */
export function admitToast(
  toasts: readonly NoticeToast[],
  notice: Notice,
  toastId: string,
  muted: readonly string[] = []
): NoticeToast[] {
  if (muted.includes(notice.source)) return [...toasts]
  const open = toasts.find((t) => t.source === notice.source)
  if (!open) return [...toasts, { id: toastId, source: notice.source, noticeId: notice.id, earlier: [], seq: 0 }]
  // A replaced notice the toast already stands for is counted once.
  const earlier = [...open.earlier, open.noticeId].filter((id) => id !== notice.id)
  return toasts.map((t) => (t === open ? { ...t, noticeId: notice.id, earlier, seq: t.seq + 1 } : t))
}

/** How many notices are unread, from unmuted and from muted sources (the Notices icon's badge:
 *  the total, grey when all of them are muted). */
export function unreadCounts(notices: readonly Notice[], muted: readonly string[] = []): { unmuted: number; muted: number } {
  const out = { unmuted: 0, muted: 0 }
  for (const x of notices) if (!x.read) out[muted.includes(x.source) ? 'muted' : 'unmuted']++
  return out
}

/** The list and the toasts without the notices `ids`; a toast showing one of them goes too. */
export function withoutNotices(
  notices: readonly Notice[],
  toasts: readonly NoticeToast[],
  ids: readonly string[]
): { notices: Notice[]; toasts: NoticeToast[] } {
  const gone = new Set(ids)
  return { notices: notices.filter((n) => !gone.has(n.id)), toasts: toasts.filter((t) => !gone.has(t.noticeId)) }
}

/** The list and the toasts once `gone` is withdrawn by its poster. The toast that stands for it stands
 *  for the rest of its burst: showing `gone`, it goes back to the newest of the others still listed, and
 *  leaves when there is none. */
export function withdrawn(
  notices: readonly Notice[],
  toasts: readonly NoticeToast[],
  gone: string
): { notices: Notice[]; toasts: NoticeToast[] } {
  const left = notices.filter((n) => n.id !== gone)
  const listed = new Set(left.map((n) => n.id))
  return {
    notices: left,
    toasts: toasts.flatMap((t) => {
      if (t.noticeId !== gone && !t.earlier.includes(gone)) return [t]
      const earlier = t.earlier.filter((id) => listed.has(id))
      if (t.noticeId !== gone) return [{ ...t, earlier }]
      const noticeId = earlier.pop()
      return noticeId === undefined ? [] : [{ ...t, noticeId, earlier, seq: t.seq + 1 }]
    })
  }
}

/** The Notices panel's selection: the selected notice ids and the anchor a Shift-click ranges from. */
export interface NoticeSelection {
  ids: string[]
  anchor: string | null
}

/** The selection after a modified click on `id` — Cmd toggles it; Shift selects the range from the
 *  anchor to it (Cmd+Shift adds the range); `order` is the rows as listed. A plain click is not a
 *  selection click: null (the caller runs the notice and clears the selection). */
export function selectOnClick(
  sel: NoticeSelection,
  id: string,
  order: readonly string[],
  mods: { cmd: boolean; shift: boolean }
): NoticeSelection | null {
  if (mods.shift) {
    const a = sel.anchor === null ? -1 : order.indexOf(sel.anchor)
    const b = order.indexOf(id)
    if (b < 0) return sel
    const range = a < 0 ? [id] : order.slice(Math.min(a, b), Math.max(a, b) + 1)
    const ids = mods.cmd ? [...sel.ids, ...range.filter((x) => !sel.ids.includes(x))] : range
    return { ids, anchor: a < 0 ? id : sel.anchor }
  }
  if (mods.cmd) {
    const ids = sel.ids.includes(id) ? sel.ids.filter((x) => x !== id) : [...sel.ids, id]
    return { ids, anchor: id }
  }
  return null
}
