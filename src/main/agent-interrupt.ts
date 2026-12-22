// Pomade — T-399: ending the turn of the agent running in a terminal (`agentTabs.interrupt`) with the key its
// CLI takes for it: Esc, for claude and codex alike — both footers say "esc to interrupt" while they work.
// Captures of claude 2.1.356 and codex-cli 0.153.2 (pomade-kit's scanner fixtures `*-interrupt-*`) show what
// an Esc does:
//
//   - working — the turn ends at the empty prompt: claude "Interrupted · What should Claude do instead?",
//     codex "■ Conversation interrupted". A running tool call goes with it (codex leaves its command running
//     as a background terminal). Text typed into the input box stays.
//   - at a permission or question prompt — the prompt is answered No (claude "Did not run 1 call",
//     "Declined to answer Claude's questions"; codex "You canceled the request") and the turn ends.
//   - claude, before it has shown any of its answer — the message leaves the transcript and comes back into
//     the input box. A message queued meanwhile becomes the next turn at once: an Esc ends that one too.
//   - at the empty prompt, no turn — claude shows nothing, codex "esc again to edit previous message"; a
//     second Esc opens claude's rewind or codex's transcript editor. At a folder-trust or consent screen Esc
//     quits claude. So the key goes in only while a turn runs, never twice inside the CLIs' double-press
//     window, and Pomade never presses it to be sure.
//
// A message claude puts back is cleared — claude's own two Esc, "esc again to clear" — only when it is one
// Pomade handed over: the box was empty before the key and the user has typed nothing into the terminal
// since Pomade's last message to it. Otherwise it is the user's text, and it stays.
//
// What stays open: the few milliseconds between the agent ending its turn by itself and the key — an Esc
// then lands at the empty prompt, which one press leaves as it was.

import type { AgentInputBox, AgentState } from 'pomade-kit/scanners'

import type { PtyInterruptOutcome } from '@shared/types'

/** The key both CLIs take to interrupt a turn. */
export const INTERRUPT_KEY = '\x1b'
/** How long the call waits for the turn to end after the key. */
export const INTERRUPT_WAIT_MS = 5000
/** The least time between two presses: longer than claude's and codex's double-press windows (claude's
 *  "esc again to clear" holds 0.8–1.5 s), so two presses are never read as one double press. */
export const REPRESS_MS = 1600
/** At most this many presses: a queued message that becomes the next turn takes one more. */
export const MAX_PRESSES = 3
/** How long a message just handed over may take to show before the key goes in. */
const SENT_WAIT_MS = 1500
/** claude's two presses that clear its input box, and how long the box may take to show it empty. */
const CLEAR_GAP_MS = 150
const CLEAR_WAIT_MS = 1000
/** How long the reported state may take to show the box cleared: the scanner reports idle once it holds. */
const SETTLE_MS = 1500
const POLL_MS = 50

/** The terminal as an interrupt sees it. */
export interface InterruptTerm {
  /** The shell is alive. */
  alive: () => boolean
  /** By the shell's markers, an agent runs in it, and its screen is read. */
  agentRuns: () => boolean
  /** The terminal's foreground process group is the agent's. */
  agentInFront: () => Promise<boolean>
  /** Resolves once everything the agent has written so far is on the scanner's screen. */
  settled: () => Promise<void>
  /** The agent's state as last reported. */
  state: () => AgentState
  /** The agent's input box on screen now; null = none that takes a message. */
  inputBox: () => AgentInputBox | null
  /** The agent has not yet shown what it made of the message Pomade handed it last. */
  sending: () => boolean
  /** Pomade has handed the agent a message, and the user has typed nothing into the terminal since. */
  untouchedSincePomadeSent: () => boolean
  write: (data: string) => void
  /** Keep what the user types until the returned function lets it through, in order. */
  hold: () => () => void
}

/** Where the agent is: on a turn (`working`, or `asks` at a permission or question prompt, which an Esc
 *  answers No), at rest at its prompt — an empty box, or text in it under the idle title — or waiting at a
 *  screen outside a turn (`waits`). */
