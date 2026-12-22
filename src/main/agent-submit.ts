// Pomade — T-382: one try at handing text to the agent running in a terminal — a message it submits
// (`agentTabs.sendText`, an agent's first message), or text it types and leaves unsent for the user (T-396).
// Text and an Enter typed into the wrong place do harm: a plain shell runs them, a permission prompt takes
// the Enter for an answer, an unsent draft goes out with them. So a try writes only on evidence, read as
// late as it can be:
//
//   - the terminal's foreground process group is the agent's: asked of the system, since the shell's own
//     "the command ended" marker comes only after its prompt hooks ran;
//   - the screen shows the agent's input box, and it is empty (the kit's `AgentStateScanner.inputBox`).
//     The box is read again after the last wait, in the same tick as the write.
//
// A message and its Enter are one write. A draft in the box is set aside with the agent's own key
// (claude's Ctrl+S; claude puts it back after the message) and only when it has nothing set aside yet;
// unsent text never sets a draft aside. While a try runs, what the user types waits (`hold`), so it can
// neither slip into the text nor change the session under it.
//
// `inputState` reads the same evidence and writes nothing: whether the agent takes text now. An agent
// started with words waits for it (`modules/agents/first-message.ts`), so its first message never reaches
// a terminal that has not been put in raw mode yet, where the Enter is a new line.
//
// What stays open: the few milliseconds between what the agent has just drawn, or its end, and Pomade
// reading it.

import type { AgentInputBox } from 'pomade-kit/scanners'

import type { PtyInputState, PtySubmitOutcome } from '@shared/types'

import { draftKeys, messageKeys } from '@shared/message-text'

/** Claude's key that sets the draft aside until after the next message. */
const STASH_KEY = '\x13'
/** What the user typed last may not be on screen yet for this long. */
export const TYPED_SETTLE_MS = 250
/** A message just submitted is on screen (and a draft put back) this long after the agent's first answer to it. */
export const SENT_SETTLE_MS = 300
/** An agent that draws nothing after a message is taken to have read it by then. */
export const SENT_SETTLE_MAX_MS = 1500
const STASH_WAIT_MS = 1000
const STASH_POLL_MS = 25

/** The terminal as a try sees it. */
export interface SubmitTerm {
  /** The shell is alive. */
  alive: () => boolean
  /** By the shell's markers, an agent runs in it, and its screen is read. */
  agentRuns: () => boolean
  /** The terminal's foreground process group is the agent's. */
  agentInFront: () => Promise<boolean>
  /** Resolves once everything the agent has written so far is on the scanner's screen. */
  settled: () => Promise<void>
  /** The agent's input box on screen now; null = none that takes a message. */
  inputBox: () => AgentInputBox | null
  /** The agent waits at a prompt, by its last reported state. */
  waits: () => boolean
  /** ms since the user last typed into it. */
  sinceTyped: () => number
  /** The agent has not yet shown what it made of the message before this one. */
  sending: () => boolean
  write: (data: string) => void
  /** Keep what the user types until the returned function lets it through, in order. */
  hold: () => () => void
}

/** Why nothing can be typed before the box is read; null = read it. */
function notNow(term: SubmitTerm): Exclude<PtySubmitOutcome, 'sent'> | null {
  if (!term.alive()) return 'exited'
  if (!term.agentRuns()) return 'no-agent'
  if (term.sending()) return 'no-input'
  if (term.sinceTyped() < TYPED_SETTLE_MS) return 'typing'
  return null
}

/** Why the box on screen cannot take text; null = it can. */
function boxRefusal(term: SubmitTerm): Exclude<PtySubmitOutcome, 'sent'> | null {
  if (!term.alive()) return 'exited'
  if (!term.agentRuns()) return 'no-agent'
  const box = term.inputBox()
  if (box === null) return term.waits() ? 'waits' : 'no-input'
  return box.typed ? 'draft' : null
}

/** Whether a try would get through now, typing nothing: `ready` when the agent's input box is on screen,
 *  empty or with a draft it can set aside. */
export async function inputState(term: SubmitTerm): Promise<PtyInputState> {
  const early = notNow(term)
  if (early) return early
  await term.settled()
  const refused = boxRefusal(term)
  if (refused === 'draft' && term.inputBox()?.stash === 'free') return 'ready'
  return refused ?? 'ready'
}

/** One try, now: `send` submits `text` as a message, `type` leaves it in the input box unsent. Everything
 *  but `sent` has typed nothing of `text`. */
export async function submitMessage(term: SubmitTerm, text: string, how: 'send' | 'type' = 'send'): Promise<PtySubmitOutcome> {
  const early = notNow(term)
  if (early) return early
  const release = term.hold()
  try {
    await term.settled()
    let refused = boxRefusal(term)
    if (refused === 'draft' && how === 'send') {
      if (term.inputBox()?.stash !== 'free') return 'draft'
      if (!(await term.agentInFront())) return 'no-agent'
      await term.settled()
      refused = boxRefusal(term)
      if (refused === 'draft') {
        term.write(STASH_KEY)
        const until = Date.now() + STASH_WAIT_MS
        while (refused === 'draft' && Date.now() < until) {
          await new Promise((r) => setTimeout(r, STASH_POLL_MS))
          await term.settled()
          refused = boxRefusal(term)
        }
      }
    }
    if (refused) return refused
    if (!(await term.agentInFront())) return 'no-agent'
    await term.settled()
    refused = boxRefusal(term)
    if (refused) return refused
    term.write(how === 'send' ? messageKeys(text) : draftKeys(text))
    return 'sent'
  } finally {
    release()
  }
}
