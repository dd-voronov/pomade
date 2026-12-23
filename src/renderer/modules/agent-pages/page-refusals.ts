// Pomade — T-421: what the line over the page says of the user's inputs that were not done.

import type { AgentPageInput, AgentPageInputResult } from '../../../shared/agent-pages'

/** Why an input was not done; `http` is the address the user may open over plain http instead. */
export interface Refusal {
  text: string
  http?: string
}

/**
 * Follow inputs and their answers. Every input that failed says why; a later one that went well clears the line.
 * A load answers late: what a newer input has said by then stands. A move or a release, which come with
 * everything the user does, never clears the line.
 */
export function followRefusals(show: (refusal: Refusal | null) => void): (input: AgentPageInput) => (answer: AgentPageInputResult) => void {
  let sent = 0
  let answered = 0
  return (input) => {
    const passing = 'type' in input && (input.type === 'move' || input.type === 'up')
    const turn = passing ? sent : ++sent
    return (answer) => {
      if (turn < answered) return
      answered = turn
      if (!answer.ok) show({ text: answer.text, ...(answer.http && input.kind === 'open' ? { http: input.url } : {}) })
      else if (!passing) show(null)
    }
  }
}
