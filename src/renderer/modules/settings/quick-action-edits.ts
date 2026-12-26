// Pomade — Settings ▸ Quick actions: the edits of the user's quick actions and what the page says of
// them. Pure: the components pass the stored list and write back what these return.

import { parseAddress, isWebAddress } from '@shared/browser'
import type { AgentInfo, HostedApp, HostedQuickAction, QuickAction, QuickActionChoicesResult, QuickActionDoes, StripVisibility } from '@shared/types'
import { offeredAction } from '../side-panels/quick-action-view'
import { exceptionPlaces, tabViewChoices, visibilityDefault, type PlaceTree } from './placement-edits'

type Kind = QuickActionDoes['kind']

/** What the actions' details name; null = not known yet. */
export interface ActionContext {
  apps: readonly HostedApp[] | null
  agents: readonly AgentInfo[] | null
}

/** One row of the Add menu, under its group's title. */
export interface ActionOffer {
  /** The row's test id is `quick-action-add-<id>`. */
  id: string
  title: string
  does: QuickActionDoes
}

/** Pomade's own actions, in the order of the Add menu. */
export const POMADE_OFFERS: readonly ActionOffer[] = [
  { id: 'terminal', title: 'New terminal', does: { kind: 'terminal' } },
  { id: 'command', title: 'Run a command', does: { kind: 'command', command: '' } },
  { id: 'agent', title: 'Start an agent', does: { kind: 'agent', agentId: '' } },
  { id: 'file', title: 'Open a file', does: { kind: 'file', path: '' } },
  { id: 'web', title: 'Open a web page', does: { kind: 'web', url: '' } },
  { id: 'app-page', title: 'Open an app page', does: { kind: 'app-page', appId: '', view: '' } }
]

/** The Add menu: Pomade's actions, then those of each app that can run, under its name. */
export function offerGroups(apps: readonly HostedApp[] | null): { title: string; offers: readonly ActionOffer[] }[] {
  const offering = (apps ?? []).filter((a) => a.unavailable === null && a.quickActions.length > 0)
  return [
    { title: 'Pomade', offers: POMADE_OFFERS },
    ...offering.map((app) => ({
      title: app.name,
      offers: app.quickActions.map((a): ActionOffer => ({
        id: `${app.id}:${a.id}`,
        title: a.title,
        does: { kind: 'app-action', appId: app.id, action: a.id }
      }))
    }))
  ]
}

const titleOf = (kind: Kind): string => POMADE_OFFERS.find((o) => o.does.kind === kind)?.title ?? ''

// ─── An app's pages ──────────────────────────────────────────────────────────

/** `QuickActionDoes.view` of the app's default view. */
export const DEFAULT_VIEW = 'main'

/** The pages of an app, in its order; the default view is always among them. */
export function pageChoices(app: HostedApp): { view: string; title: string }[] {
  const views = tabViewChoices(app)
  if (views.length === 0) return [{ view: DEFAULT_VIEW, title: app.tabViews[0]?.title ?? 'Main tab' }]
  // A view that is not the default and has its id cannot be told from it in what is stored.
  return views.filter((v) => v.id !== DEFAULT_VIEW).map((v) => ({ view: v.id ?? DEFAULT_VIEW, title: v.title }))
}

/** The app chosen: its only page comes with it. */
export function withApp(app: HostedApp): QuickActionDoes {
  const pages = pageChoices(app)
  return { kind: 'app-page', appId: app.id, view: pages.length === 1 ? pages[0].view : '' }
}

/** The apps a page can be chosen from: those that can run, and the one chosen, whatever its state. */
export function appChoices(apps: readonly HostedApp[], chosen: string): HostedApp[] {
  return apps.filter((a) => a.id === chosen || a.unavailable === null)
}

// ─── Name ────────────────────────────────────────────────────────────────────

const NAME_LIMIT = 40

const cut = (text: string): string => (text.length > NAME_LIMIT ? `${text.slice(0, NAME_LIMIT - 1).trimEnd()}…` : text)

function siteOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** The name an action has until the user gives it another: what its detail names. */
export function suggestedName(does: QuickActionDoes, { apps, agents }: ActionContext): string {
  const untitled = titleOf(does.kind)
  switch (does.kind) {
    case 'terminal':
      return 'Terminal'
    case 'command':
      return cut(does.command) || untitled
    case 'agent':
      return agents?.find((a) => a.id === does.agentId)?.name ?? (does.agentId || untitled)
    case 'file':
      return does.path.split('/').pop() || untitled
    case 'web':
      return siteOf(does.url) || untitled
    case 'app-page': {
      if (does.appId === '') return untitled
      const app = apps?.find((a) => a.id === does.appId)
      const page = app && pageChoices(app).find((p) => p.view === does.view)
      return page && page.title !== 'Main tab' ? page.title : (app?.name ?? does.appId)
    }
    case 'app-action': {
      const app = apps?.find((a) => a.id === does.appId)
      const action = offeredAction(app, does.action)
      return cut((action?.detail && does.detail?.label) || (action?.title ?? app?.name ?? does.appId))
    }
  }
}

// ─── The edits ───────────────────────────────────────────────────────────────

export function newAction(id: string, does: QuickActionDoes, ctx: ActionContext): QuickAction {
  return { id, name: suggestedName(does, ctx), does }
}

/** Other details. A name the user did not change follows them. */
export function withDoes(action: QuickAction, does: QuickActionDoes, ctx: ActionContext): QuickAction {
  const follows = action.name === suggestedName(action.does, ctx)
  return { ...action, does, name: follows ? suggestedName(does, ctx) : action.name }
}

/** Another name; an empty one gives the suggested name back. */
export function withName(action: QuickAction, name: string, ctx: ActionContext): QuickAction {
  return { ...action, name: name.trim() || suggestedName(action.does, ctx) }
}

/** Another icon; an empty one gives back the icon of what it does. */
export function withIcon({ icon: _was, ...rest }: QuickAction, icon: string): QuickAction {
  return icon ? { ...rest, icon } : rest
}

export function withShown({ shown: _was, ...rest }: QuickAction, shown: StripVisibility | undefined): QuickAction {
  return shown ? { ...rest, shown } : rest
}

/** The list with the action `id` at `to`, counted without it; the same list when nothing moves. */
export function moved(actions: QuickAction[], id: string, to: number): QuickAction[] {
  const from = actions.findIndex((a) => a.id === id)
  const at = Math.max(0, Math.min(to, actions.length - 1))
  if (from < 0 || at === from) return actions
  const rest = actions.filter((a) => a.id !== id)
  return [...rest.slice(0, at), actions[from], ...rest.slice(at)]
}

/** Where a line dropped at `y` goes, as `moved` counts: before the first of the other lines whose middle
 *  is below `y`. `lines` holds every line's edges, the dragged one's (`from`) included. */
export function dropIndex(lines: readonly { top: number; bottom: number }[], from: number, y: number): number {
  return lines.filter((l, i) => i !== from && (l.top + l.bottom) / 2 <= y).length
}

// ─── Typed details ───────────────────────────────────────────────────────────

/** What a text field makes of the text in it: the value to store, or why it is refused. */
export type Typed = { value: string } | { refused: string }

/** Read as the browser's address field reads it, except that nothing is searched for: one word is a host. */
export function typedAddress(text: string): Typed {
  const t = text.trim()
  if (!t) return { value: '' }
  const read = parseAddress(t)
  let url = read?.kind === 'url' ? read.url : ''
  if (read?.kind === 'search' && !/\s|:\/\//.test(t)) {
    try {
      url = new URL(`https://${t}`).href
    } catch {
      /* refused below */
    }
  }
  return isWebAddress(url) ? { value: url } : { refused: 'This is not a web address. Write one like example.com/docs.' }
}

