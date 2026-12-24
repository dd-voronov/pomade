// modules: agents, terminal, core
// T-068 e2e — what an app reads of a turn that is over (docs/HOST-API.md §4 `agentTabs`): the state is `idle`
// also when the user's unsent text stands in the agent's input box — no text of an app is typed over it —
// and `seen` says whether the end was seen: by the tab in front, in the window in focus. The agents are the
// stand-in for their full-screen interfaces (fixtures/claude-tui.mjs); its log says what they got. A test
// window never has the system's focus and counts as focused: a spec emits `blur` and `focus` on it.
//
// State chains within the describe (one app, two agent tabs): append, never insert.

import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabChangedPayload, AgentTabInfo } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiLog } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { setActiveProject } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SENDER_ID = 't382-sender'
const SHOTS = shotsDir(__filename)
/** Longer than the agent scanner holds a state before it reports it (500 ms), with room for IPC. */
const QUIET_MS = 1500

test.describe('T-068 a turn that is over: idle with a draft, seen or not', () => {
  let fixture: Fixture
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let heard: AgentTabChangedPayload[]
  let alpha: string
  let beta: string
  let claude: { tabId: string; termId: string }
  let codex: { tabId: string; termId: string }

  const tabNow = async (tabId: string): Promise<AgentTabInfo | undefined> => (await host.agentTabs.list()).find((t) => t.tabId === tabId)
  const stateOf = async (tabId: string): Promise<string | undefined> => (await tabNow(tabId))?.state
  const seenOf = async (tabId: string): Promise<boolean | undefined> => (await tabNow(tabId))?.seen
  const dotOf = async (tabId: string): Promise<boolean> => (await tabsOf(page, alpha)).find((t) => t.id === tabId)?.attention === true
  const messages = async (): Promise<string[]> => (await tuiLog(log)).flatMap((e) => (e.message === undefined ? [] : [e.message]))
  /** The changes of `seen` heard for the tab: each event's changes, and what it says. */
  const seenEvents = (tabId: string): [string[], boolean | undefined][] =>
    heard.filter((e) => e.tab.tabId === tabId && e.changes.includes('seen')).map((e) => [e.changes, e.tab.seen])
  const windowEvent = (name: 'focus' | 'blur'): Promise<void> =>
    app.evaluate(({ BrowserWindow }, event) => {
      BrowserWindow.getAllWindows()[0].emit(event)
    }, name)
  const bringToFront = (tabId: string): Promise<void> =>
    page.evaluate(([pid, tid]) => window.__pomadeStores.useTabsStore.getState().setActive(pid, tid), [alpha, tabId] as const)

  /** The agent works on a turn. */
  const work = async ({ tabId, termId }: { tabId: string; termId: string }): Promise<void> => {
    await writePty(page, termId, '/work\r')
    await expect.poll(() => stateOf(tabId)).toBe('working')
  }
  /** Its turn ends, nothing in its input box. */
  const done = async ({ tabId, termId }: { tabId: string; termId: string }): Promise<void> => {
    await writePty(page, termId, '/done\r')
    await expect.poll(() => stateOf(tabId)).toBe('idle')
  }

  async function launch(agentId: string): Promise<{ tabId: string; termId: string }> {
    const { tabId } = await host.agentTabs.launch({ agentId, projectId: alpha })
    const termOf = async (): Promise<string> => (await tabsOf(page, alpha)).find((t) => t.id === tabId)?.termId ?? ''
    await expect.poll(termOf, { timeout: 20_000 }).not.toBe('')
    const termId = await termOf()
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain('? for shortcuts')
    await expect.poll(() => stateOf(tabId)).toBe('idle')
    return { tabId, termId }
  }

  async function start(): Promise<void> {
    app = await launchApp(fixture, { ...ownAgentStores(fixture), POMADE_DEV_APPS: resolve(__dirname, 'fixtures/apps/sender') })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, SENDER_ID)
    host = await clientAs(fixture.userDataDir, SENDER_ID, 'backend')
    heard = []
    await host.events.subscribe('agentTab.changed', (p) => heard.push(p))
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedClaudeTui(fixture.workspaceRoot, log, { 'claude-test': {}, codex: { CLAUDE_TUI_LOOK: 'codex' } })
    await start()
    codex = await launch('codex')
    claude = await launch('claude-test')
  })

  test.beforeEach(() => {
    heard.length = 0
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('a turn that ends while a text stands in the input box is idle; the text of an app is not typed over it', async () => {
    await bringToFront(codex.tabId)
    await work(codex)
    await writePty(page, codex.termId, 'half a thought')
    await writePty(page, codex.termId, '\x1b') // the turn ends, the text stays
    await expect.poll(() => stateOf(codex.tabId)).toBe('idle')
    expect(heard.filter((e) => e.tab.tabId === codex.tabId && e.changes.includes('state')).map((e) => e.tab.state)).toEqual(['working', 'idle'])
    // codex has no key that sets a text aside.
    const before = await messages()
    expect(await host.agentTabs.sendText({ tabId: codex.tabId, text: 'from the app' })).toEqual({ sent: false, reason: 'draft' })
    expect(await host.agentTabs.close(codex.tabId)).toEqual({ closed: false, reason: 'draft' })
    expect(await messages()).toEqual(before)
    await writePty(page, codex.termId, ', finished\r')
    await expect.poll(async () => (await messages()).slice(before.length)).toEqual(['half a thought, finished'])
  })

  test('claude sets the text aside for the text of an app, and brings it back', async () => {
    await bringToFront(claude.tabId)
    await work(claude)
    await writePty(page, claude.termId, 'one more thing')
    await writePty(page, claude.termId, '\x1b')
    await expect.poll(() => stateOf(claude.tabId)).toBe('idle')
    const before = (await messages()).length
    expect(await host.agentTabs.sendText({ tabId: claude.tabId, text: 'from the app' })).toEqual({ sent: true })
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['from the app'])
    await writePty(page, claude.termId, ', please\r')
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['from the app', 'one more thing, please'])
  })

  test('a permission prompt and a screen Pomade does not know are needs-you, and no end of a turn', async () => {
    await setActiveProject(page, beta)
    for (const order of ['/ask', '/menu']) {
      await writePty(page, claude.termId, `${order}\r`)
      await expect.poll(() => stateOf(claude.tabId)).toBe('needs-you')
      await writePty(page, claude.termId, '\x1b')
      await expect.poll(() => stateOf(claude.tabId)).toBe('idle')
    }
    expect(await seenOf(claude.tabId)).toBe(true)
    await setActiveProject(page, alpha)
  })

  test('a turn that ends in the tab in front is seen', async () => {
    await bringToFront(claude.tabId)
    await work(claude)
    await done(claude)
    await expectQuiet(async () => expect(await seenOf(claude.tabId)).toBe(true), QUIET_MS)
    expect(seenEvents(claude.tabId)).toEqual([])
  })

  test('one that ends in another tab is not, until the tab comes to the front: one event each', async () => {
    await work(codex)
    await done(codex)
    await expect.poll(() => seenOf(codex.tabId)).toBe(false)
    expect(seenEvents(codex.tabId)).toEqual([[['seen'], false]])
    // The idle state says it at once: no app shows the end as seen first.
    expect(heard.find((e) => e.tab.tabId === codex.tabId && e.changes.includes('state') && e.tab.state === 'idle')?.tab.seen).toBe(false)
    await saveShot(SHOTS, page, '01-turn-ended-in-the-other-tab')

    // The next turn starts and ends unseen too: nothing new to say.
    await work(codex)
    await done(codex)
    expect(await seenOf(codex.tabId)).toBe(false)

    await bringToFront(codex.tabId)
    await expect.poll(() => seenOf(codex.tabId)).toBe(true)
    await expectQuiet(async () => expect(seenEvents(codex.tabId)).toEqual([[['seen'], false], [['seen'], true]]), QUIET_MS)
  })

  test('one that ends while the window is not in focus is seen when the window has it again; the red dot goes by its own rule', async () => {
    await bringToFront(claude.tabId)
    await windowEvent('blur')
    await work(claude)
    await done(claude)
    await expect.poll(() => seenOf(claude.tabId)).toBe(false)
    expect(await dotOf(claude.tabId)).toBe(false)
    await windowEvent('focus')
    await expect.poll(() => seenOf(claude.tabId)).toBe(true)
    expect(seenEvents(claude.tabId)).toEqual([[['seen'], false], [['seen'], true]])
  })

  test('one that ends in a project not in front is seen once the project is opened; its dot stays, as ever', async () => {
    await setActiveProject(page, beta)
    await work(claude)
    await done(claude)
    await expect.poll(() => seenOf(claude.tabId)).toBe(false)
    expect(await dotOf(claude.tabId)).toBe(true)
    await setActiveProject(page, alpha)
    await expect.poll(() => seenOf(claude.tabId)).toBe(true)
    expect(await dotOf(claude.tabId)).toBe(true)
  })

  test('Exit all agents asks before its /exit goes behind an unsent text of an idle agent', async () => {
    await work(claude)
    await writePty(page, claude.termId, 'half a thought')
    await writePty(page, claude.termId, '\x1b')
    await expect.poll(() => stateOf(claude.tabId)).toBe('idle')
    const before = await messages()
    await page.getByTestId('bulk-actions').click()
    await page.getByTestId('bulk-exit-agents').click()
    const guard = page.getByTestId('bulk-close-guard')
    await expect(guard).toContainText('Close agent?')
    await expect(guard).toContainText('holds text you have not sent. Closing it ends the session, and that text is lost.')
    await saveShot(SHOTS, page, '02-exit-all-asks-for-unsent-text')
    await page.getByTestId('bulk-close-cancel').click()
    await expect(guard).toHaveCount(0)
    expect(await messages()).toEqual(before)
  })

  test('an end not seen is still not seen after a restart, until the tab is in front', async () => {
    await writePty(page, claude.termId, '\r') // the unsent text goes
    await setActiveProject(page, beta)
    await work(claude)
    await done(claude)
    await expect.poll(() => seenOf(claude.tabId)).toBe(false)
    host.close()
    await app.close()
    await start()
    await expect.poll(() => seenOf(claude.tabId)).toBe(false)
    expect(await seenOf(codex.tabId)).toBe(true)
    await setActiveProject(page, alpha)
    await expect.poll(() => seenOf(claude.tabId)).toBe(true)
  })
})
