// Pomade — T-421: what the view of an agent's page says, from the page's state alone: who has it, why it
// stopped, why it shows nothing, and the lines about what a site was refused.

import type { AgentPage, AgentPageAsk, OpenAgentPage, StoppedAgentPage } from '@shared/agent-pages'
import { runsOnThisMac } from '@shared/page-comments'
import { permissionWish } from '@shared/page-questions'
import { readableAddress } from '@shared/visited-pages'

/** `finishing`: the user pressed Take control and the agent's step still runs. `rest`: nobody uses it. */
export type PageHolder = 'agent' | 'finishing' | 'rest' | 'user' | 'help' | 'stopped' | 'none'

export function holderOf(page: AgentPage | null): PageHolder {
  if (!page) return 'none'
  const { browser, working } = page
  if (browser.state === 'stopped') return 'stopped'
  switch (browser.control) {
    case 'user':
      return 'user'
    case 'taking':
      return 'finishing'
    case 'waiting':
      return 'help'
    case undefined:
      return working ? 'agent' : 'rest'
  }
}

/** Why the buttons of the bar and the page strip do nothing now, after the button's own name. */
export function lockedBecause(holder: PageHolder): string {
  if (holder === 'agent' || holder === 'finishing') return ' · the agent is using the page'
  return holder === 'rest' || holder === 'help' ? ' · take control first' : ''
}

/** Its page's title in the tab strip; null while it has none of its own. */
export function pageTitleOf(page: AgentPage | null): string | null {
  if (!page) return 'New page'
  return page.browser.state === 'open' ? page.browser.title.trim() || page.browser.site || null : null
}

const hostnameOf = (url: string): string => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** The address as the bar shows it: a site that is not on https keeps its scheme, but for this Mac's own. */
export function addressText(url: string): string {
  const text = readableAddress(url)
  const [, scheme, rest] = /^(https?):\/\/(.*)$/.exec(text) ?? []
  if (rest === undefined) return url === 'about:blank' ? '' : text
  const shown = rest.replace(/^([^/?#]*)\/$/, '$1')
  return scheme === 'https' || runsOnThisMac(hostnameOf(url)) ? shown : `${scheme}://${shown}`
}

export function stoppedWords({ stopped, quit }: Pick<StoppedAgentPage, 'stopped' | 'quit'>, appName: string): string {
  switch (stopped) {
    case 'user':
      return 'You stopped this page'
    case 'agent':
      return 'The agent stopped this page'
    case 'app':
      return `${appName} stopped this page`
    case 'idle':
      return 'This page was not used for 30 minutes, so it stopped'
    case 'gone':
      return quit ? 'This page stopped when Pomade quit' : 'This page crashed'
  }
}

/** A page that cannot show: the words in its place, and the one thing the user can do about it. */
export interface NoPageWords {
  headline: string
  hint: string
  action?: 'reload' | 'http'
}

export function cannotShow(browser: OpenAgentPage, working: boolean): NoPageWords | null {
  const { site, blocked, unanswered } = browser
  const held = browser.control === 'user'
  const headline = `Can’t open ${site}`
  if (blocked === 'insecure') {
    return held
      ? { headline, hint: 'It is on plain http: anyone on the network between can read or change the page.', action: 'http' }
      : { headline, hint: 'Agents open websites over https only.' }
  }
  if (blocked === 'private') {
    return { headline, hint: 'It is an address on a private network. To let agents open it, add its name in Settings, Agents’ pages.' }
  }
  if (blocked === 'local') {
    return { headline, hint: `It is a program on this Mac that the agent has not opened.${held ? ' Return control, and the agent can open it.' : ''}` }
  }
  if (!unanswered) return null
  const failed = `Can’t load ${site}`
  if (held) return { headline: failed, hint: 'Nothing answers at this address.', action: 'reload' }
  const next = working ? 'The agent is working now.' : 'The agent was asked to start it again.'
  return { headline: failed, hint: `Nothing answers at this address. ${next} The page shows here once it answers.` }
}

/** What the site wanted and does not get here, as a line over the page. */
export function refusedWords({ googleRefused, passkeyRefused, appRefused }: OpenAgentPage): string | null {
  if (googleRefused) return 'Google refuses sign-ins in browsers inside apps. Sign in to the site another way.'
  if (passkeyRefused !== undefined) return `${passkeyRefused} asked for a passkey, and agents’ pages have none. Sign in another way.`
  if (appRefused !== undefined) return `${appRefused} tried to open another app. Agents’ pages open none.`
  return null
}

export function askWish(kind: AgentPageAsk['kind']): string {
  if (kind === 'clipboard') return 'read your clipboard'
  return permissionWish(kind === 'camera-microphone' ? ['camera', 'microphone'] : [kind])
}

/** When a sign-in was kept: "signed in today", "signed in 14 Dec", with the year for another one. */
export function signedInWords(savedAt: string, now: Date): string {
  const at = new Date(savedAt)
  if (at.toDateString() === now.toDateString()) return 'signed in today'
  const sameYear = at.getFullYear() === now.getFullYear()
  return `signed in ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}`
}
