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

/** S-066 — "3 crewmates are in the middle of work: 2 in QuizLab, the first mate of Tools. They are cut
 *  off, and you can continue them after the next start."; empty when none is at work. A group's session
 *  counts as one of them. */
export function crewmatesPhrase({ crewByProject, groupsAtWork }: Pick<LiveCounts, 'crewByProject' | 'groupsAtWork'>): string {
  const n = crewByProject.reduce((sum, p) => sum + p.count, 0) + groupsAtWork.length
  if (n === 0) return ''
  const where = [...crewByProject.map((p) => `${p.count} in ${p.name}`), ...groupsAtWork.map((g) => `the first mate of ${g}`)]
  const head = n === 1 ? '1 crewmate is' : `${n} crewmates are`
  const tail = n === 1 ? 'It is cut off, and you can continue it' : 'They are cut off, and you can continue them'
  return `${head} in the middle of work: ${where.join(', ')}. ${tail} after the next start.`
}
