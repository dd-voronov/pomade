// modules: agents, terminal, core
// T-396 e2e — an agent started with words gets them once its input box is on screen, however long it takes
// to start: an app's launch prompt (in front and in the background), and "New agent chat"'s file and quote,
// for claude and codex. The agents are the stand-in for their full-screen interfaces
// (fixtures/claude-tui.mjs) started slowly — for 3 s their terminals stay cooked, where an Enter is a new
// line — and the stand-in's log is the oracle: what each agent got as a message. An agent that never shows
// its input box, or ends at once, gets nothing, and a toast says so; for a launch in the background, the
// launching app hears it too (`agentTab.promptDropped`), and the toast shows the tab.
//
// State chains within the describe (one app): append, never insert.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabPromptDroppedPayload } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiLog, tuiMessages } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { activeProjectOf, activeTabOf } from './fixtures/hello-app'
import { readBuffer, tabsOf } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const SENDER_DIR = resolve(__dirname, 'fixtures/apps/sender')
const SENDER_ID = 't382-sender'
/** How long the slow stand-ins keep their terminals cooked: longer than any fixed wait Pomade could get away with. */
const START_MS = '3000'
/** For the agent that never shows its input box: Pomade's own bound is 30 s (first-message.unit.test.ts). */
const START_MAX_MS = 5_000

