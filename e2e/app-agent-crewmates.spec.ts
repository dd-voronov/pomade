// modules: agents, terminal, projects, core
// T-404 e2e — crewmates (docs/HOST-API.md §4 `agentTabs`, `launch` `crewmate`): an app's backend launches
// agents on the person's behalf. A crewmate's tab keeps its own unread dot, but the dot does not add to its
// project's unread count — through a restart and the revive that follows it. At quit, the confirmation says
// how many crewmates are at work.
//
// The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs): `/work` starts a
// turn that lasts until `/done`, and a turn that ends in a tab nobody looks at marks it unread.
//
// State chains within each describe (one app): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiMessages } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { setActiveProject } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP = 't404-crew'
const AGENT = 'claude-test'

/** A screenshot for the UI review, only when POMADE_TEST_SHOTS names a folder. */
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, name)
}

/** The app on disk: no frame and no work of its own — the spec calls with its key, as its backend would. */
async function writeApp(dir: string): Promise<void> {
  await fs.mkdir(join(dir, 'backend'), { recursive: true })
  await fs.writeFile(join(dir, 'index.html'), '<!doctype html><title>Crew</title>')
  await fs.writeFile(join(dir, 'backend', 'main.mjs'), 'setInterval(() => {}, 60_000)\n')
  await fs.writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id: APP,
      name: 'Crew (test)',
      version: '0.1.0',
      hostApi: 0,
      capabilities: ['project.read', 'agentTabs.read', 'tabs.open'],
      backend: { entry: 'backend/main.mjs', mode: 'with-pomade' }
    })
  )
}

/** One app run against the workspace: the stand-in agent, the app's backend client. */
class Run {
  app!: ElectronApplication
  page!: Page
  host!: HostClient

  constructor(
    readonly fixture: Fixture,
    readonly env: Record<string, string>,
    /** The stand-in's log: the messages it got. */
    readonly log: string
  ) {}

  async start(): Promise<void> {
    this.app = await launchApp(this.fixture, this.env)
    this.page = await firstAppWindow(this.app)
    await expect(this.page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(this.fixture.userDataDir, APP)
    this.host = await clientAs(this.fixture.userDataDir, APP, 'backend')
  }

  async tab(projectId: string, tabId: string): Promise<TabSnap> {
    const tab = (await tabsOf(this.page, projectId)).find((t) => t.id === tabId)
    expect(tab, `tab ${tabId} in ${projectId}`).toBeDefined()
    return tab!
  }

  async liveState(projectId: string, tabId: string): Promise<string | undefined> {
    const { termId } = await this.tab(projectId, tabId)
    return this.page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], termId!)
  }

  /** Launch the agent in the background, with a first prompt; once its input box is drawn and the prompt is in. */
  async launch(projectId: string, prompt: string, crewmate: boolean): Promise<string> {
    const { tabId } = await this.host.agentTabs.launch({ agentId: AGENT, projectId, prompt, background: true, ...(crewmate ? { crewmate } : {}) })
    await expect.poll(async () => readBuffer(this.page, (await this.tab(projectId, tabId)).termId!), { timeout: 30_000 }).toContain('for shortcuts')
    await expect.poll(() => tuiMessages(this.log), { timeout: 30_000 }).toContain(prompt)
    await expect.poll(() => this.liveState(projectId, tabId), { timeout: 10_000 }).toBe('idle')
    return tabId
  }

  /** Submit `text` to the agent and wait for the state it leads to. */
  async send(projectId: string, tabId: string, text: string, state: string): Promise<void> {
    await writePty(this.page, (await this.tab(projectId, tabId)).termId!, `${text}\r`)
    await expect.poll(() => this.liveState(projectId, tabId), { timeout: 10_000 }).toBe(state)
  }

  /** A turn that ends while the person looks elsewhere: the tab is marked unread. */
  async turn(projectId: string, tabId: string): Promise<void> {
    await this.send(projectId, tabId, '/work', 'working')
    await this.send(projectId, tabId, '/done', 'idle')
    await expect.poll(async () => (await this.tab(projectId, tabId)).attention === true, { timeout: 10_000 }).toBe(true)
  }

  counter(projectId: string): Locator {
    return this.page.getByTestId(`project-attention-${projectId}`)
  }

  async stop(): Promise<void> {
    this.host?.close()
    await this.app?.close().catch(() => {})
  }
}

