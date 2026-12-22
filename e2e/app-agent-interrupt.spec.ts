// modules: agents, terminal, core
// T-399 e2e — `agentTabs.interrupt` (docs/HOST-API.md §4 `agentTabs`): an app's backend ends the turn of an
// agent in a tab it opened — the agent and its tab stay, at rest, and `close` then ends it (a stop) — for
// claude's look and codex's, while it works, at a permission prompt, and with a queued message that becomes
// the next turn. Claude's look puts a message it has not begun to answer back into its box: cleared when the
// app had handed it over, kept when the user typed it. Nothing is pressed for an idle agent, a screen
// outside a turn, the user's tab, another's or an unknown one. The agents are the stand-in for their
// full-screen interfaces (fixtures/claude-tui.mjs), which interrupt as the real CLIs do; its log is the
// oracle — every Esc it got and what it did.
//
// State chains within the describe (one app, one workspace): append, never insert.

import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabInfo } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiLog, type TuiLogEntry } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APPS = resolve(__dirname, 'fixtures/apps')
const APP_ID = 't382-sender'
const OTHER_ID = 't393-other'

test.describe('T-399 an app interrupts an agent it started', () => {
  let fixture: Fixture
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let other: HostClient
  let alpha: string

  const tabNow = async (tabId: string): Promise<AgentTabInfo | undefined> => (await host.agentTabs.list()).find((t) => t.tabId === tabId)
  const stateOf = async (tabId: string): Promise<string | undefined> => (await tabNow(tabId))?.state
  const termOf = async (tabId: string): Promise<string> => (await tabsOf(page, alpha)).find((t) => t.id === tabId)?.termId ?? ''
  /** What the agent's Esc presses did, from the `from`-th log line on. */
  const escs = async (from: number): Promise<TuiLogEntry[]> => (await tuiLog(log)).slice(from).filter((e) => e.esc !== undefined)
  const logLength = async (): Promise<number> => (await tuiLog(log)).length

  /** Launch `agentId` from `client` in Alpha, in the background; resolves with its tab once its input box is drawn. */
  async function launch(client: HostClient, agentId = 'claude-test'): Promise<{ tabId: string; termId: string }> {
    const { tabId } = await client.agentTabs.launch({ agentId, projectId: alpha, background: true })
    await expect.poll(() => termOf(tabId), { timeout: 20_000 }).not.toBe('')
    const termId = await termOf(tabId)
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain('? for shortcuts')
    await expect.poll(() => stateOf(tabId)).toBe('idle')
    return { tabId, termId }
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedClaudeTui(fixture.workspaceRoot, log, { 'claude-test': {}, codex: { CLAUDE_TUI_LOOK: 'codex' } })
    app = await launchApp(fixture, { ...ownAgentStores(fixture), POMADE_DEV_APPS: `${join(APPS, 'sender')};${join(APPS, 'other')}` })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    await waitForSocket(fixture.userDataDir, OTHER_ID)
    host = await clientAs(fixture.userDataDir, APP_ID, 'backend')
    other = await clientAs(fixture.userDataDir, OTHER_ID, 'backend')
  })

  test.afterAll(async () => {
    host?.close()
    other?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('a working agent: one Esc ends its turn, the agent and its tab stay at rest; close then ends it — a stop', async () => {
    const { tabId, termId } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId, text: '/work' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(tabId)).toBe('working')
    const from = await logLength()
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'working' })

    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
    expect((await escs(from)).map((e) => e.esc)).toEqual(['interrupted'])
    expect(await stateOf(tabId)).toBe('idle')
    expect(await readBuffer(page, termId)).toContain('Interrupted · What should Claude do instead?')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
    expect(await tabNow(tabId)).toBeUndefined()
  })

  test('an agent at a permission prompt is on a turn: the Esc answers it No, and the turn ends', async () => {
    const { tabId } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId, text: '/ask' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(tabId)).toBe('needs-you')
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
    expect((await tuiLog(log)).slice(from).flatMap((e) => (e.answered === undefined ? [] : [e.answered]))).toEqual(['no'])
    expect(await stateOf(tabId)).toBe('idle')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test("an idle agent: nothing to interrupt, and no key goes in — the user's unsent text stays", async () => {
    const { tabId, termId } = await launch(host)
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: false, reason: 'idle' })
    await writePty(page, termId, 'half a thought')
    await expect.poll(() => readBuffer(page, termId)).toContain('half a thought')
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: false, reason: 'idle' })
    expect(await escs(from)).toEqual([])
    await writePty(page, termId, '\x15')
    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test('a screen outside a turn: the agent waits for the user, and no key goes in', async () => {
    const { tabId, termId } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId, text: '/menu' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(tabId)).toBe('needs-you')
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: false, reason: 'needs-you' })
    expect(await escs(from)).toEqual([])
    expect(await stateOf(tabId)).toBe('needs-you')
    await writePty(page, termId, '\x1b')
    await expect.poll(() => stateOf(tabId)).toBe('idle')
    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test('claude puts back a message it has not begun to answer: cleared when the app handed it over', async () => {
    const { tabId } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId, text: '/hang' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(tabId)).toBe('working')
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
    expect((await escs(from)).map((e) => [e.esc, e.restored ?? e.cleared ?? null])).toEqual([
      ['interrupted', '/hang'],
      ['once', null],
      ['cleared', '/hang']
    ])
    expect(await stateOf(tabId)).toBe('idle')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test('the same message typed by the user stays in the box: close refuses it as their draft', async () => {
    const { tabId, termId } = await launch(host)
    await writePty(page, termId, '/hang\r')
    await expect.poll(() => stateOf(tabId)).toBe('working')
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
    expect((await escs(from)).map((e) => [e.esc, e.restored ?? null])).toEqual([['interrupted', '/hang']])
    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: false, reason: 'draft' })
    await writePty(page, termId, '\x15')
    await expect.poll(() => host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test('a queued message that becomes the next turn: a second press ends that one too, and its text is cleared', async () => {
    const { tabId } = await launch(host)
    expect(await host.agentTabs.sendText({ tabId, text: '/work' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(tabId)).toBe('working')
    expect(await host.agentTabs.sendText({ tabId, text: 'Water bed 3.' })).toEqual({ sent: true })
    const from = await logLength()
    expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
    expect((await escs(from)).map((e) => [e.esc, e.restored ?? e.cleared ?? null])).toEqual([
      ['interrupted', null],
      ['interrupted', 'Water bed 3.'],
      ['once', null],
      ['cleared', 'Water bed 3.']
    ])
    expect((await tuiLog(log)).slice(from).flatMap((e) => (e.message === undefined ? [] : [e.message]))).toEqual(['Water bed 3.'])
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test("codex: one Esc ends its turn, and nothing comes back into its box", async () => {
    const { tabId, termId } = await launch(host, 'codex')
    for (const order of ['/work', '/hang']) {
      expect(await host.agentTabs.sendText({ tabId, text: order })).toEqual({ sent: true })
      await expect.poll(() => stateOf(tabId)).toBe('working')
      const from = await logLength()
      expect(await host.agentTabs.interrupt(tabId)).toEqual({ interrupted: true })
      expect((await escs(from)).map((e) => [e.esc, e.restored ?? null])).toEqual([['interrupted', null]])
      expect(await stateOf(tabId)).toBe('idle')
    }
    expect(await readBuffer(page, termId)).toContain('■ Conversation interrupted')
    expect(await host.agentTabs.close(tabId)).toEqual({ closed: true })
  })

  test("the user's tab and another app's are not the app's; an unknown tab is refused, and so is one whose agent ended", async () => {
    const mine = await page.evaluate(async (pid) => {
      const stores = window.__pomadeStores
      const project = stores.useWorkspaceStore.getState().projectById(pid)!
      const agent = (await window.pomade.agents.roster()).find((a) => a.id === 'claude-test')!
      return stores.useTerminalsStore.getState().startAgent(project, agent)
    }, alpha)
    await expect.poll(() => stateOf(mine), { timeout: 20_000 }).toBe('idle')
    const { tabId: theirs } = await launch(other)
    const ownTerm = await termOf(mine)
    await writePty(page, ownTerm, '/work\r')
    expect(await other.agentTabs.sendText({ tabId: theirs, text: '/work' })).toEqual({ sent: true })
    await expect.poll(() => stateOf(mine)).toBe('working')
    await expect.poll(() => stateOf(theirs)).toBe('working')
    const from = await logLength()

    expect(await host.agentTabs.interrupt(mine)).toEqual({ interrupted: false, reason: 'not-yours' })
    expect(await host.agentTabs.interrupt(theirs)).toEqual({ interrupted: false, reason: 'not-yours' })
    expect(await host.agentTabs.interrupt('nope')).toEqual({ interrupted: false, reason: 'unknown-tab' })
    expect(await escs(from)).toEqual([])
    expect(await stateOf(mine)).toBe('working')

    expect(await other.agentTabs.interrupt(theirs)).toEqual({ interrupted: true })
    // An agent that hands its shell back leaves the agent tabs: its tab is a terminal now.
    expect(await other.agentTabs.sendText({ tabId: theirs, text: '/exit' })).toEqual({ sent: true })
    await expect.poll(() => tabNow(theirs), { timeout: 15_000 }).toBeUndefined()
    expect(await other.agentTabs.interrupt(theirs)).toEqual({ interrupted: false, reason: 'unknown-tab' })
    await writePty(page, ownTerm, '/done\r')
  })
})
