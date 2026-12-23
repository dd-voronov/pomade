// T-423 — the order in which Pomade reaches a session for the user: its live tab, the page of the app that
// runs it, a resume. A session an app runs is never resumed, nor one that runs now in no tab.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionReport } from '@shared/project-sessions'
import type { AppCallOutcome, Project } from '@shared/types'

const calls = vi.hoisted(() => ({ boundTab: vi.fn(), returnTab: vi.fn(), resumeAgentSession: vi.fn(), openAppPage: vi.fn(), sessionReport: vi.fn(), sessionRun: vi.fn() }))
vi.mock('./agent-tab-calls', () => ({ boundTab: calls.boundTab, returnTab: calls.returnTab, resumeAgentSession: calls.resumeAgentSession }))
vi.mock('../apps/delegated-calls', () => ({ openAppPage: calls.openAppPage }))
vi.mock('../apps/project-ref', () => ({ projectRefOf: (id: string) => ({ id }) }))
vi.mock('../../stores/apps-store', () => ({ useAppsStore: { getState: () => ({ apps: [{ id: 'harbor', name: 'Harbor', unavailable: null }] }) } }))
vi.stubGlobal('window', { pomade: { agents: { sessionReport: calls.sessionReport, sessionRun: calls.sessionRun } } })

const { openUserSession, resumeUserSession } = await import('./user-session')

const project = { id: 'p' } as Project
const session = { agentId: 'claude', sessionId: 's', cwd: '/ws/garden' }
const page = { tab: { route: 'cards/QUIZ-3' } }
const done = (value: string): AppCallOutcome => ({ ok: true, value })
const reported = (report: SessionReport | null): void => void calls.sessionReport.mockResolvedValue(report)

beforeEach(() => {
  for (const fn of Object.values(calls)) fn.mockReset()
  calls.returnTab.mockResolvedValue(done('tab'))
  calls.resumeAgentSession.mockResolvedValue(done('resumed'))
  calls.openAppPage.mockResolvedValue(done('page'))
  reported(null)
  calls.sessionRun.mockResolvedValue(null)
})

describe('a session reached by the user', () => {
  it('its live tab first, also of a session an app runs', async () => {
    calls.boundTab.mockReturnValue({ tabId: 't', projectId: 'p' })
    reported({ app: 'harbor', page })
    expect(await openUserSession(project, session)).toEqual(done('tab'))
    expect(await resumeUserSession(project, { ...session, background: true })).toEqual(done('tab'))
    expect(calls.returnTab.mock.calls.map(([, background]) => background as unknown)).toEqual([undefined, true])
    expect(calls.openAppPage).not.toHaveBeenCalled()
  })

  it('no app runs it: a resume', async () => {
    expect(await openUserSession(project, session)).toEqual(done('resumed'))
    expect(await resumeUserSession(project, session)).toEqual(done('resumed'))
    expect(calls.resumeAgentSession).toHaveBeenCalledWith(project, session)
  })

  it('it runs now in no tab: refused with the reason; once it ended, a resume', async () => {
    const refusal = (message: string): object => ({ ok: false, error: { code: 'not-ready', message } })
    calls.sessionRun.mockResolvedValue({ job: 'Nightly notes' })
    for (const reach of [openUserSession, resumeUserSession])
      expect(await reach(project, session)).toEqual(refusal('it runs now in the Runner job “Nightly notes” and is in no agent tab. Try again when it ends'))
    calls.sessionRun.mockResolvedValue({ job: null })
    expect(await openUserSession(project, session)).toEqual(refusal('it runs now outside Pomade and is in no agent tab. Try again when it ends'))
    expect(calls.resumeAgentSession).not.toHaveBeenCalled()
    calls.sessionRun.mockResolvedValue(null)
    expect(await openUserSession(project, session)).toEqual(done('resumed'))
  })

  it('an app runs it: its page, also when only a group’s own tab holds it', async () => {
    calls.boundTab.mockReturnValue({ tabId: 't', projectId: 'p', groupId: 'g' })
    reported({ app: 'harbor', page })
    expect(await openUserSession(project, session)).toEqual(done('page'))
    expect(calls.openAppPage).toHaveBeenCalledWith('harbor', page, { id: 'p' })
    expect(calls.resumeAgentSession).not.toHaveBeenCalled()
  })

  it('nothing starts without a page that opens, nor for comments: the reason', async () => {
    const why = async (run: Promise<AppCallOutcome>): Promise<string> => {
      const r = await run
      return r.ok ? 'done' : r.error.message
    }
    reported({ app: 'harbor', page: null })
    expect(await why(openUserSession(project, session))).toBe('it belongs to Harbor, which named no page for it. Pomade does not resume it')
    reported({ app: 'gone', page })
    calls.openAppPage.mockResolvedValue({ ok: false, error: { code: 'not-found', message: 'App "gone" is not available' } })
    expect(await why(openUserSession(project, session))).toBe('it belongs to gone, whose page did not open. App "gone" is not available')
    reported({ app: 'harbor', page })
    expect(await why(resumeUserSession(project, session))).toBe('it belongs to Harbor and is in no agent tab')
    calls.sessionReport.mockRejectedValue(new Error('no answer'))
    await expect(resumeUserSession(project, session)).rejects.toThrow('no answer')
    expect(calls.resumeAgentSession).not.toHaveBeenCalled()
  })
})