async function prepare(): Promise<{ fixture: Fixture; env: Record<string, string>; log: string; dirs: string[] }> {
  const fixture = await createFixtureWorkspace()
  const zdotdir = await tempDir('pomade-t404-zdotdir-')
  await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t404> "\n`)
  const log = join(fixture.userDataDir, 'claude-tui.log')
  await seedClaudeTui(fixture.workspaceRoot, log, { [AGENT]: {} })
  const appDir = await tempDir(`pomade-${APP}-`)
  await writeApp(appDir)
  const env = { ...ownAgentStores(fixture), ZDOTDIR: zdotdir, POMADE_DEV_APPS: appDir }
  return { fixture, env, log, dirs: [zdotdir, appDir] }
}

test.describe("T-404 a crewmate's tab does not add to its project's unread count", () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let dirs: string[]
  let run: Run
  let alpha: string
  let beta: string
  let crewmate: string
  let own: string

  test.beforeAll(async () => {
    const prepared = await prepare()
    ;({ fixture, dirs } = prepared)
    ;({ alpha, beta } = fixture.projects)
    run = new Run(fixture, prepared.env, prepared.log)
    await run.start()
    // Beta shows a document when opened, so opening it reads neither agent's tab.
    await setActiveProject(run.page, beta)
    await run.page.evaluate((pid) => window.__pomadeStores.useTabsStore.getState().openDocByPath(pid, 'Projects/beta/README.md'), beta)
    await setActiveProject(run.page, alpha)
  })

  test.afterAll(async () => {
    await run?.stop()
    await fixture?.cleanup()
    for (const dir of dirs ?? []) await fs.rm(dir, { recursive: true, force: true })
  })

  test("both tabs get their dot; the project's counter counts only the one that is not a crewmate", async () => {
    test.slow()
    crewmate = await run.launch(beta, 'crew job', true)
    own = await run.launch(beta, 'own job', false)
    expect((await run.tab(beta, crewmate)).crewmate).toBe(true)
    expect((await run.tab(beta, own)).crewmate).toBeUndefined()

    await run.turn(beta, crewmate)
    await expect(run.counter(beta)).toHaveCount(0)
    await run.turn(beta, own)
    await expect(run.counter(beta)).toHaveText('1')

    // In front, both dots show in the strip; the counter still reads 1.
    await setActiveProject(run.page, beta)
    await expect(run.page.getByTestId(`tab-attention-${crewmate}`)).toBeVisible()
    await expect(run.page.getByTestId(`tab-attention-${own}`)).toBeVisible()
    await expect(run.counter(beta)).toHaveText('1')
    await shot(run.page, 'crewmate-unread-counter')
  })

  test('after a restart and the revive, the crewmate is still one, and its next dot is still not counted', async () => {
    test.slow()
    await setActiveProject(run.page, alpha)
    await run.page.evaluate(() => window.__pomadeStores.useTabsStore.getState().flush())
    await run.stop()
    await run.start()

    await expect(run.counter(beta)).toHaveText('1')
    // Opening beta revives its agents on their sessions; the crewmate's mark comes with it.
    await setActiveProject(run.page, beta)
    await expect.poll(async () => (await run.tab(beta, crewmate)).status, { timeout: 30_000 }).toBe('live')
    await expect.poll(() => run.liveState(beta, crewmate), { timeout: 30_000 }).toBe('idle')
    expect(await run.tab(beta, crewmate)).toMatchObject({ kind: 'agent', crewmate: true, attention: true })
    await expect(run.counter(beta)).toHaveText('1')

    // Read the crewmate's tab, go back to the document, and let it end another turn.
    await run.page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [beta, crewmate] as const)
    await expect.poll(async () => (await run.tab(beta, crewmate)).attention ?? false).toBe(false)
    const doc = (await tabsOf(run.page, beta)).find((t) => t.kind === 'doc')!
    await run.page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [beta, doc.id] as const)
    await run.turn(beta, crewmate)
    await expect(run.counter(beta)).toHaveText('1')
  })

  test('T-406 a session resumed into a new tab with crewmate: true is a crewmate: its dot is not counted', async () => {
    test.slow()
    const sessionId = (await run.host.agentTabs.list()).find((t) => t.tabId === own)?.sessionId
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
    // The agent quits, so no live tab holds the session: resume opens a new one.
    await writePty(run.page, (await run.tab(beta, own)).termId!, '/exit\r')
    await expect.poll(async () => (await run.tab(beta, own)).kind, { timeout: 15_000 }).toBe('terminal')
    // Read its tab, and go back to the document: no dot of beta's counts now.
    await setActiveProject(run.page, beta)
    await run.page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [beta, own] as const)
    await expect.poll(async () => (await run.tab(beta, own)).attention ?? false).toBe(false)
    const doc = (await tabsOf(run.page, beta)).find((t) => t.kind === 'doc')!
    await run.page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [beta, doc.id] as const)
    await expect(run.counter(beta)).toHaveCount(0)

    const { tabId } = await run.host.agentTabs.resume({ agentId: AGENT, sessionId: sessionId!, projectId: beta, background: true, crewmate: true })
    expect(tabId).not.toBe(own)
    await expect.poll(async () => readBuffer(run.page, (await run.tab(beta, tabId)).termId!), { timeout: 30_000 }).toContain('for shortcuts')
    await expect.poll(() => run.liveState(beta, tabId), { timeout: 10_000 }).toBe('idle')
    expect(await run.tab(beta, tabId)).toMatchObject({ kind: 'agent', crewmate: true })
    await run.turn(beta, tabId)
    await expect(run.counter(beta)).toHaveCount(0)
  })
})

