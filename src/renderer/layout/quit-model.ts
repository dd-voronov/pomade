// Pomade — the quit confirmation's model (S-066): which live sessions a quit loses, who is in the
// middle of work, and the dialog's sentences. The rule and the stages are in QuitConfirm.tsx.

import type { WorkingAgent } from 'pomade-kit/protocol'

import type { TerminalTab } from '@shared/types'

/** Agents of one kind in the middle of work, by where they are. */
export interface AtWork {
  /** One of them ("crewmate") · several ("crewmates"). */
  label: string
  labelMany: string
  /** Those in a project: how many in each, in workspace order. */
  projects: { name: string; count: number }[]
  /** Those of a group, the same way. */
  groups: { name: string; count: number }[]
  /** Those whose project or group is no longer there. */
  elsewhere: number
}

export interface LiveCounts {
  /** Live agent tabs with no bound session: quitting loses their context. */
  agents: number
  /** Live terminal tabs: quitting ends their processes. */
  terminals: number
  /** Agents on a turn that a quit cuts off and whose sessions are kept, by kind. */
  atWork: AtWork[]
}

/** What Pomade calls the agents of its own tabs: one an app launched with `crewmate` (T-404), and a
 *  group's session (T-403). */
export const CREWMATE = { label: 'crewmate', labelMany: 'crewmates' }
export const GROUP_LEADER = { label: 'Group Leader', labelMany: 'Group Leaders' }

/** Agents by kind (same words, same kind — whoever counted them), each kind's places in the order of
 *  `projects` and `groups`; the kinds in the order they first come. */
export function groupAtWork(
  agents: readonly WorkingAgent[],
  projects: readonly { id: string; name: string }[],
  groups: readonly { id: string; name: string }[]
): AtWork[] {
  const kinds = new Map<string, WorkingAgent[]>()
  for (const a of agents) {
    const key = JSON.stringify([a.label, a.labelMany])
    const list = kinds.get(key)
    if (list) list.push(a)
    else kinds.set(key, [a])
  }
  return [...kinds.values()].map((list) => {
    const count = (places: readonly { id: string; name: string }[], idOf: (a: WorkingAgent) => string | null): AtWork['projects'] =>
      places
        .map((p) => ({ name: p.name, count: list.filter((a) => idOf(a) === p.id).length }))
        .filter((p) => p.count > 0)
    const inProjects = count(projects, ({ place }) => ('project' in place ? place.project : null))
    const ofGroups = count(groups, ({ place }) => ('group' in place ? place.group : null))
    return {
      label: list[0].label,
      labelMany: list[0].labelMany,
      projects: inProjects,
      groups: ofGroups,
      elsewhere: list.length - total(inProjects) - total(ofGroups)
    }
  })
}

function total(places: { count: number }[]): number {
  return places.reduce((sum, p) => sum + p.count, 0)
}

/** True when the agent tab comes back on its session after the next start (`reviveTab` resumes it). */
export function keepsSession(tab: TerminalTab): boolean {
  return Boolean(tab.resumeSessionId) && tab.bindState !== 'unbound'
}

/** "2 agents and 3 terminals are still running. Quitting ends them and loses their context." —
 *  numeric, never vague. */
export function runningPhrase({ agents, terminals }: Pick<LiveCounts, 'agents' | 'terminals'>): string {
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

/** S-066 — who is in the middle of work, a kind at a time; empty when nobody is. Those in projects are
 *  counted: "8 crewmates are in the middle of work: 5 in QuizLab, 3 in Notes." Those of groups are named
 *  by them: "The Group Leaders of Tools and Notes are in the middle of work." After the first sentence the
 *  others join it: "So is the Group Leader of Tools.", "So are 2 reviewers: 2 in Notes." One whose place is
 *  gone is counted with no place. The last sentence says what the quit does to them all. */
export function atWorkPhrase(kinds: readonly AtWork[]): string {
  const are = (n: number): string => (n === 1 ? 'is' : 'are')
  const sentences: string[] = []
  let all = 0
  const add = (n: number, who: string, where: string): void => {
    all += n
    sentences.push(
      sentences.length === 0
        ? `${who[0].toUpperCase()}${who.slice(1)} ${are(n)} in the middle of work${where}.`
        : `So ${are(n)} ${who}${where}.`
    )
  }
  for (const k of kinds) {
    const n = total(k.projects) + k.elsewhere
    const where = k.projects.map((p) => `${p.count} in ${p.name}`).join(', ')
    if (n > 0) add(n, `${n} ${n === 1 ? k.label : k.labelMany}`, where && `: ${where}`)
  }
  for (const k of kinds) {
    const n = total(k.groups)
    if (n > 0) add(n, `the ${n === 1 ? k.label : k.labelMany} of ${listPhrase(k.groups.map((g) => g.name))}`, '')
  }
  if (all === 0) return ''
  sentences.push(`${all === 1 ? 'It is cut off, and you can continue it' : 'They are cut off, and you can continue them'} after the next start.`)
  return sentences.join(' ')
}
