// modules: agents, core
// T-397 e2e — an app starts only an agent its project offers (docs/HOST-API.md §4 `agentTabs`): an
// app's backend (`t382-sender`, over the socket) that launches or resumes an agent the project's visible
// agents leave out is refused with `capability-denied` and a message that names the project and the
// agent, and nothing opens; the Workspace project offers every agent. The roster app (the stand-in
// `pomade-agents`, a frame) starts what the Owner picks there, offered or not.
//
// The agent is the echo stand-in, served by the roster app's `roster.list`. State chains within the
// describe (one workspace, one run): append, never insert.

import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import { HostError, type HostClient } from 'pomade-kit/sdk'
import { WORKSPACE_PROJECT_ID } from 'pomade-kit/protocol'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgentScript } from './fixtures/fake-agent'
import { openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import type { CallResult } from './fixtures/globals'

const APPS = resolve(__dirname, 'fixtures/apps')
const APP_ID = 't382-sender'

async function agentsFrame(page: Page): Promise<Frame> {
  const iframe = page.getByTestId('app-frame-pomade-agents').first()
  let frame: Frame | null = null
  await expect
    .poll(async () => {
      frame = (await (await iframe.elementHandle())?.contentFrame()) ?? null
      return frame?.evaluate(() => window.__agents?.status ?? 'loading').catch(() => 'loading') ?? 'no frame'
    })
    .toBe('connected')
  return frame!
}

/** The error a call ends in: its code and message. */
async function refusalOf(call: Promise<unknown>): Promise<{ code: string; message: string } | 'started'> {
  try {
    await call
    return 'started'
  } catch (e) {
    if (e instanceof HostError) return { code: e.code, message: e.message }
    throw e
  }
}

test.describe('T-397 an app starts only an agent its project offers', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let agents: Frame
  let alpha: string
  let beta: string

  const agentTabsOf = async (projectId: string): Promise<string[]> =>
    (await tabsOf(page, projectId)).filter((t) => t.kind === 'agent').map((t) => t.id)
  /** The Owner sets the project's agents, as in the project's settings. */
  const offer = (projectId: string, visibleAgents: string[]): Promise<void> =>
    page.evaluate(
      ([id, agentIds]) => window.__pomadeStores.useWorkspaceStore.getState().updateProject(id, { visibleAgents: agentIds }),
      [projectId, visibleAgents] as const
    )
  /** The agent of `tabId` in `projectId` is up. */
  const runs = async (projectId: string, tabId: string): Promise<void> => {
    const termId = (await tabsOf(page, projectId)).find((t) => t.id === tabId)?.termId ?? ''
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain('AGENT_READY')
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    const script = await seedFakeAgentScript(fixture.workspaceRoot)
    ;({ alpha, beta } = fixture.projects)
    app = await launchApp(fixture, { POMADE_DEV_APPS: `${join(APPS, 'sender')};${join(APPS, 'agents')}` })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    host = await clientAs(fixture.userDataDir, APP_ID, 'backend')
    await setActiveProject(page, beta)
    await openHelloFromMenu(page, 'pomade-agents')
    agents = await agentsFrame(page)
    await agents.evaluate((cmd) => {
      window.__agents.roster = [{ id: 'claude-test', name: 'Claude Test', command: cmd, provider: 'claude' }]
    }, script)
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('a launch and a resume of an agent the project leaves out are refused, naming the project and the agent; nothing opens', async () => {
    await offer(alpha, [])
    const reason = 'The project "Alpha" does not offer the agent "claude-test"'
    const launched = await refusalOf(host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha }))
    expect(launched).toMatchObject({ code: 'capability-denied' })
    expect((launched as { message: string }).message).toContain(reason)
    // A resume is refused before Pomade looks for the session.
    const resumed = await refusalOf(host.agentTabs.resume({ agentId: 'claude-test', sessionId: 'any-session', projectId: alpha }))
    expect(resumed).toMatchObject({ code: 'capability-denied' })
    expect((resumed as { message: string }).message).toContain(reason)
    await offer(alpha, ['some-other-agent'])
    expect(await refusalOf(host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha, background: true }))).toMatchObject({ code: 'capability-denied' })
    // An agent not in the roster is not-found, whatever the project offers.
    expect(await refusalOf(host.agentTabs.launch({ agentId: 'ghost', projectId: alpha }))).toMatchObject({ code: 'not-found' })
    expect(await agentTabsOf(alpha)).toEqual([])
  })

  test('an agent the project lists starts; the Workspace project offers every agent', async () => {
    await offer(beta, ['claude-test'])
    const inBeta = (await host.agentTabs.launch({ agentId: 'claude-test', projectId: beta, background: true })).tabId
    await runs(beta, inBeta)
    const inWorkspace = (await host.agentTabs.launch({ agentId: 'claude-test', projectId: WORKSPACE_PROJECT_ID, background: true })).tabId
    await runs(WORKSPACE_PROJECT_ID, inWorkspace)
    expect(await agentTabsOf(beta)).toEqual([inBeta])
  })

  test('the roster app starts what the Owner picks there, in a project that does not offer it', async () => {
    await offer(alpha, [])
    const r = await agents.evaluate(
      (p) => window.__agents.call('agentTabs.launch', p),
      { agentId: 'claude-test', projectId: alpha, background: true }
    ) as CallResult
    expect(r.ok).toBe(true)
    const tabId = (r.value as { tabId: string }).tabId
    await runs(alpha, tabId)
    expect(await agentTabsOf(alpha)).toEqual([tabId])
  })
})