export function typedPath(text: string): Typed {
  const t = text.trim()
  if (!t) return { value: '' }
  if (/^(\/|~(\/|$)|file:)/i.test(t)) {
    return { refused: 'Write the path from the project’s folder, like docs/plan.md.' }
  }
  const parts: string[] = []
  for (const part of t.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return { refused: 'This path leaves the project. Name a file inside it.' }
    } else if (part !== '' && part !== '.') parts.push(part)
  }
  if (parts.length === 0 || /(^|\/)\.{0,2}$/.test(t)) return { refused: 'This is a folder. Name a file, like docs/plan.md.' }
  return { value: parts.join('/') }
}

export const typedCommand = (text: string): Typed => ({ value: text.trim() })

// ─── In words ────────────────────────────────────────────────────────────────

/** An action's line: what it does, and what keeps its button out of the strip. */
export interface ActionWords {
  does: string
  problem: string | null
}

export function actionWords(does: QuickActionDoes, { apps, agents }: ActionContext): ActionWords {
  const title = titleOf(does.kind)
  const detail = (value: string, missing: string, shown = value): ActionWords =>
    value ? { does: `${title} · ${shown}`, problem: null } : { does: title, problem: missing }
  switch (does.kind) {
    case 'terminal':
      return { does: title, problem: null }
    case 'command':
      return detail(does.command, 'Write a command')
    case 'file':
      return detail(does.path, 'Name a file')
    case 'web':
      return detail(does.url, 'Write an address', does.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))
    case 'agent': {
      const agent = agents?.find((a) => a.id === does.agentId)
      if (does.agentId && agents && !agent) return { does: title, problem: `${does.agentId} is not among the agents` }
      return detail(does.agentId, 'Choose an agent', agent?.name)
    }
    case 'app-page': {
      if (does.appId === '') return { does: title, problem: 'Choose an app' }
      const app = apps?.find((a) => a.id === does.appId)
      const problem = appProblem(does.appId, app, apps !== null)
      if (problem || !app) return { does: title, problem }
      const known = pageChoices(app).some((p) => p.view === does.view)
      return { does: `${title} · ${app.name}`, problem: known ? null : 'Choose a page' }
    }
    case 'app-action': {
      const app = apps?.find((a) => a.id === does.appId)
      const action = offeredAction(app, does.action)
      const label = action?.detail && does.detail?.label
      return {
        does: [app?.name ?? does.appId, action?.title, label].filter(Boolean).join(' · '),
        problem: appProblem(does.appId, app, apps !== null) ?? (app ? actionProblem(app, action, does.detail) : null)
      }
    }
  }
}

/** Why the app's actions do nothing now; null when they can (`known`: the app list has arrived). */
function appProblem(appId: string, app: HostedApp | undefined, known: boolean): string | null {
  if (!app) return known ? `${appId} is not installed` : null
  if (app.disabled) return `${app.name} is disabled`
  return app.unavailable === null ? null : `${app.name} cannot run`
}

/** What keeps an action that `app`, which can run, offers or offered from its button; null = nothing. */
function actionProblem(app: HostedApp, action: HostedQuickAction | undefined, chosen: { label: string } | undefined): string | null {
  if (!action) return `${app.name} no longer offers this action`
  return action.detail && !chosen ? `${action.detail.title} is not chosen` : null
}

/** That the detail chosen is not among what the app has just answered; null when it is, or none is asked for. */
export function goneChoice(does: QuickActionDoes, answer: QuickActionChoicesResult | null): string | null {
  if (does.kind !== 'app-action' || !does.detail || !answer?.ok) return null
  const { value, label } = does.detail
  return answer.choices.some((c) => c.value === value) ? null : `${label} is no longer in the list`
}

const counted = (n: number): string => `${n} ${n === 1 ? 'place' : 'places'}`

/** Where it shows: "Everywhere", "Everywhere but 2 places", "3 places". */
export function shownWords(shown: StripVisibility | undefined, tree: PlaceTree): string {
  const n = exceptionPlaces(shown, tree).length
  if (visibilityDefault(shown) === 'hidden') return n === 0 ? 'No place chosen' : counted(n)
  return n === 0 ? 'Everywhere' : `Everywhere but ${counted(n)}`
}