test.describe('T-404 a quit says how many crewmates are at work', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let dirs: string[]
  let run: Run
  let beta: string
  const crew: string[] = []
  let own: string

  /** Cmd+Q, from inside main, through the first dialog: the message of the second. */
  const quitMessage = async (): Promise<string> => {
    await run.app.evaluate(({ app }) => app.quit())
    await run.page.getByTestId('quit-ok').click()
    await expect(run.page.getByTestId('quit-confirm-sessions')).toBeVisible()
    return (await run.page.getByTestId('quit-sessions-message').textContent()) ?? ''
  }
  const cancel = async (): Promise<void> => {
    await run.page.getByTestId('quit-sessions-cancel').click()
    await expect(run.page.getByTestId('quit-confirm-sessions')).toHaveCount(0)
  }

  test.beforeAll(async () => {
    const prepared = await prepare()
    ;({ fixture, dirs } = prepared)
    ;({ beta } = fixture.projects)
    run = new Run(fixture, { ...prepared.env, POMADE_TEST_QUIT_CONFIRM: '1' }, prepared.log)
    await run.start()
  })

  test.afterAll(async () => {
    run?.host?.close()
    if (run?.app) {
      const closing = run.app.waitForEvent('close')
      await run.page?.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
      await closing
    }
    await fixture?.cleanup()
    for (const dir of dirs ?? []) await fs.rm(dir, { recursive: true, force: true })
  })

  test('two crewmates on a turn: the quit says so; the agent of the person working beside them is not one', async () => {
    test.slow()
    crew.push(await run.launch(beta, 'crew job 1', true), await run.launch(beta, 'crew job 2', true))
    own = await run.launch(beta, 'own job', false)
    await run.send(beta, crew[0], '/work', 'working')
    await run.send(beta, crew[1], '/work', 'working')
    await run.send(beta, own, '/work', 'working')

    expect(await quitMessage()).toBe('3 agents are still running. 2 crewmates are at work. Quitting ends them and loses their context.')
    await shot(run.page, 'quit-crewmates-at-work')
    await cancel()
  })

  test('one crewmate still on its turn: "1 crewmate is at work"', async () => {
    await run.send(beta, crew[0], '/done', 'idle')
    expect(await quitMessage()).toBe('3 agents are still running. 1 crewmate is at work. Quitting ends them and loses their context.')
    await cancel()
  })

  test('no crewmate on a turn: the quit is as it was', async () => {
    await run.send(beta, crew[1], '/done', 'idle')
    expect(await quitMessage()).toBe('3 agents are still running. Quitting ends them and loses their context.')
    await cancel()
  })
})
