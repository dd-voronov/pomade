// modules: editor, agents
// T-387 e2e — the comments on a document reach the agent in an open tab: as one message, also while it
// works, and once after a permission prompt; the strip follows the session; the reasons a send is refused.
// The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs); its log is the
// oracle: each message it got, whole, and each answer its permission dialog got.
//
// State chains within the describe (one app, one agent tab): append, never insert.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { comment, markText, ownAgentStores } from './fixtures/comments'
import { seedFakeAgent } from './fixtures/fake-agent'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const TUI = resolve(__dirname, 'fixtures/claude-tui.mjs')
const PLAN = 'Projects/alpha/docs/plan.md'
const TEXT = `# Greenhouse plan

We replace the watering in beds 1 to 8 before the season starts.

## Watering

If the controller loses power, the valves stay in their last position until somebody closes them by hand.

## Costs

The parts cost about 1,400 euros. Sensors are the largest item.
`

test.describe('T-387 comments go to an agent session', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let zdotdir: string
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let docTab: string
  let agent: { tabId: string; termId: string }

  const pane = (): Locator => page.locator('[data-testid="editor-pane"]:visible')
  const editor = (): Locator => pane().getByTestId('live-editor')
  const panel = (): Locator => pane().getByTestId('comments-panel')
  const strip = (): Locator => pane().getByTestId('comments-strip')
  const sendButton = (): Locator => panel().getByTestId('comments-send')

  const logged = async (field: 'message' | 'answered'): Promise<string[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l !== '')
      .flatMap((l) => (JSON.parse(l) as Record<string, string>)[field] ?? [])
  const comments = async (): Promise<string[]> => (await logged('message')).filter((m) => m.startsWith('Comments on '))
  const typed = (data: string): Promise<void> => writePty(page, agent.termId, data)
  const state = (): Promise<string | undefined> =>
    page.evaluate((term) => window.__pomadeStores.useAgentLiveStore.getState().states[term], agent.termId)
  const show = (tabId: string): Promise<void> =>
    page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().setActive(p, t), { p: alpha, t: tabId })
  const inFront = (): Promise<string | undefined> => activeIdOf(page, alpha)

  const openPlan = async (): Promise<void> => {
    await page.getByTestId(`project-${alpha}`).click()
    docTab = await page.evaluate(
      ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'live' }),
      { p: alpha, f: PLAN }
    )
    await expect(editor()).toBeVisible()
  }
  const startStandIn = async (): Promise<void> => {
    const starts = (await fs.readFile(log, 'utf8').catch(() => '')).split('"started"').length
    agent = await page.evaluate(async (pid) => {
      const stores = window.__pomadeStores
      const project = stores.useWorkspaceStore.getState().projectById(pid)
      const info = (await window.pomade.agents.roster()).find((a) => a.id === 'claude-test')
      const before = new Set(stores.useTabsStore.getState().tabsByProject[pid].map((t) => t.id))
      await stores.useTerminalsStore.getState().startAgent(project, info)
      const tab = stores.useTabsStore.getState().tabsByProject[pid].find((t) => !before.has(t.id))!
      return { tabId: tab.id, termId: tab.termId! }
    }, alpha)
    await expect.poll(async () => (await fs.readFile(log, 'utf8').catch(() => '')).split('"started"').length, { timeout: 20_000 }).toBe(starts + 1)
    await show(docTab)
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), TEXT)
    zdotdir = await tempDir('pomade-t387-zdotdir-')
    log = join(fixture.userDataDir, 'claude-tui.log')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t387> "\n`)
    await seedFakeAgent(fixture, { script: `#!/bin/zsh\n"${process.execPath}" "${TUI}" "$@"\n` })
    env = { ...ownAgentStores(fixture), ZDOTDIR: zdotdir, CLAUDE_TUI_LOG: log, CLAUDE_TUI_STORE: join(fixture.workspaceRoot, 'Agents/claude-test') }
    ;({ app, page } = await launchAppPage(fixture, env))
    await openPlan()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  test('comments and a note written before a restart go to an idle session as one message; the document stays in front', async () => {
    await comment(page, editor(), 'the valves stay in their last position', 'Unsafe: they must close without power.')
    await comment(page, editor(), 'about 1,400 euros', 'Where does this number come from?\nAdd the parts list.')
    await panel().getByTestId('comments-note').fill('Keep it to one page.')
    ;({ app, page } = await relaunchApp(app, fixture, env))
    await openPlan()
    await expect.poll(() => markText(editor(), 1)).toBe('the valves stay in their last position')
    await pane().getByTestId('doc-comments-toggle').click()
    await startStandIn()

    await panel().getByTestId('comments-session').click()
    await expect(page.getByTestId(`comments-session-${agent.tabId}`)).toHaveAttribute('data-state', 'idle')
    // The menu leaves its button in view.
    const menuBox = (await page.getByTestId('comments-session-menu').boundingBox())!
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual((await panel().getByTestId('comments-session').boundingBox())!.y)
    await saveShot(SHOTS, page, '01-picker')
    await page.getByTestId(`comments-session-${agent.tabId}`).click()
    await expect(sendButton()).toHaveText('Send 2 comments')
    await saveShot(SHOTS, page, '02-ready')
    await sendButton().click()

    await expect(strip()).toContainText('Your comments are sent to')
    await expect.poll(comments).toEqual([
      [
        `Comments on ${join(fixture.workspaceRoot, PLAN)}`,
        '',
        '1. Section: Watering',
        '> the valves stay in their last position',
        'Comment: Unsafe: they must close without power.',
        '',
        '2. Section: Costs',
        '> about 1,400 euros',
        'Comment: Where does this number come from?',
        'Add the parts list.',
        '',
        'Overall note: Keep it to one page.'
      ].join('\n')
    ])
    expect(await inFront()).toBe(docTab)
    await expect(panel().getByTestId('comments-sent').locator('[data-testid^="comment-card-"]')).toHaveCount(2)
    await expect(panel().getByTestId('comments-note')).toHaveValue('')
    await expect(sendButton()).toBeDisabled()
  })

  test('the strip follows the turn: working, a question, replied; the session once seen, it goes', async () => {
    await typed('/work\r')
    await expect(strip()).toContainText('is working on your comments.')
    await saveShot(SHOTS, page, '03-working')
    process.kill(await tuiPid(), 'SIGUSR1')
    await expect(strip()).toContainText('has your comments and needs you before it goes on.')
    await typed('\r')
    await expect(strip()).toContainText('replied. Read its answer first, it may have questions.')
    await saveShot(SHOTS, page, '04-replied')
    await strip().getByTestId('comments-open-session').click()
    expect(await inFront()).toBe(agent.tabId)
    await show(docTab)
    await expect(strip()).toHaveCount(0)
  })

  test('a working session gets them as its next message; the end of the turn in progress is not called a reply', async () => {
    await typed('/work\r')
    await expect.poll(state).toBe('working')
    await comment(page, editor(), 'Sensors are the largest item', 'Say how much.')
    // An edit that is not saved: the message says so.
    await editor().getByText('We replace the watering').click()
    await page.keyboard.press('Home')
    await page.keyboard.type('Now: ')
    await sendButton().click()
    await expect(strip()).toContainText('was working when you sent your comments. They are its next message.')
    expect(await comments()).toHaveLength(1)
    await typed('/done\r')
    await expect.poll(comments).toHaveLength(2)
    expect((await comments())[1]).toBe(
      [
        `Comments on ${join(fixture.workspaceRoot, PLAN)}, round 2 (with unsaved edits, not in the file on disk yet)`,
        '',
        '3. Section: Costs',
        '> Sensors are the largest item',
        'Comment: Say how much.'
      ].join('\n')
    )
    await expect(strip()).toContainText('finished its turn. Read its answer first, it may have questions.')
    expect(await inFront()).toBe(docTab)
  })

  test('at a permission prompt nothing is typed; after the answer the comments arrive once', async () => {
    await typed('/ask\r')
    await expect.poll(state).toBe('needs-you')
    const answers = (await logged('answered')).length
    await comment(page, editor(), 'before the season starts', 'Which month?')
    await sendButton().click()
    await expect(strip()).toContainText('needs you. Your comments go after you answer it.')
    await expect(sendButton()).toHaveCount(0)
    await saveShot(SHOTS, page, '05-needs-you')
    expect(await logged('answered')).toHaveLength(answers)
    expect(await comments()).toHaveLength(2)

    await typed('\r')
    await expect.poll(comments).toHaveLength(3)
    await expect(strip()).toContainText('Your comments are sent to')
    expect((await comments())[2]).toContain('Comment: Which month?')
    // The next prompt it answers finds nothing left to send.
    await typed('/ask\r')
    await expect.poll(state).toBe('needs-you')
    await typed('\x1b')
    await expect.poll(state).toBe('idle')
    expect(await comments()).toHaveLength(3)
  })

  test('“Don’t send” keeps the comments, and the answer sends nothing', async () => {
    await typed('/ask\r')
    await expect.poll(state).toBe('needs-you')
    await panel().getByTestId('comments-note').fill('Shorter, please.')
    await expect(sendButton()).toHaveText('Send note')
    await sendButton().click()
    await strip().getByTestId('comments-dont-send').click()
    await expect(strip()).toHaveCount(0)
    await expect(panel().getByTestId('comments-note')).toHaveValue('Shorter, please.')
    await typed('\r')
    await expect.poll(state).toBe('idle')
    // The next message is the first one after the answer.
    await typed('hello\r')
    await expect.poll(async () => (await logged('message')).at(-1)).toBe('hello')
    expect(await comments()).toHaveLength(3)
  })

  test('a refusal says its reason and keeps the comments; the chosen session stays when its tab closes', async () => {
    await typed('one\x13two')
    await sendButton().click()
    await expect(strip()).toContainText('has a text of yours in its input box.')
    await saveShot(SHOTS, page, '06-refused')
    await expect(panel().getByTestId('comments-note')).toHaveValue('Shorter, please.')
    await strip().getByTestId('comments-dismiss').click()
    await expect(strip()).toHaveCount(0)
    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), { p: alpha, t: agent.tabId })
    await panel().getByTestId('comments-session').click()
    await expect(page.getByTestId(`comments-session-${agent.tabId}`)).toHaveCount(0)
    await expect(panel().getByTestId('comments-session')).not.toContainText('New session')
    expect(await comments()).toHaveLength(3)
  })

  const tuiPid = async (): Promise<number> =>
    (await fs.readFile(log, 'utf8'))
      .split('\n')
      .filter((l) => l.includes('"started"'))
      .map((l) => (JSON.parse(l) as { started: number }).started)
      .at(-1)!
})
