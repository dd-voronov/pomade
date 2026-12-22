// modules: agents, terminal, core
// T-393 e2e — `agentTabs.close` (docs/HOST-API.md §4 `agentTabs`): an app's backend closes an agent tab it
// opened — the agent's process ends, the tab leaves its strip, no dialog asks — and is refused, with the tab
// as it was, for the user's tab, another app's, an unknown one, and an agent that works, waits for the user
// or holds their unsent text. T-406: with `endBackgroundWork`, an agent whose turn is over but whose
// background shell still runs is closed too, and the shell ends with it. The agent is the stand-in for claude's full-screen interface
// (fixtures/claude-tui.mjs); its log gives each run's pid, the oracle for "the process is gone".
//
// State chains within the describe (two apps, one workspace, one restart): append, never insert.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabChangedPayload, AgentTabInfo } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { activeProjectOf, activeTabOf, setActiveProject } from './fixtures/hello-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APPS = resolve(__dirname, 'fixtures/apps')
const APP_ID = 't382-sender'
const OTHER_ID = 't393-other'
const TUI = resolve(__dirname, 'fixtures/claude-tui.mjs')

interface LogEntry {
  started?: number
  message?: string
  background?: number
}

test.describe('T-393 an app closes an agent tab it opened', () => {
  let fixture: Fixture
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let other: HostClient
  let heard: AgentTabChangedPayload[]
  let alpha: string
  let beta: string

  const entries = async (): Promise<LogEntry[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as LogEntry)
  const pids = async (): Promise<number[]> => (await entries()).flatMap((e) => (e.started === undefined ? [] : [e.started]))
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const tabNow = async (tabId: string): Promise<AgentTabInfo | undefined> => (await host.agentTabs.list()).find((t) => t.tabId === tabId)
  const termOf = async (tabId: string): Promise<string> => {
    for (const p of [alpha, beta]) {
      const t = (await tabsOf(page, p)).find((x) => x.id === tabId)
      if (t?.termId) return t.termId
    }
    throw new Error(`no term for ${tabId}`)
  }
  const inStrip = async (tabId: string): Promise<boolean> =>
    [...(await tabsOf(page, alpha)), ...(await tabsOf(page, beta))].some((t) => t.id === tabId)

  /** Launch the agent from `client` in Alpha, in the background; resolves with its tab and its process, once it waits for a prompt. */
  async function launch(client: HostClient): Promise<{ tabId: string; pid: number }> {
    const before = (await pids()).length
    const { tabId } = await client.agentTabs.launch({ agentId: 'claude-test', projectId: alpha, background: true })
    await expect.poll(async () => (await pids()).length, { timeout: 20_000 }).toBe(before + 1)
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('idle')
    // Its input box is drawn: before that the agent is still starting, which counts as working.
    const termId = await termOf(tabId)
    await expect.poll(() => readBuffer(page, termId), { timeout: 15_000 }).toContain('? for shortcuts')
    return { tabId, pid: (await pids())[before] }
  }

  async function start(): Promise<void> {
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    await waitForSocket(fixture.userDataDir, OTHER_ID)
    host = await clientAs(fixture.userDataDir, APP_ID, 'backend')
    other = await clientAs(fixture.userDataDir, OTHER_ID, 'backend')
    heard = []
    await host.events.subscribe('agentTab.changed', (p) => heard.push(p))
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedFakeAgent(fixture, { script: `#!/bin/zsh\n"${process.execPath}" "${TUI}" "$@"\n` })
    env = {
      POMADE_DEV_APPS: `${join(APPS, 'sender')};${join(APPS, 'other')}`,
      CLAUDE_TUI_LOG: log,
      CLAUDE_TUI_STORE: join(fixture.workspaceRoot, 'Agents/claude-test')
    }
    ;({ alpha, beta } = fixture.projects)
    await start()
    await setActiveProject(page, beta)
  })

  test.afterAll(async () => {
    host?.close()
    other?.close()
    await app?.close().catch(() => {})
    // A background shell of the stand-in that a failed test left behind.
    for (const { background } of await entries()) if (background !== undefined && alive(background)) process.kill(-background, 'SIGKILL')
    await fixture?.cleanup()
  })

  test('an idle agent the app launched: its process ends and its tab goes, with no dialog; the project in front stays', async () => {
    const { tabId, pid } = await launch(host)
    const inFront = await activeTabOf(page, beta)
    expect(alive(pid)).toBe(true)
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
    expect(await inStrip(tabId)).toBe(false)
    await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false)
    await expect.poll(() => heard.filter((e) => e.tab.tabId === tabId).flatMap((e) => e.changes)).toContain('closed')
    await expect(page.getByTestId('terminal-close-confirm')).toHaveCount(0)
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await activeTabOf(page, beta)).toBe(inFront)
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'unknown-tab' })
  })

  test('an agent that works, waits for the user or holds their unsent text stays; idle again, it closes', async () => {
    const { tabId, pid } = await launch(host)
    const termId = await termOf(tabId)
    const typed = (data: string): Promise<void> => writePty(page, termId, data)

    await typed('/work\r')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('working')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'working' })
    await typed('/done\r')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('idle')

    await typed('/ask\r')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('needs-you')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'needs-you' })
    await typed('\x1b')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('idle')

    await typed('half a thought')
    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'draft' })
    expect(await inStrip(tabId)).toBe(true)
    expect(alive(pid)).toBe(true)
    await typed('\r')
    await expect.poll(async () => (await entries()).some((e) => e.message === 'half a thought')).toBe(true)

    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: true })
    await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false)
    expect(await inStrip(tabId)).toBe(false)
  })

  test("the user's tab and another app's tab are not the app's; an unknown tab is refused", async () => {
    const runs = (await pids()).length
    const mine = await page.evaluate(async (pid) => {
      const stores = window.__pomadeStores
      const project = stores.useWorkspaceStore.getState().projectById(pid)!
      const agent = (await window.pomade.agents.roster()).find((a) => a.id === 'claude-test')!
      return stores.useTerminalsStore.getState().startAgent(project, agent)
    }, alpha)
    await expect.poll(async () => (await pids()).length, { timeout: 20_000 }).toBe(runs + 1)
    await expect.poll(async () => (await tabNow(mine))?.state).toBe('idle')
    const { tabId: theirs, pid } = await launch(other)

    expect(await host.agentTabs.close(mine)).toEqual({ closed: false, reason: 'not-yours' })
    expect(await other.agentTabs.close(mine)).toEqual({ closed: false, reason: 'not-yours' })
    expect(await host.agentTabs.close(theirs)).toEqual({ closed: false, reason: 'not-yours' })
    expect(await host.agentTabs.close('nope')).toEqual({ closed: false, reason: 'unknown-tab' })
    expect(await inStrip(mine)).toBe(true)
    expect(alive(pid)).toBe(true)

    expect(await other.agentTabs.close(theirs)).toEqual({ closed: true })
    await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false)
  })

  test('a session the app resumed into a new tab is its tab, after a restart too, where the agent has not been revived', async () => {
    const { tabId: first } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId: first, text: 'a session to resume' })).toEqual({ sent: true })
    await expect.poll(async () => (await tabNow(first))?.sessionId, { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/)
    const sessionId = (await tabNow(first))!.sessionId!
    await expect.poll(() => host.agentTabs.close(first)).toEqual({ closed: true })

    const { tabId } = await host.agentTabs.resume({ agentId: 'claude-test', sessionId, projectId: alpha, background: true })
    expect(tabId).not.toBe(first)
    await expect.poll(async () => (await tabNow(tabId))?.sessionId, { timeout: 20_000 }).toBe(sessionId)
    host.close()
    other.close()
    await app.close()

    await start()
    expect((await tabNow(tabId))?.state).toBe('exited')
    expect(await other.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'not-yours' })
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
    expect(await inStrip(tabId)).toBe(false)
  })

  test('T-406 an idle agent whose background shell still runs: refused without endBackgroundWork; with it, the agent and its shell end, a turn and a draft still stay', async () => {
    const { tabId, pid } = await launch(host)
    const termId = await termOf(tabId)
    const typed = (data: string): Promise<void> => writePty(page, termId, data)
    const rest = (): Promise<string> => page.evaluate((tid) => window.pomade.pty.agentRest(tid), termId)

    await typed('/bg\r')
    await expect.poll(async () => (await entries()).some((e) => e.background !== undefined)).toBe(true)
    const shell = (await entries()).find((e) => e.background !== undefined)!.background!
    // Main reads the footer's "· 1 shell": the turn is over, its work is not.
    await expect.poll(rest, { timeout: 10_000 }).toBe('background')
    expect((await tabNow(tabId))?.state).toBe('idle')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'working' })
    expect(await host.agentTabs.close(tabId, { endBackgroundWork: false })).toEqual({ closed: false, reason: 'working' })
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: false, reason: 'idle' })

    await typed('/work\r')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('working')
    expect(await host.agentTabs.close(tabId, { endBackgroundWork: true })).toEqual({ closed: false, reason: 'working' })
    await typed('/done\r')
    await expect.poll(async () => (await tabNow(tabId))?.state).toBe('idle')

    await typed('half a thought')
    await expect.poll(() => host.agentTabs.close(tabId, { endBackgroundWork: true })).toEqual({ closed: false, reason: 'draft' })
    await typed('\x15')
    await expect.poll(rest, { timeout: 10_000 }).toBe('background')
    expect(await inStrip(tabId)).toBe(true)
    expect(alive(pid)).toBe(true)
    expect(alive(shell)).toBe(true)

    expect(await host.agentTabs.close(tabId, { endBackgroundWork: true })).toEqual({ closed: true })
    expect(await inStrip(tabId)).toBe(false)
    await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false)
    await expect.poll(() => alive(shell), { timeout: 15_000 }).toBe(false)
    await expect.poll(() => heard.filter((e) => e.tab.tabId === tabId).flatMap((e) => e.changes)).toContain('closed')
    await expect(page.getByTestId('terminal-close-confirm')).toHaveCount(0)
  })
})