test.describe('T-396 an agent’s first words wait for its input box', () => {
  let fixture: Fixture
  let zdotdir: string
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let alpha: string
  let beta: string

  const messagesOf = (agent: string): Promise<string[]> => tuiMessages(log, agent)
  const termOf = async (projectId: string, tabId: string): Promise<string> =>
    (await tabsOf(page, projectId)).find((t) => t.id === tabId)?.termId ?? ''
  /** "New agent chat": start `agentId` in alpha with `instruction` submitted and `text` typed; its terminal. */
  const newChat = async (agentId: string, instruction: string, text: string): Promise<string> => {
    const before = new Set((await tabsOf(page, alpha)).map((t) => t.id))
    await page.evaluate(
      async ([pid, id, instruction, text]) => {
        const project = window.__pomadeStores.useWorkspaceStore.getState().projectById(pid)
        const agent = (await window.pomade.agents.roster()).find((a) => a.id === id)
        await window.__pomadeStores.useTerminalsStore.getState().startAgentWithContext(project, agent, { instruction, typeText: text })
      },
      [alpha, agentId, instruction, text] as const
    )
    const tab = (await tabsOf(page, alpha)).find((t) => !before.has(t.id))!
    return tab.termId!
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    zdotdir = await tempDir('pomade-t396-zdotdir-')
    log = join(fixture.userDataDir, 'claude-tui.log')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t396> "\n`)
    for (const agent of ['claude-stuck', 'claude-gone']) {
      await fs.mkdir(join(fixture.workspaceRoot, 'Agents', agent), { recursive: true })
      await fs.writeFile(join(fixture.workspaceRoot, 'Agents', agent, 'CLAUDE.md'), `# ${agent}\n`)
    }
    await seedClaudeTui(fixture.workspaceRoot, log, {
      'claude-test': { CLAUDE_TUI_START_MS: START_MS },
      codex: { CLAUDE_TUI_START_MS: START_MS, CLAUDE_TUI_LOOK: 'codex' },
      // Shows nothing, ever.
      'claude-stuck': { CLAUDE_TUI_START_MS: '600000' }
    })
    // Ends at once, as a command that is not found or not logged in does.
    await fs.writeFile(join(fixture.workspaceRoot, 'claude-gone-tui.sh'), '#!/bin/zsh\necho "Not logged in"\nexit 1\n', { mode: 0o755 })
    const agents = JSON.parse(await fs.readFile(join(fixture.workspaceRoot, '.pomade/agents.json'), 'utf8')) as { commands: Record<string, string> }
    agents.commands['claude-gone'] = join(fixture.workspaceRoot, 'claude-gone-tui.sh')
    await fs.writeFile(join(fixture.workspaceRoot, '.pomade/agents.json'), JSON.stringify(agents))

    app = await launchApp(fixture, { ...ownAgentStores(fixture), POMADE_DEV_APPS: SENDER_DIR, ZDOTDIR: zdotdir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, SENDER_ID)
    host = await clientAs(fixture.userDataDir, SENDER_ID, 'backend')
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  test('a launch prompt in front: whole and sent, from a claude that takes seconds to start; it opens the session', async () => {
    const prompt = 'Plan the beds.\n\nTwo rows of beans.'
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha, prompt })
    await expect.poll(() => messagesOf('claude-test'), { timeout: 20_000 }).toEqual([prompt])
    await expect.poll(async () => (await host.agentTabs.list()).find((t) => t.tabId === tabId)?.sessionId, { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('a launch prompt in the background: the same', async () => {
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: beta, prompt: 'Water bed 3.', background: true })
    await expect.poll(async () => (await messagesOf('claude-test')).at(-1), { timeout: 20_000 }).toBe('Water bed 3.')
    expect(await termOf(beta, tabId)).not.toBe('')
  })

  test('codex: a launch prompt, whole and sent', async () => {
    const prompt = 'Sort the seed list.\nBy month.'
    await host.agentTabs.launch({ agentId: 'codex', projectId: alpha, prompt })
    await expect.poll(() => messagesOf('codex'), { timeout: 20_000 }).toEqual([prompt])
  })

  for (const agent of ['claude-test', 'codex']) {
    test(`New agent chat, ${agent}: the file is read, the quote waits in the input box`, async () => {
      const sent = (await messagesOf(agent)).length
      const quote = `Quote from file Projects/alpha/notes.md\n> Beds 3 and 7 for ${agent}.\n\n`
      const termId = await newChat(agent, 'Read Projects/alpha/notes.md', quote)
      await expect.poll(async () => (await messagesOf(agent)).slice(sent), { timeout: 20_000 }).toEqual(['Read Projects/alpha/notes.md'])
      // The quote is drawn in the input box, unsent.
      await expect.poll(() => readBuffer(page, termId), { timeout: 10_000 }).toContain(`Beds 3 and 7 for ${agent}.`)
      await saveShot(SHOTS, page, `01-chat-${agent}`)
      // eslint-disable-next-line playwright/no-wait-for-timeout -- nothing submitting it over a while is the assertion
      await page.waitForTimeout(1500)
      expect((await messagesOf(agent)).slice(sent)).toEqual(['Read Projects/alpha/notes.md'])
    })
  }

  test('an agent that ends at once gets nothing, and the toast says so at once', async () => {
    const termId = await newChat('claude-gone', 'Read Projects/alpha/notes.md', 'a quote')
    await expect(page.getByText('The agent did not start, so nothing was handed over to it.')).toBeVisible({ timeout: 10_000 })
    expect(await readBuffer(page, termId)).not.toMatch(/Read Projects|a quote/)
  })

  test('an agent that never shows its input box gets nothing; the toast comes after the bound', async () => {
    await page.evaluate((ms) => void (window.__pomadeAgentStartMaxMs = ms), START_MAX_MS)
    const refusal = page.getByText('The agent did not start, so nothing was handed over to it.')
    await expect(refusal).toHaveCount(0, { timeout: 10_000 })
    const before = (await tuiLog(log)).length
    const started = Date.now()
    const termId = await newChat('claude-stuck', 'Read Projects/alpha/notes.md', 'a quote')
    await expect(refusal).toBeVisible({ timeout: 20_000 })
    expect(Date.now() - started).toBeGreaterThanOrEqual(START_MAX_MS)
    await saveShot(SHOTS, page, '02-not-started')
    expect(await readBuffer(page, termId)).not.toMatch(/Read Projects|a quote/)
    expect((await tuiLog(log)).slice(before).filter((e) => e.message !== undefined)).toEqual([])
  })

  test('a launch prompt in the background that the agent never takes: the launching app hears it, a toast shows the tab', async () => {
    await page.evaluate((ms) => void (window.__pomadeAgentStartMaxMs = ms), START_MAX_MS)
    const heard: AgentTabPromptDroppedPayload[] = []
    await host.events.subscribe('agentTab.promptDropped', (p) => heard.push(p))
    const before = (await tuiLog(log)).length
    const started = Date.now()
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-stuck', projectId: beta, prompt: 'Water bed 9.', background: true })
    const toast = page.getByTestId('prompt-dropped-toast')
    await expect(toast).toBeVisible({ timeout: 20_000 })
    expect(Date.now() - started).toBeGreaterThanOrEqual(START_MAX_MS)
    await expect(toast).toContainText('The agent in the background tab “claude-stuck” did not start, so nothing was handed over to it.')
    await saveShot(SHOTS, page, '03-background-not-started')
    await page.getByTestId('prompt-dropped-show').click()
    await expect.poll(() => activeTabOf(page, beta)).toBe(tabId)
    await expect.poll(() => activeProjectOf(page)).toBe(beta)
    await expect.poll(() => heard, { timeout: 5_000 }).toEqual([{ tabId, projectId: beta, agentId: 'claude-stuck' }])
    // The tab stays, and nothing was typed into it.
    expect((await host.agentTabs.list()).map((t) => t.tabId)).toContain(tabId)
    expect(await readBuffer(page, await termOf(beta, tabId))).not.toContain('Water bed 9.')
    expect((await tuiLog(log)).slice(before).filter((e) => e.message !== undefined)).toEqual([])
  })
})
