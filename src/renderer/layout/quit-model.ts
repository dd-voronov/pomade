// Pomade — the quit confirmation's model (S-066): which live sessions a quit loses, and the dialog's
// sentences. The rule and the stages are in QuitConfirm.tsx.

import type { TerminalTab } from '@shared/types'

export interface LiveCounts {
  /** Live agent tabs with no bound session: quitting loses their context. */
  agents: number
  /** Live terminal tabs: quitting ends their processes. */
  terminals: number
  /** S-066 — crewmates on a turn, whose sessions are kept: how many in each project, in workspace order. */
  crewByProject: { name: string; count: number }[]
  /** S-066 — the groups whose session is on a turn and kept, in workspace order. */
  groupsAtWork: string[]
}

/** True when the agent tab comes back on its session after the next start (`reviveTab` resumes it). */
export function keepsSession(tab: TerminalTab): boolean {
  return Boolean(tab.resumeSessionId) && tab.bindState !== 'unbound'
}

/** "2 agents and 3 terminals are still running. Quitting ends them and loses their context." —
 *  numeric, never vague. */
export function runningPhrase({ agents, terminals }: LiveCounts): string {
  const parts: string[] = []
  if (agents > 0) parts.push(`${agents} ${agents === 1 ? 'agent' : 'agents'}`)
  if (terminals > 0) parts.push(`${terminals} ${terminals === 1 ? 'terminal' : 'terminals'}`)
  const one = agents + terminals === 1
  return `${parts.join(' and ')} ${one ? 'is' : 'are'} still running. Quitting ends ${one ? 'it' : 'them'} and loses ${one ? 'its' : 'their'} context.`
}

/** "A", "A and B", "A, B and C". */
function listPhrase(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** S-066 — the crewmates and the first mates (group sessions) on a turn, counted apart; empty when none
 *  is at work. Crewmates only: "8 crewmates are in the middle of work: 8 in QuizLab. They are cut off, and
 *  you can continue them after the next start." First mates only: "The first mates of Tools and Notes are
 *  in the middle of work. They are cut off, …". Both: "8 crewmates are in the middle of work: 8 in
 *  QuizLab. So is the first mate of Tools. They are cut off, …". */
export function crewmatesPhrase({ crewByProject, groupsAtWork }: Pick<LiveCounts, 'crewByProject' | 'groupsAtWork'>): string {
  const crew = crewByProject.reduce((sum, p) => sum + p.count, 0)
  const mates = groupsAtWork.length
  if (crew + mates === 0) return ''
  const sentences: string[] = []
  const matesNoun = `${mates === 1 ? 'the first mate' : 'the first mates'} of ${listPhrase(groupsAtWork)}`
  if (crew > 0) {
    const where = crewByProject.map((p) => `${p.count} in ${p.name}`).join(', ')
    sentences.push(`${crew === 1 ? '1 crewmate is' : `${crew} crewmates are`} in the middle of work: ${where}.`)
    if (mates > 0) sentences.push(`${mates === 1 ? 'So is' : 'So are'} ${matesNoun}.`)
  } else {
    sentences.push(`${matesNoun[0].toUpperCase()}${matesNoun.slice(1)} ${mates === 1 ? 'is' : 'are'} in the middle of work.`)
  }
  const one = crew + mates === 1
  sentences.push(`${one ? 'It is cut off, and you can continue it' : 'They are cut off, and you can continue them'} after the next start.`)
  return sentences.join(' ')
}
