// modules: agents, terminal, projects
// S-062 e2e — an agent whose turn ends marks its tab unread, read from its screen: the agent's own
// notification byte is not counted on (claude 2.1.35x emits none at turn end). The agent is the stand-in for
// claude's full-screen interface (fixtures/claude-tui.mjs), which draws claude's title — the spinner while it
// works, ✳ at its prompt — and never rings a bell: its titles end in BEL as OSC terminators, which the
// attention scanner ignores. So a dot here comes from the agent-state reading alone.
//
// State chains within the describe (one app): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** Longer than the agent scanner holds idle before it reports it (500 ms), with room for IPC. */
const QUIET_MS = 2000

test.describe('S-062 a turn that ends marks the agent tab unread', () => {
  let fixture: Fixture
  let zdotdir: string
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string

  /** Start the stand-in agent in `projectId` through the store; its tab and terminal once its input box is drawn. */
  const startAgent = async (projectId: string): Promise<{ tabId: string; termId: string }> => {
    const before = new Set((await tabsOf(page, projectId)).map((t) => t.id))
    await page.evaluate(async (pid) => {
      const project = window.__pomadeStores.useWorkspaceStore.getState().projectById(pid)
      const agent = (await window.pomade.agents.roster()).find((a) => a.id === 'claude-test')
      await window.__pomadeStores.useTerminalsStore.getState().startAgent(project, agent)
    }, projectId)
    const tab = (await tabsOf(page, projectId)).find((t) => !before.has(t.id))!
    await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('for shortcuts')
    await expect.poll(() => liveState(tab.termId!), { timeout: 10_000 }).toBe('idle')
    return { tabId: tab.id, termId: tab.termId! }
  }
  const liveState = (termId: string): Promise<string | undefined> =>
    page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], termId)
  const unread = async (projectId: string, tabId: string): Promise<boolean> =>
    (await tabsOf(page, projectId)).find((t) => t.id === tabId)?.attention === true
  /** Submit `text` to the agent and wait for the state it leads to. */
  const send = async (termId: string, text: string, state: string): Promise<void> => {
    await writePty(page, termId, `${text}\r`)
    await expect.poll(() => liveState(termId), { timeout: 10_000 }).toBe(state)
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    zdotdir = await tempDir('pomade-s062-zdotdir-')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="s062> "\n`)
    await seedClaudeTui(fixture.workspaceRoot, join(fixture.userDataDir, 'claude-tui.log'), { 'claude-test': {} })
    app = await launchApp(fixture, { ...ownAgentStores(fixture), ZDOTDIR: zdotdir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate((pid) => window.__pomadeStores.useWorkspaceStore.getState().setActiveProject(pid), alpha)
    await expect.poll(() => page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe(alpha)
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  test('a background agent: no dot while it starts or works, a dot when its turn ends', async () => {
    const { tabId, termId } = await startAgent(beta)
    await expectQuiet(async () => expect(await unread(beta, tabId)).toBe(false), QUIET_MS)
    await send(termId, '/work', 'working')
    await expectQuiet(async () => expect(await unread(beta, tabId)).toBe(false), QUIET_MS)
    await send(termId, '/done', 'idle')
    await expect.poll(() => unread(beta, tabId), { timeout: 10_000 }).toBe(true)
  })

  test('a turn that stops for a permission prompt marks the tab unread too', async () => {
    const { tabId, termId } = await startAgent(beta)
    await send(termId, '/work', 'working')
    await send(termId, '/ask', 'needs-you')
    await expect.poll(() => unread(beta, tabId), { timeout: 10_000 }).toBe(true)
  })

  test('the tab in front gets no dot: its turn ends where the person looks', async () => {
    const { tabId, termId } = await startAgent(alpha)
    await page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [alpha, tabId] as const)
    await send(termId, '/work', 'working')
    await send(termId, '/done', 'idle')
    await expectQuiet(async () => expect(await unread(alpha, tabId)).toBe(false), QUIET_MS)
  })
})
