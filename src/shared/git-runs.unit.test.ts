import { describe, expect, it } from 'vitest'

import type { GitRunResult, RepoJob } from 'pomade-kit/protocol'

import {
  autoCommitMessage,
  cleanJobName,
  jobCommitLabel,
  jobHoverLines,
  jobLineLabel,
  parseRunLogLine,
  summarizeRuns
} from './git-runs'

const result = (path: string, status: GitRunResult['status']): GitRunResult => ({
  repo: 'K',
  path,
  op: 'commit-push',
  status,
  reason: status === 'done' ? null : 'why',
  steps: [{ step: 'agents', outcome: 'done', detail: 'no agent working here' }],
  commit: null
})
const line = (x: unknown): string => JSON.stringify(x)

describe('the run log', () => {
  it('keeps the last run per repo; a failure is unseen until a later seen line', () => {
    const text = [
      line({ kind: 'run', at: 1, job: null, result: result('/a', 'done') }),
      line({ kind: 'run', at: 2, job: 'J', result: result('/a', 'failed') }),
      line({ kind: 'run', at: 3, job: null, result: result('/b', 'failed') }),
      'torn {',
      line({ kind: 'seen', at: 4, path: '/b' }),
      ''
    ].join('\n')
    const s = summarizeRuns(text)
    expect(s.get('/a')).toMatchObject({ at: 2, job: 'J', unseenFailure: true })
    expect(s.get('/b')).toMatchObject({ at: 3, unseenFailure: false })
  })

  it('skips lines that are not entries', () => {
    expect(parseRunLogLine('{"kind":"run","at":1,"job":null,"result":{"repo":"K"}}')).toBeNull()
    expect(parseRunLogLine('{"kind":"seen","at":1}')).toBeNull()
    expect(parseRunLogLine('nope')).toBeNull()
  })
})

describe('job wording', () => {
  it('names the job in the message and the trailer', () => {
    const at = new Date(2026, 10, 9, 13, 0).getTime()
    expect(autoCommitMessage('Knowledge twice daily', at)).toBe(
      'Committed automatically · job "Knowledge twice daily" · 2026-11-09 13:00\n\nPomade-Job: Knowledge twice daily\n'
    )
    expect(autoCommitMessage(null, at)).toBe('Committed automatically · 2026-11-09 13:00\n')
    expect(jobCommitLabel('Knowledge twice daily', at)).toBe('Committed automatically · job "Knowledge twice daily" · 13:00')
  })

  it('takes one-line names only', () => {
    expect(cleanJobName('  a  ')).toBe('a')
    expect(cleanJobName('')).toBeNull()
    expect(cleanJobName('a\nb')).toBeNull()
    expect(cleanJobName('x'.repeat(101))).toBeNull()
  })
})

describe("Runner's jobs on a repo row", () => {
  const now = new Date(2026, 10, 12, 10, 0).getTime()
  const scheduled: RepoJob = {
    id: 'notes/commit',
    name: 'Notes commit',
    operation: 'commit-push',
    schedule: 'daily at 9:00',
    nextRun: new Date(2026, 10, 13, 9, 0).toISOString(),
    lastResult: { status: 'failed', at: new Date(2026, 10, 12, 9, 0).toISOString() },
    route: 'jobs/notes.commit'
  }
  const manual: RepoJob = { ...scheduled, id: 'notes/pull', name: 'Pull notes', operation: 'pull', schedule: 'manual', nextRun: null, lastResult: null }

  it('a job with a planned run is Scheduled; its hover gives the next and the last run', () => {
    expect(jobLineLabel(scheduled)).toBe('Scheduled:')
    expect(jobHoverLines(scheduled, now)).toEqual(['Job "Notes commit" in Runner', 'Next run Nov 13 09:00', 'Last run 09:00 · failed'])
  })

  it('a job with no planned run (manual, or the switch off) is a Job; its hover says so, and that it never ran', () => {
    expect(jobLineLabel(manual)).toBe('Job:')
    expect(jobHoverLines(manual, now)).toEqual(['Job "Pull notes" in Runner', 'No run planned', 'Not run yet'])
    expect(jobLineLabel({ ...manual, nextRun: 'not a date' })).toBe('Job:')
  })
})