type Turn = 'working' | 'asks' | 'rests' | 'waits'

function turnOf(term: InterruptTerm): Turn {
  const state = term.state()
  if (state.kind === 'working') return 'working'
  if (state.kind === 'idle') return 'rests'
  if (state.kind === 'waiting' && (state.prompt === 'permission' || state.prompt === 'question')) return 'asks'
  // Its input box under the idle title with text in it reads as a wait no rule names, and before the first
  // title as unknown: either way the agent is at its prompt.
  if ((state.kind === 'unknown' || state.prompt === 'unknown') && term.inputBox() !== null) return 'rests'
  return 'waits'
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Why nothing can be pressed now; null = read the agent. */
function gone(term: InterruptTerm): 'exited' | 'no-agent' | null {
  if (!term.alive()) return 'exited'
  if (!term.agentRuns()) return 'no-agent'
  return null
}

/** Clear a message claude put back into its input box with its own double press; leaves the box as it is
 *  when the presses do not clear it. */
async function clearBox(term: InterruptTerm): Promise<void> {
  const release = term.hold()
  try {
    if (!(await term.agentInFront())) return
    term.write(INTERRUPT_KEY)
    await delay(CLEAR_GAP_MS)
    await term.settled()
    if (gone(term) || !term.inputBox()?.typed) return
    term.write(INTERRUPT_KEY)
    const until = Date.now() + CLEAR_WAIT_MS
    while (Date.now() < until) {
      await delay(POLL_MS)
      await term.settled()
      if (gone(term) || !term.inputBox()?.typed) return
    }
  } finally {
    release()
  }
}

/** End the agent's turn: `interrupted` once it rests at its prompt; `idle`, `waits`, `exited` and
 *  `no-agent` pressed nothing; `working`: the key went in, and the turn had not ended in time. */
export async function interruptAgent(term: InterruptTerm): Promise<PtyInterruptOutcome> {
  const until = Date.now() + INTERRUPT_WAIT_MS
  const sentUntil = Date.now() + SENT_WAIT_MS
  while (term.sending() && Date.now() < sentUntil && !gone(term)) await delay(POLL_MS)
  await term.settled()
  const early = gone(term)
  if (early) return early
  const before = turnOf(term)
  if (before === 'rests') return 'idle'
  if (before === 'waits') return 'waits'
  if (!(await term.agentInFront())) return 'no-agent'
  await term.settled()
  // Only an empty box on screen lets text in it afterwards be the message claude put back.
  const box = term.inputBox()
  const emptyBefore = box !== null && !box.typed && box.stash !== 'taken'
  term.write(INTERRUPT_KEY)
  let pressedAt = Date.now()
  let presses = 1
  for (;;) {
    await delay(POLL_MS)
    const ended = gone(term)
    if (ended) return ended
    await term.settled()
    let now = turnOf(term)
    if (now === 'rests') break
    if (Date.now() >= until) return now === 'waits' ? 'waits' : 'working'
    if (now === 'waits' || Date.now() - pressedAt < REPRESS_MS || presses >= MAX_PRESSES) continue
    // Still on a turn well after the key: the next one (a queued message), or a key the agent missed.
    if (!(await term.agentInFront())) return 'no-agent'
    await term.settled()
    now = turnOf(term)
    if (now === 'rests') break
    if (now === 'waits') continue
    term.write(INTERRUPT_KEY)
    pressedAt = Date.now()
    presses++
  }
  if (emptyBefore && term.inputBox()?.typed && term.untouchedSincePomadeSent()) {
    await clearBox(term)
    await settle(term)
  }
  return 'interrupted'
}

/** Wait, a little, until the agent's reported state shows the box as it is now: idle once it is empty (idle
 *  is reported once it holds), a wait while text stays in it. */
async function settle(term: InterruptTerm): Promise<void> {
  const until = Date.now() + SETTLE_MS
  while (Date.now() < until && !gone(term)) {
    await term.settled()
    const state = term.state()
    if (state.kind === 'idle' || (state.kind === 'waiting' && term.inputBox()?.typed)) return
    await delay(POLL_MS)
  }
}
