// Pomade — T-420: a page an app's agent works on, as Pomade's own view shows it (docs/modules/browser/
// agent-pages.md). An app names it by a key of its own; `BrowserFact` (docs/HOST-API.md §4 `browsers`) is
// the part of it an app hears. The two differ while the user holds the page: the app's stands still, this
// one follows them.

import type { BrowserHandle, BrowserRequest, BrowserStop } from 'pomade-kit/protocol'

/** The browser of one key of one app. */
export interface AgentPageRef {
  appId: string
  key: string
}

/** What a site asks the user for while they hold the page: "Allow once" or "Not now". */
export interface AgentPageAsk {
  id: number
  kind: 'camera' | 'microphone' | 'camera-microphone' | 'notifications' | 'clipboard'
  site: string
}

/** A dialog the page waits on (`alert`, `confirm`, `prompt`); the answer is an input of kind `dialog`. */
export interface AgentPageDialog {
  id: number
  kind: 'alert' | 'confirm' | 'prompt'
  site: string
  message: string
  /** A prompt's own suggestion. */
  text?: string
}

interface AgentPageBase {
  handle: BrowserHandle
  /** The current page's host and port. */
  site: string
  url: string
}

export interface OpenAgentPage extends AgentPageBase {
  state: 'open'
  title: string
  /** Only with two pages, in the order they opened; `page` is the current one's place, from 1. */
  pages?: { site: string; title: string }[]
  page?: number
  /** The agent's last action in a few words. */
  did?: string
  /** Who holds it instead of the agent: `waiting` for the user, being taken, or the user's. */
  control?: 'waiting' | 'taking' | 'user'
  /** What the agent asked the user for. */
  request?: BrowserRequest
  /** It may show the user's account: they had it, or it uses a kept sign-in. */
  signedIn?: true
  /** It runs in the profile where sign-ins stay, so giving it back asks for the sign-in's rule. */
  kept?: true
  /** With `kept`, while the user has it: the rule its site has now; absent for a site not kept yet. */
  rule?: 'ask' | 'automatic'
  /** With `kept`: the wider site the sign-in would be kept for ("example.com"), when it is not `site`. */
  keepAs?: string
  /** A kept sign-in that fits the page and that this browser may not use yet. */
  offer?: { site: string; failed?: true }
  ask?: AgentPageAsk
  dialog?: AgentPageDialog
  /** The site that asked for a passkey, which this browser does not have. */
  passkeyRefused?: string
  /** The site that tried to open another app. */
  appRefused?: string
  /** Nothing answers at the local address the page is on. */
  unanswered?: true
  /** The browser refuses the page's address: another server on this Mac, a private network, plain http. */
  blocked?: 'local' | 'private' | 'insecure'
  /** Google refused the sign-in because of the browser. */
  googleRefused?: true
}

export interface StoppedAgentPage extends AgentPageBase {
  state: 'stopped'
  stopped: BrowserStop
  /** ISO 8601. */
  at: string
  /** It was open when Pomade quit. */
  quit?: true
}

/** One key's browser with what the app says about it. */
export interface AgentPage extends AgentPageRef {
  title: string
  /** The project its tab belongs to; the Workspace project's id when the app names none. */
  projectId: string
  /** The agent is on a turn: it is using the page now. */
  working: boolean
  browser: OpenAgentPage | StoppedAgentPage
}

export interface AgentPageChanged extends AgentPageRef {
  page: AgentPage | null
}

export interface AgentPageSize {
  width: number
  height: number
}

/** The user's own input while they hold the page. Points are in the page's px (`AgentPageFrame`'s size). */
export type AgentPageInput =
  | {
      kind: 'pointer'
      type: 'move' | 'down' | 'up'
      x: number
      y: number
      button: 'none' | 'left' | 'middle' | 'right'
      clickCount: number
      /** Alt 1, Ctrl 2, Meta 4, Shift 8, added up. */
      modifiers: number
    }
  | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
  | {
      kind: 'key'
      type: 'down' | 'up'
      key: string
      code: string
      keyCode: number
      text?: string
      modifiers: number
      command?: 'selectAll' | 'undo' | 'redo' | 'cut' | 'copy' | 'paste'
      /** With `paste`: the words to paste; without it, the Mac's clipboard. */
      clipboard?: string
    }
  | { kind: 'go'; go: 'back' | 'forward' | 'reload' }
  /** One of its two pages, from 1. */
  | { kind: 'page'; page: number }
  /** What the user typed in the address field, as typed. */
  | { kind: 'open'; url: string }
  /** "Open over http" for that address, until the page is given back. */
  | { kind: 'http'; url: string }
  | { kind: 'dialog'; id: number; accept: boolean; text?: string }

/** `text` is for the user. */
export type AgentPageResult = { ok: true; warning?: string } | { ok: false; text: string }

/** `menu`: the page left a right click to the browser, so the view shows Copy, Paste and Select all.
 *  `http`: a typed address did not answer over https, so the view may offer "Open over http". */
export type AgentPageInputResult = { ok: true; menu?: true } | { ok: false; text: string; http?: true }

/** Giving a page back. In the kept profile: the site the question named, and whether later agents use the
 *  sign-in without asking. */
export interface AgentPageReturn {
  site?: string
  automatic?: boolean
  /** False: the sign-in is for this browser alone, and goes from the profile when it stops. */
  keep?: boolean
}

export type AgentPageTakeResult = { taken: true } | { taken: false; reason: 'stopped' | 'quit'; text: string }

export type AgentPageSignInResult =
  | { used: true }
  | { used: false; reason: 'stopped' | 'quit' | 'not-waiting' | 'no-sign-in' | 'failed'; text: string }

/** One live picture of a page for one watching view. */
export interface AgentPageFrame {
  watchId: string
  /** A JPEG. */
  data: Uint8Array
  width: number
  height: number
}

/** A sign-in the user keeps for agents' pages. */
export interface AgentSignIn {
  /** Names this one sign-in: a rule set or a removal is for it alone. */
  id: string
  site: string
  /** ISO 8601. */
  savedAt: string
  /** Agents use it without asking. */
  automatic: boolean
}

export type AgentPrivateSitesResult = { ok: true; sites: string[] } | { ok: false; text: string }
