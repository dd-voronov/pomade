// Pomade — T-420: the rules' own fact and answer of a browser (`ported/`: "crewmate" is the agent, "captain"
// the user) in the words of the Host API and of Pomade's view. An app's fact says less than the view's:
// `BrowserFact` has no dialog, no question of a site and no rule, and its addresses lose query and
// fragment once the page may show the user's account.

import {
  BROWSER_TEXT_MAX,
  bareBrowserAddress,
  type BrowserAnswer,
  type BrowserControl,
  type BrowserHandle,
  type BrowserRequest,
  type BrowserStop,
  type OpenBrowserFact,
  type StoppedBrowserFact
} from 'pomade-kit/protocol'

import type { OpenAgentPage, StoppedAgentPage } from '@shared/agent-pages'
import type { BrowserAnswer as RulesAnswer } from './ported/core/browser/crewmateCommands'
import type { TaskBrowserFact, TaskBrowserStop } from './ported/shared/taskBrowser'

export type RulesFact = TaskBrowserFact
export type OpenRulesFact = Extract<TaskBrowserFact, { state: 'open' }>
export type StoppedRulesFact = Extract<TaskBrowserFact, { state: 'stopped' }>

const STOPS: Record<Exclude<TaskBrowserStop, 'task-closed'>, BrowserStop> = {
  captain: 'user',
  crewmate: 'agent',
  app: 'app',
  idle: 'idle',
  gone: 'gone'
}

export function handleOf(fact: RulesFact): BrowserHandle {
  return { session: fact.session ?? '', generation: fact.generation ?? 0 }
}

export function sameHandle(a: BrowserHandle, b: BrowserHandle): boolean {
  return a.session === b.session && a.generation === b.generation
}

export function controlOf(fact: RulesFact | undefined): BrowserControl | undefined {
  if (fact?.state !== 'open' || fact.control === undefined) return undefined
  return fact.control === 'captain' ? 'user' : fact.control
}

/** The user has the page, or gets it as soon as the running step has ended. */
export function isUsers(control: BrowserControl | undefined): boolean {
  return control === 'taking' || control === 'user'
}

function requestOf(request: BrowserRequest): BrowserRequest {
  return { reason: request.reason, after: request.after, ...(request.signIn ? { signIn: true } : {}) }
}

function offerOf(fact: OpenRulesFact): { offer?: { site: string; failed?: true } } {
  return fact.offer ? { offer: { site: fact.offer.site, ...(fact.offer.failedAt !== undefined ? { failed: true } : {}) } } : {}
}

/** The page may show the user's account. */
function signedIn(fact: OpenRulesFact): boolean {
  return fact.returned === true || fact.kept === true || (fact.saved?.length ?? 0) > 0
}

