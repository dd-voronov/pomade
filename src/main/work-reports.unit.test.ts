import { describe, expect, it } from 'vitest'

import { WorkReports } from './work-reports'

const crewmate = (project: string) => ({ place: { project }, label: 'crewmate', labelMany: 'crewmates' })
const reviewer = { place: { group: 'tools' }, label: 'reviewer', labelMany: 'reviewers' }

describe('WorkReports', () => {
  it('several apps report at once; each report replaces the app\'s one before', () => {
    const w = new WorkReports()
    w.report('quiz-lab', 's1', [crewmate('a'), crewmate('b')])
    w.report('notes', 's2', [reviewer])
    expect(w.agents()).toEqual([reviewer, crewmate('a'), crewmate('b')])
    w.report('quiz-lab', 's1', [crewmate('b')])
    expect(w.agents()).toEqual([reviewer, crewmate('b')])
    w.report('notes', 's2', [])
    expect(w.agents()).toEqual([crewmate('b')])
  })

  it('a report ends with the connection that made it, and only that one', () => {
    const w = new WorkReports()
    w.report('quiz-lab', 'old', [crewmate('a')])
    w.report('quiz-lab', 'new', [crewmate('b')])
    w.endSession('old')
    expect(w.agents()).toEqual([crewmate('b')])
    w.endSession('new')
    expect(w.agents()).toEqual([])
  })
})
