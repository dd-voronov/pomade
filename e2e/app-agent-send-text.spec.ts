// modules: agents, terminal, core
// T-382 e2e — `agentTabs.sendText` (docs/HOST-API.md §4 `agentTabs`): an app's backend, with no frame of
// the app open, submits texts to an agent in a tab that is not in front. The agent is a stand-in for
// claude's full-screen interface (fixtures/claude-tui.mjs); its log is the oracle — each message it got,
// whole, and each answer its permission dialog got. The shells read a temp ZDOTDIR whose prompt hook can be
// made slow: the moment after an agent ends in which nothing on screen says so yet.
//
// State chains within the describe (one app, one agent tab): append, never insert.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabChangedPayload, AgentTabInfo } from 'pomade-kit/protocol'
import { HostError, type HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { activeProjectOf, activeTabOf, setActiveProject } from './fixtures/hello-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SENDER_DIR = resolve(__dirname, 'fixtures/apps/sender')
const SENDER_ID = 't382-sender'
const TUI = resolve(__dirname, 'fixtures/claude-tui.mjs')

interface LogEntry {
  started?: number
  message?: string
  answered?: string
}

test.describe('T-382 an app sends text to a running agent', () => {
  let fixture: Fixture
  let zdotdir: string
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let heard: AgentTabChangedPayload[]
  let alpha: string
  let beta: string
  let tabId: string
  let termId: string

  const entries = async (): Promise<LogEntry[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as LogEntry)
  const messages = async (): Promise<string[]> => (await entries()).flatMap((e) => (e.message === undefined ? [] : [e.message]))
  const answers = async (): Promise<string[]> => (await entries()).flatMap((e) => (e.answered === undefined ? [] : [e.answered]))
  const send = (text: string, sessionId?: string) => host.agentTabs.sendText({ tabId, text, ...(sessionId ? { sessionId } : {}) })
  const tabNow = async (): Promise<AgentTabInfo | undefined> => (await host.agentTabs.list()).find((t) => t.tabId === tabId)
  const stateNow = async (): Promise<string | undefined> => (await tabNow())?.state
  /** The user types into the agent's tab, as the terminal pane would send it. */
  const typed = (data: string): Promise<void> => writePty(page, termId, data)

  async function start(): Promise<void> {
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, SENDER_ID)
    host = await clientAs(fixture.userDataDir, SENDER_ID, 'backend')
    heard = []
    await host.events.subscribe('agentTab.changed', (p) => heard.push(p))
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    zdotdir = await tempDir('pomade-t382-zdotdir-')
    log = join(fixture.userDataDir, 'claude-tui.log')
    await fs.writeFile(
      join(zdotdir, '.zshrc'),
      `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t382> "\nslow_prompt() { [[ -f "${zdotdir}/slow" ]] && sleep 2 }\nprecmd_functions=(slow_prompt $precmd_functions)\n`
    )
    // The agent runs under a script of its own, like a folder agent's launcher.
    await seedFakeAgent(fixture, { script: `#!/bin/zsh\n"${process.execPath}" "${TUI}" "$@"\n` })
    env = {
      POMADE_DEV_APPS: SENDER_DIR,
      ZDOTDIR: zdotdir,
      CLAUDE_TUI_LOG: log,
      CLAUDE_TUI_STORE: join(fixture.workspaceRoot, 'Agents/claude-test')
    }
    ;({ alpha, beta } = fixture.projects)
    await start()
    ;({ tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha }))
    termId = (await tabsOf(page, alpha)).find((t) => t.id === tabId)!.termId!
    await setActiveProject(page, beta)
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  test('several lines arrive as one message, also while the agent starts; the tab and project in front stay', async () => {
    const inFront = await activeTabOf(page, beta)
    expect(await send('Approved.\n\n- one change:\tthe title\nThanks')).toEqual({ sent: true })
    await expect.poll(messages).toEqual(['Approved.\n\n- one change:\tthe title\nThanks'])
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await activeTabOf(page, beta)).toBe(inFront)
    // It is the session's first prompt, as if the user had typed it.
    await expect.poll(async () => (await tabNow())?.sessionId, { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/)
    expect(heard.some((e) => e.tab.tabId === tabId && e.session?.cause === 'first')).toBe(true)
  })

  test('texts that act as keys stay messages: a leading "!", a trailing "\\", an end of paste; the longest text is whole', async () => {
    const long = `${'0123456789abcde\n'.repeat(1023)}the last word.`.padEnd(16_384, '.')
    const before = (await messages()).length
    for (const text of ['!touch pwned', 'ends with \\', 'a\x1b[201~\rb', long]) expect(await send(text)).toEqual({ sent: true })
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['!touch pwned', 'ends with \\', 'a[201~\nb', long])
  })

  test('a working agent takes the text as its next message', async () => {
    const before = (await messages()).length
    await typed('/work\r')
    await expect.poll(stateNow).toBe('working')
    expect(await send('After this,\ngo on')).toEqual({ sent: true })
    expect(await messages()).toHaveLength(before)
    await typed('/done\r')
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['After this,\ngo on'])
    await expect.poll(stateNow).toBe('idle')
  })

  test('at a permission prompt nothing is typed: needs-you; the event of its answer is when a retry gets through', async () => {
    await typed('/ask\r')
    await expect.poll(stateNow).toBe('needs-you')
    const before = (await messages()).length
    expect(await send('go on')).toEqual({ sent: false, reason: 'needs-you' })
    expect(await answers()).toEqual([])

    // What an app does with a kept text: try again on each change of the tab.
    const kept = 'kept until answered'
    let done = false
    await host.events.subscribe('agentTab.changed', (p) => {
      if (done || p.tab.tabId !== tabId) return
      done = true
      void send(kept).then((r) => (done = r.sent))
    })
    heard.length = 0
    await typed('\x1b')
    await expect.poll(() => heard.filter((e) => e.changes.includes('state')).map((e) => e.tab.state)).toContain('idle')
    await expect.poll(async () => (await messages()).slice(before)).toEqual([kept])
    expect(await answers()).toEqual(['no'])
  })

  test('a prompt answered with work to do is heard as working', async () => {
    await typed('/ask\r')
    await expect.poll(stateNow).toBe('needs-you')
    heard.length = 0
    await typed('\r')
    await typed('/work\r')
    await expect.poll(() => heard.filter((e) => e.changes.includes('state')).map((e) => e.tab.state)).toContain('working')
    expect(await answers()).toEqual(['no', 'yes'])
    await typed('/done\r')
    await expect.poll(stateNow).toBe('idle')
  })

  test('a screen without the input box gets nothing either', async () => {
    const before = await messages()
    await typed('/menu\r')
    await expect.poll(stateNow).toBe('needs-you')
    expect(await send('go on')).toEqual({ sent: false, reason: 'needs-you' })
    await typed('\x1b')
    await expect.poll(stateNow).toBe('idle')
    expect(await messages()).toEqual(before)
  })

  test('sessionId: the tab\'s own session gets the text, another one does not', async () => {
    const before = (await messages()).length
    const { sessionId } = (await tabNow())!
    expect(await send('to the other', '11111111-2222-3333-4444-555555555555')).toEqual({ sent: false, reason: 'other-session' })
    expect(await send('to this one', sessionId!)).toEqual({ sent: true })
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['to this one'])
  })

  test('the user\'s unsent text is neither sent nor lost', async () => {
    const before = (await messages()).length
    await typed('half a thought')
    expect(await send('from the app')).toEqual({ sent: true })
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['from the app'])
    await typed(', finished\r')
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['from the app', 'half a thought, finished'])
  })

  test('a draft that cannot be set aside is a refusal: the agent has one set aside already', async () => {
    const before = await messages()
    await typed('first\x13')
    await typed('second')
    expect(await send('from the app')).toEqual({ sent: false, reason: 'draft' })
    expect(await messages()).toEqual(before)
    await typed('\r')
    await expect.poll(async () => (await messages()).slice(before.length)).toEqual(['second'])
    await typed('\r')
    await expect.poll(async () => (await messages()).slice(before.length)).toEqual(['second', 'first'])
  })

  test('sends at once do not mix, with each other or with what the user types', async () => {
    const before = (await messages()).length
    await typed('draft')
    const sends = ['one\n1', 'two\n2', 'three\n3'].map((t) => send(t))
    const typing = (async () => {
      for (const c of ' typed on') await typed(c)
    })()
    expect(await Promise.all(sends)).toEqual([{ sent: true }, { sent: true }, { sent: true }])
    await typing
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['one\n1', 'two\n2', 'three\n3'])
    await typed('\r')
    await expect.poll(async () => (await messages()).slice(before + 3)).toEqual(['draft typed on'])
  })

  test('after a /clear the tab is not known to be on its old session until the next prompt', async () => {
    const { sessionId } = (await tabNow())!
    const before = (await messages()).length
    await setActiveProject(page, alpha)
    await page.getByTestId(`terminal-${tabId}`).click({ position: { x: 60, y: 60 } })
    await page.keyboard.type('/clear')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await messages()).slice(before)).toEqual(['/clear'])
    await setActiveProject(page, beta)
    expect((await tabNow())!.sessionId).toBe(sessionId)
    expect(await send('for the old session', sessionId!)).toEqual({ sent: false, reason: 'other-session' })
    expect((await messages()).slice(before)).toEqual(['/clear'])
  })

  test('an agent that just ended, its shell not back at the prompt yet: exited, and the shell runs nothing', async () => {
    const pid = (await entries()).find((e) => e.started !== undefined)!.started!
    await fs.writeFile(join(zdotdir, 'slow'), '')
    heard.length = 0
    process.kill(pid, 'SIGKILL')
    const witness = join(fixture.workspaceRoot, 'pwned')
    expect(await send(`touch "${witness}"`)).toEqual({ sent: false, reason: 'exited' })
    await fs.rm(join(zdotdir, 'slow'))
    await expect.poll(() => heard.filter((e) => e.tab.tabId === tabId).flatMap((e) => e.changes), { timeout: 15_000 }).toContain('closed')
    // The tab is a plain terminal now.
    expect((await tabsOf(page, alpha)).find((t) => t.id === tabId)?.kind).toBe('terminal')
    expect(await send(`touch "${witness}"`)).toEqual({ sent: false, reason: 'exited' })
    await writePty(page, termId, 'echo SHELL_"IDLE"\r')
    await expect.poll(() => readBuffer(page, termId), { timeout: 15_000 }).toContain('SHELL_IDLE')
    await expect(fs.stat(witness)).rejects.toThrow()
    expect(await readBuffer(page, termId)).not.toContain(witness)
  })

  test('a tab restored and not opened since Pomade started has no agent; a closed or unknown tab is not-found', async () => {
    ;({ tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha }))
    await setActiveProject(page, beta)
    // No session bound yet (`sessionId: null`): a text for a named session is not for this tab.
    expect((await tabNow())!.sessionId).toBeNull()
    expect(await send('for a named one', '11111111-2222-3333-4444-555555555555')).toEqual({ sent: false, reason: 'other-session' })
    expect(await send('a session to restore')).toEqual({ sent: true })
    await expect.poll(async () => (await tabNow())?.sessionId, { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/)
    host.close()
    await app.close()

    await start()
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await send('nobody is there')).toEqual({ sent: false, reason: 'exited' })
    expect(await activeProjectOf(page)).toBe(beta)

    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [alpha, tabId] as const)
    for (const id of [tabId, 'nope']) {
      const err = await host.agentTabs.sendText({ tabId: id, text: 'x' }).catch((e: unknown) => e)
      expect((err as HostError).code).toBe('not-found')
    }
  })
})