/** A page with no title of its own is titled by its address, which loses the same parts. */
function bareTitle(title: string): string {
  return /^\S+[?#]\S*$/.test(title) ? bareBrowserAddress(title) : title
}

/** An open browser as its app hears it, but for what the service adds (`control`, `request`, `watched`). */
export type PageFact = Omit<OpenBrowserFact, 'control' | 'request' | 'watched' | 'offer'>

export function pageFact(key: string, fact: OpenRulesFact): PageFact {
  const bare = signedIn(fact)
  const titleOf = (title: string): string => (bare ? bareTitle(title) : title)
  return {
    state: 'open',
    key,
    handle: handleOf(fact),
    site: fact.site,
    url: bare ? bareBrowserAddress(fact.url) : fact.url,
    title: titleOf(fact.title),
    ...(fact.pages ? { pages: fact.pages.map((p) => ({ site: p.site, title: titleOf(p.title) })) } : {}),
    ...(fact.pages && fact.page !== undefined ? { page: fact.page } : {}),
    ...(fact.did !== undefined ? { did: fact.did } : {})
  }
}

/** `standing` is what the app sees of the page: as it is, or as it was when the user took it. */
export function openFact(standing: PageFact, fact: OpenRulesFact, watched: boolean): OpenBrowserFact {
  const control = controlOf(fact)
  return {
    ...standing,
    ...(control !== undefined ? { control } : {}),
    ...(fact.request ? { request: requestOf(fact.request) } : {}),
    watched,
    ...(isUsers(control) ? {} : offerOf(fact))
  }
}

export function stoppedFact(key: string, fact: StoppedRulesFact): StoppedBrowserFact | null {
  if (fact.stopped === 'task-closed') return null
  return {
    state: 'stopped',
    key,
    handle: handleOf(fact),
    site: fact.site,
    url: fact.url,
    stopped: STOPS[fact.stopped],
    at: new Date(fact.at).toISOString(),
    ...(fact.quit ? { quit: true } : {})
  }
}

/** A browser as Pomade's own view shows it: also what the user does while they hold it. */
export function viewFact(fact: RulesFact): OpenAgentPage | StoppedAgentPage | null {
  const base = { handle: handleOf(fact), site: fact.site, url: fact.url }
  if (fact.state === 'stopped') {
    if (fact.stopped === 'task-closed') return null
    return {
      state: 'stopped',
      ...base,
      stopped: STOPS[fact.stopped],
      at: new Date(fact.at).toISOString(),
      ...(fact.quit ? { quit: true } : {})
    }
  }
  const control = controlOf(fact)
  return {
    state: 'open',
    ...base,
    title: fact.title,
    ...(fact.pages ? { pages: fact.pages.map((p) => ({ site: p.site, title: p.title })) } : {}),
    ...(fact.page !== undefined ? { page: fact.page } : {}),
    ...(fact.did !== undefined ? { did: fact.did } : {}),
    ...(control !== undefined ? { control } : {}),
    ...(fact.request ? { request: requestOf(fact.request) } : {}),
    ...(signedIn(fact) ? { signedIn: true } : {}),
    ...(fact.kept ? { kept: true } : {}),
    ...(fact.rule !== undefined ? { rule: fact.rule } : {}),
    ...(fact.keepAs !== undefined ? { keepAs: fact.keepAs } : {}),
    ...offerOf(fact),
    ...(fact.ask ? { ask: { id: fact.ask.id, kind: fact.ask.kind, site: fact.ask.site } } : {}),
    ...(fact.dialog
      ? {
          dialog: {
            id: fact.dialog.id,
            kind: fact.dialog.kind,
            site: fact.dialog.site,
            message: fact.dialog.message,
            ...(fact.dialog.text !== undefined ? { text: fact.dialog.text } : {})
          }
        }
      : {}),
    ...(fact.told ? { passkeyRefused: fact.told.site } : {}),
    ...(fact.toldApp ? { appRefused: fact.toldApp.site } : {}),
    ...(fact.unanswered ? { unanswered: true } : {}),
    ...(fact.blocked ? { blocked: fact.blocked } : {}),
    ...(fact.googleRefused ? { googleRefused: true } : {})
  }
}

// ── Answers ─────────────────────────────────────────────────────────────────

const OUTLINE_LINES = /(^|\n)outline: lines (\d+)-(\d+) of (\d+)/
/** Room left for the words that say an answer was cut. */
const CUT_ROOM = 1_000

/** `text` cut at the end of a line, within `max` characters. */
function cutText(text: string, max: number): string {
  const at = text.lastIndexOf('\n', max)
  return text.slice(0, at > 0 ? at : max)
}

/** The outline in `text` that ends after `kept`, with its first line saying so; the line to read on from. */
function cutOutline(kept: string): { text: string; from: number } | null {
  const head = OUTLINE_LINES.exec(kept)
  if (!head) return null
  const from = Number(head[2]) + kept.slice(head.index + head[1].length).split('\n').length - 1
  return {
    text: `${kept.slice(0, head.index)}${head[1]}outline: lines ${head[2]}-${from - 1} of ${head[4]}${kept.slice(head.index + head[0].length)}`,
    from
  }
}

/** One part of an answer within `BROWSER_TEXT_MAX`, and the command that reads on when it was cut. */
export function boundText(text: string, command: string): { text: string; next?: string } {
  if (text.length <= BROWSER_TEXT_MAX) return { text }
  const kept = cutText(text, BROWSER_TEXT_MAX - CUT_ROOM)
  const outline = cutOutline(kept)
  if (!outline) return { text: `${kept}\n(The rest is too long for one answer.)` }
  const next = `\`${command} snapshot --from ${outline.from} --full\` reads on from line ${outline.from}`
  return { text: `${outline.text}\nnext[1]:\n  ${next}`, next }
}

/** The rules' answer to one step as the app gets it: no picture's bytes, and never longer than a call takes. */
export function answerOf(answer: RulesAnswer, command: string): BrowserAnswer {
  const text = boundText(answer.text, command)
  const body = answer.body === undefined ? undefined : boundText(answer.body, command)
  const next = body?.next ?? text.next
  return {
    text: text.text,
    ...(answer.refused !== undefined ? { refused: answer.refused } : {}),
    ...(answer.reason !== undefined ? { reason: answer.reason } : {}),
    ...(answer.held !== undefined ? { held: answer.held === 'captain' ? 'user' : answer.held } : {}),
    ...(answer.page !== undefined ? { page: answer.page } : {}),
    ...(body !== undefined ? { body: body.text } : {}),
    ...(next !== undefined ? { next: [next] } : answer.next !== undefined ? { next: answer.next } : {}),
    ...(answer.picture !== undefined ? { picture: answer.picture } : {}),
    ...(answer.diagnostics !== undefined ? { diagnostics: answer.diagnostics } : {}),
    ...(answer.pages !== undefined ? { pages: answer.pages } : {})
  }
}
