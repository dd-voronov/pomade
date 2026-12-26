// modules: editor, agents
// T-388 e2e — the session picker: comments go to a new session of a chosen agent and to a session that had
// no tab, both in the background; its other sessions and the search, without Runner's; a start that asks
// first, and one that fails; the choice, which ends with the document's tab; no agents app, and one that
// does not answer; a session an app runs, which is neither offered nor resumed (T-423). The agent is the stand-in for claude's interface (fixtures/claude-tui.mjs), its log the
// oracle; the agents app is the stand-in of fixtures/apps/agents.
//
// State chains within the describe (one app): append, never insert.

import { promises as fs, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { comment, ownAgentStores } from './fixtures/comments'
import { openHelloFromMenu } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf, writePty, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const TUI = resolve(__dirname, 'fixtures/claude-tui.mjs')
const AGENTS_APP = resolve(__dirname, 'fixtures/apps/agents')
const PLAN = 'Projects/alpha/plan.md'
const NOTES = 'Projects/alpha/watering.md'
const TEXT = `# Greenhouse plan

We replace the watering in beds 1 to 8 before the season starts.

If the controller loses power, the valves stay in their last position.

The parts cost about 1,400 euros. Sensors are the largest item.
`
const OLD_SESSION = '11111111-1111-4111-8111-111111111111'
const FROST = '22222222-2222-4222-8222-222222222222'
const DRIP = '33333333-3333-4333-8333-333333333333'
const MATE = '44444444-4444-4444-8444-444444444444'

test.describe('T-388 the session picker', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let zdotdir: string
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let agentsApp: Frame
  let alpha: string
  let alphaDir: string
  let docTab: string

  const pane = (): Locator => page.locator('[data-testid="editor-pane"]:visible')
  const editor = (): Locator => pane().getByTestId('live-editor')
  const panel = (): Locator => pane().getByTestId('comments-panel')
  const strip = (): Locator => pane().getByTestId('comments-strip')
  const sendButton = (): Locator => panel().getByTestId('comments-send')
  const session = (): Locator => panel().getByTestId('comments-session')
  const menu = (): Locator => page.getByTestId('comments-session-menu')
  const others = (): Locator => menu().getByTestId('comments-other-sessions').locator('[data-testid^="comments-other-"]')
  const unsent = (): Locator => panel().getByTestId('comments-unsent').locator('[data-testid^="comment-card-"]')

  interface Logged {
    started?: number
    message?: string
    answered?: string
    agent?: string
    resumed?: string
  }
  const logged = async (): Promise<Logged[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as Logged)
  /** Every message with comments: the agent, the session it resumed, and the words of the comments. */
  const arrived = async (): Promise<string[]> =>
    (await logged())
      .filter((l) => l.message?.startsWith('Comments on '))
      .map((l) => `${l.agent} ${l.resumed ?? 'new'}: ${[...l.message!.matchAll(/^Comment: (.*)$/gm)].map((m) => m[1]).join(' + ')}`)
  const starts = async (): Promise<number> => (await logged()).filter((l) => l.started !== undefined).length
  const agentTabs = async (): Promise<TabSnap[]> => (await tabsOf(page, alpha)).filter((t) => t.kind === 'agent')
  const openPlan = async (path = PLAN): Promise<void> => {
    await page.getByTestId(`project-${alpha}`).click()
    docTab = await page.evaluate(
      ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'live' }),
      { p: alpha, f: path }
    )
    await expect(editor()).toBeVisible()
    await expect(pane()).toHaveAttribute('data-doc-path', path)
    // Every tab that comes to the front from now on.
    await page.evaluate((p) => {
      const fronts = ((window as unknown as { __fronts: string[] }).__fronts = [] as string[])
      window.__pomadeStores.useTabsStore.subscribe((s) => {
        const id = s.activeTabByProject[p]
        if (id && fronts.at(-1) !== id) fronts.push(id)
      })
    }, alpha)
  }
  /** Only the document was in front since it was opened, or since the last call. */
  const expectDocInFront = async (): Promise<void> => {
    expect(await activeIdOf(page, alpha)).toBe(docTab)
    const fronts = await page.evaluate(() => (window as unknown as { __fronts: string[] }).__fronts.splice(0))
    expect(fronts.filter((id) => id !== docTab)).toEqual([])
  }
  /** Who started the session the document's comments went to last, as the review keeps it. */
  const startedHere = (path = PLAN): Promise<boolean | undefined> =>
    page.evaluate(async (p) => (await window.pomade.comments.get({ kind: 'file', path: p }))?.session?.startedHere, path)
  const write = async (path: string, text: string): Promise<void> => {
    await fs.mkdir(join(path, '..'), { recursive: true })
    await fs.writeFile(path, text)
  }
  /** A session in the agent's store, as old as it says: one born right before a first prompt would pass for
   *  the session of that prompt. */
  const transcript = async (agent: string, id: string, first: string, at: string): Promise<void> => {
    const file = join(fixture.workspaceRoot, 'Agents', agent, 'projects', alphaDir.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`)
    await write(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: first }, timestamp: at })}\n`)
    await fs.utimes(file, new Date(at), new Date(at))
  }
  /** A session as the agents app answers it. */
  const listed = (id: string, name: string, over: { status?: string; at?: string; agent?: string; job?: string; projects?: string[] } = {}): object => ({
    id,
    summary: { agent: over.agent ?? 'claude-test', cwd: alphaDir, startedAt: '2026-11-01T08:00:00Z', lastActiveAt: over.at ?? '2026-11-01T09:00:00Z', firstMessage: null },
    record: { name, status: over.status ?? 'active', ...(over.job ? { startedByRunner: { job: over.job } } : {}) },
    attribution: { projects: over.projects ?? [alpha], by: 'folder', sharedFolder: false },
    hidden: null
  })

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    alphaDir = realpathSync(join(fixture.workspaceRoot, 'Projects/alpha'))
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), TEXT)
    zdotdir = await tempDir('pomade-t388-zdotdir-')
    log = join(fixture.userDataDir, 'claude-tui.log')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t388> "\n`)
    const commands: Record<string, string> = { 'claude-lost': '/nowhere/claude-lost' }
    for (const agent of ['claude-garden', 'claude-test']) {
      commands[agent] = join(fixture.workspaceRoot, `${agent}.sh`)
      const store = join(fixture.workspaceRoot, 'Agents', agent)
      // `no-start` beside the document: the agent ends at once.
      const script = `#!/bin/zsh\n[[ -f no-start ]] && { echo "Not logged in"; exit 1 }\nCLAUDE_TUI_AGENT=${agent} CLAUDE_TUI_STORE="${store}" "${process.execPath}" "${TUI}" "$@"\n`
      await fs.writeFile(commands[agent], script, { mode: 0o755 })
    }
    for (const agent of ['claude-garden', 'claude-lost']) await write(join(fixture.workspaceRoot, 'Agents', agent, 'CLAUDE.md'), `# ${agent}\n`)
    // The built-in agents are the machine's own: never offered here.
    await write(join(fixture.workspaceRoot, '.pomade/agents.json'), JSON.stringify({ commands, hidden: ['claude', 'codex'] }))
    await transcript('claude-test', OLD_SESSION, 'Bed layout drawing', '2026-10-01T08:00:00Z')
    await transcript('claude-garden', FROST, 'Frost dates for April', '2026-10-20T08:00:00Z')
    await transcript('claude-test', DRIP, 'Drip line repair', '2026-10-10T08:00:00Z')
    env = { ...ownAgentStores(fixture), POMADE_TEST_SESSION_CLOSE_DELAY_MS: '2000', ZDOTDIR: zdotdir, CLAUDE_TUI_LOG: log, POMADE_DEV_APPS: AGENTS_APP }
    ;({ app, page } = await launchAppPage(fixture, env))
    await openPlan()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  test('without the agents app: “New session” of the agent used last, and the sessions of Pomade’s own history', async () => {
    await comment(page, editor(), 'the valves stay in their last position', 'Unsafe.')
    await expect(session()).toContainText('New session · claude-garden')
    await session().click()
    await expect(menu().getByTestId('comments-new-agent')).toHaveValue('claude-garden')
    await expect(menu().getByTestId('comments-others-title')).toHaveText('Other sessions')
    await expect(others()).toHaveText([/Frost dates for April/, /Drip line repair/, /Bed layout drawing/])
    const box = (await menu().boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual((await session().boundingBox())!.y)
    await saveShot(SHOTS, page, '01-history')
    await expect(page.getByTestId('toast')).toHaveCount(0)
  })

  test('comments go to a new session of the chosen agent as its first message; the document stays in front', async () => {
    await menu().getByTestId('comments-new-agent').selectOption('claude-test')
    await expect(menu()).toHaveCount(0)
    await expect(session()).toContainText('New session · claude-test')
    await sendButton().click()
    await expect(strip()).toContainText('claude-test is starting. Your comments go as soon as it is ready.')
    await saveShot(SHOTS, page, '02-starting')
    await expect(unsent()).toHaveCount(1)
    await expect.poll(arrived).toEqual(['claude-test new: Unsafe.'])
    expect((await logged()).filter((l) => l.message !== undefined)).toHaveLength(1)
    await expect(strip()).toContainText('Your comments are sent to')
    await expect.poll(() => startedHere()).toBe(true)
    await expect(unsent()).toHaveCount(0)
    await expectDocInFront()
  })

  test('the next round goes to the same session; a document opened again starts on “New session”', async () => {
    const [tab] = await agentTabs()
    await expect(session()).toContainText('claude-test')
    await expect(session()).not.toContainText('New session')
    await comment(page, editor(), 'about 1,400 euros', 'Says who?')
    await sendButton().click()
    await expect.poll(arrived).toEqual(['claude-test new: Unsafe.', 'claude-test new: Says who?'])
    expect(await starts()).toBe(1)
    await session().click()
    await expect(menu().getByTestId(`comments-session-${tab.id}`)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(menu()).toHaveCount(0)
    await expectDocInFront()

    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), { p: alpha, t: docTab })
    await page.getByTestId('bulk-actions').click()
    await page.getByTestId('bulk-reopen-closed-tab').click()
    await expect(editor()).toBeVisible()
    expect(await activeIdOf(page, alpha)).toBe(docTab)
    await pane().getByTestId('doc-comments-toggle').click()
    await expect(session()).toContainText('New session')
  })

  test('the agents app: Active sessions without a tab, 10 at most; the search finds all; Runner’s are nowhere', async () => {
    await openHelloFromMenu(page, 'pomade-agents')
    const frame = page.getByTestId('app-frame-pomade-agents').first()
    await expect
      .poll(async () => {
        agentsApp = (await (await frame.elementHandle())?.contentFrame()) ?? agentsApp
        return agentsApp?.evaluate(() => window.__agents?.status).catch(() => 'loading')
      })
      .toBe('connected')
    await expect.poll(async () => (await agentTabs())[0].resumeSessionId).toBeTruthy()
    const [tab] = await agentTabs()
    expect([OLD_SESSION, FROST, DRIP]).not.toContain(tab.resumeSessionId)
    const list = [
      listed(FROST, 'Frost dates', { agent: 'claude-garden', at: '2026-11-20T09:00:00Z' }),
      listed(DRIP, 'Drip line notes', { status: 'on-hold', at: '2026-11-19T09:00:00Z' }),
      listed(OLD_SESSION, 'Bed layout', { status: 'done', at: '2026-11-18T09:00:00Z' }),
      listed('nightly-1', 'Nightly drip report', { job: 'Nightly', at: '2026-11-21T09:00:00Z' }),
      listed('elsewhere', 'Drip of beta', { projects: [fixture.projects.beta] }),
      listed(tab.resumeSessionId!, 'In a tab', { at: '2026-11-22T09:00:00Z' }),
      ...Array.from({ length: 11 }, (_, i) => listed(`more-${i}`, `Season ${i}`))
    ]
    await agentsApp.evaluate((l) => Object.assign(window.__agents, { list: l }), list)
    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().setActive(p, t), { p: alpha, t: docTab })
    await page.evaluate(() => (window as unknown as { __fronts: string[] }).__fronts.splice(0))

    await session().click()
    await expect(menu().getByTestId('comments-others-title')).toHaveText('Other active sessions')
    await expect(others()).toHaveCount(10)
    await expect(others().first()).toContainText('Frost dates')
    await expect(menu()).not.toContainText('Nightly')
    await expect(menu()).not.toContainText('In a tab')
    // As recent as the first, and not Active.
    await expect(others().filter({ hasText: /Drip|Bed layout/ })).toHaveCount(0)
    await saveShot(SHOTS, page, '03-picker')
    await menu().getByTestId('comments-session-search').fill('drip')
    await expect(others()).toHaveCount(1)
    await expect(others()).toContainText(/Drip line notes.*On hold/)
    await menu().getByTestId('comments-session-search').fill('bed')
    await expect(others()).toContainText(/Bed layout.*Done/)
    await expect(menu().getByTestId('comments-others-title')).toHaveText('All sessions')
    await saveShot(SHOTS, page, '04-search')
    await menu().getByTestId('comments-session-search').fill('nightly')
    await expect(menu().getByTestId('comments-others-empty')).toHaveText('No session found')
  })

  test('a session without a tab is resumed in the background and gets the comments once', async () => {
    await menu().getByTestId('comments-session-search').fill('')
    await menu().getByTestId(`comments-other-${FROST}`).click()
    await expect(session()).toContainText('Frost dates')
    await comment(page, editor(), 'before the season starts', 'Which month?')
    const before = (await agentTabs()).length
    await sendButton().click()
    await expect.poll(async () => (await arrived()).at(-1)).toBe(`claude-garden ${FROST}: Which month?`)
    await expect(strip()).toContainText('Your comments are sent to')
    expect(await arrived()).toHaveLength(3)
    expect(await agentTabs()).toHaveLength(before + 1)
    await expect.poll(() => startedHere()).toBe(false)
    await expectDocInFront()
  })

  test('a session that asks first gets nothing typed, then the comments once', async () => {
    await fs.writeFile(join(alphaDir, '.untrusted'), '')
    await session().click()
    await menu().getByTestId('comments-session-search').fill('drip')
    await menu().getByTestId(`comments-other-${DRIP}`).click()
    await comment(page, editor(), 'Sensors are the largest item', 'How much?')
    await sendButton().click()
    await expect(strip()).toContainText('needs you. Your comments go after you answer it.')
    await expect(sendButton()).toHaveCount(0)
    await saveShot(SHOTS, page, '05-needs-you')
    expect((await logged()).filter((l) => l.answered !== undefined)).toEqual([])
    expect(await arrived()).toHaveLength(3)
    const asking = (await agentTabs()).find((t) => t.resumeSessionId === DRIP)!
    await fs.rm(join(alphaDir, '.untrusted'))
    await writePty(page, asking.termId!, '\r')
    await expect.poll(async () => (await arrived()).slice(3)).toEqual([`claude-test ${DRIP}: How much?`])
    await expect(strip()).toContainText('Your comments are sent to')
    await expectDocInFront()
  })

  test('a start that fails keeps the comments and says why', async () => {
    await comment(page, editor(), 'We replace the watering', 'Say why.')
    await session().click()
    await menu().getByTestId('comments-new-agent').selectOption('claude-lost')
    await sendButton().click()
    await expect(strip()).toContainText(/^claude-lost did not start: The command of "claude-lost" .* is not found\. Your comments were not sent\./)
    await saveShot(SHOTS, page, '06-not-found')
    await expect(unsent()).toHaveCount(1)

    await fs.writeFile(join(alphaDir, 'no-start'), '')
    await session().click()
    await menu().getByTestId('comments-new-agent').selectOption('claude-test')
    await sendButton().click()
    await expect(strip()).toContainText('claude-test did not start. Your comments were not sent.')
    await expect(unsent()).toHaveCount(1)
    await expect(session()).toContainText('New session')
    expect(await arrived()).toHaveLength(4)
    await expectDocInFront()

    await fs.rm(join(alphaDir, 'no-start'))
    await session().click()
    await menu().getByTestId('comments-new-agent').selectOption('claude-test')
    await sendButton().click()
    await expect.poll(async () => (await arrived()).slice(4)).toEqual(['claude-test new: Say why.'])
    await expect(unsent()).toHaveCount(0)
    await expectDocInFront()
  })

  test('an agents app that does not answer: the history, without an error', async () => {
    await agentsApp.evaluate(() => Object.assign(window.__agents, { silent: true }))
    await session().click()
    await expect(menu().getByTestId('comments-others-title')).toHaveText('Other sessions')
    // The sessions that were resumed above are in tabs.
    await expect(others().filter({ hasText: 'Bed layout drawing' })).toHaveCount(1)
    await expect(page.getByTestId('toast')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test('“Don’t send” calls off comments that wait for a session to start: nothing is ever typed', async () => {
    await comment(page, editor(), 'If the controller loses power', 'How often?')
    await fs.writeFile(join(alphaDir, '.untrusted'), '')
    await session().click()
    await menu().getByTestId('comments-new-agent').selectOption('claude-garden')
    await sendButton().click()
    await expect(strip()).toContainText('needs you. Your comments go after you answer it.')
    await strip().getByTestId('comments-dont-send').click()
    await expect(strip()).toHaveCount(0)
    await fs.rm(join(alphaDir, '.untrusted'))
    const before = (await logged()).length
    const asking = (await agentTabs()).find((t) => t.agentId === 'claude-garden' && !t.resumeSessionId)!
    await writePty(page, asking.termId!, '\r')
    await expect.poll(async () => (await logged()).slice(before)).toEqual([{ answered: 'yes' }])
    // The next message is the first one after the answer.
    await expect(session()).toContainText('claude-garden')
    await sendButton().click()
    await expect.poll(async () => (await arrived()).slice(5)).toEqual(['claude-garden new: How often?'])
    await expectDocInFront()
  })

  test('the choice lasts over a restart of Pomade', async () => {
    // The session has an id once its first message is bound.
    await expect.poll(async () => (await tabsOf(page, alpha)).find((t) => t.id === docTab)?.commentsTo?.sessionId).toBeTruthy()
    ;({ app, page } = await relaunchApp(app, fixture, env))
    await openPlan()
    await pane().getByTestId('doc-comments-toggle').click()
    await expect(session()).toBeVisible()
    await expect(session()).not.toContainText('New session')
  })

  test('a session started from the comments: “Finish and close session” is the main button and closes its tab', async () => {
    await write(join(fixture.workspaceRoot, NOTES), TEXT)
    await openPlan(NOTES)
    const before = (await agentTabs()).map((t) => t.id)
    await comment(page, editor(), 'about 1,400 euros', 'Where from?')
    await session().click()
    await menu().getByTestId('comments-new-agent').selectOption('claude-test')
    await sendButton().click()
    await expect.poll(async () => (await arrived()).at(-1)).toBe('claude-test new: Where from?')
    await expect.poll(() => startedHere(NOTES)).toBe(true)
    const tab = (await agentTabs()).find((t) => !before.includes(t.id))!
    const state = (): Promise<string | undefined> =>
      page.evaluate((term) => window.__pomadeStores.useAgentLiveStore.getState().states[term], tab.termId!)
    /** The turn that answers what was sent last: it works, then it ends. */
    const turn = async (): Promise<void> => {
      await writePty(page, tab.termId!, '/work\r')
      await expect.poll(state).toBe('working')
      await writePty(page, tab.termId!, '/done\r')
    }
    await turn()
    await expect(strip()).toContainText('replied.')

    await panel().getByTestId('comment-resolve-1').click()
    const close = panel().getByTestId('comments-finish-close')
    await expect(close).toBeEnabled()
    await expect(close).toHaveClass(/primary/)
    await expect(panel().getByTestId('comments-finish')).not.toHaveClass(/primary/)
    await saveShot(SHOTS, page, '07-finish')
    await close.click()
    await expect(strip()).toContainText('closes after its last answer.')
    await turn()
    await expect(strip()).toContainText('closes in')
    await expect.poll(async () => (await agentTabs()).map((t) => t.id)).toEqual(before)
    await expectDocInFront()
  })

  test('T-423 a session an app runs is not offered, and one picked before is not resumed; in a tab it takes comments', async () => {
    await transcript('claude-test', MATE, 'Fix the valve labels', '2026-10-05T08:00:00Z')
    await openHelloFromMenu(page, 'pomade-agents')
    // The tab opened now, not the one the restart brought back: the app's API is served by the last one to connect.
    const frame = page.locator('[data-testid="app-frame-pomade-agents"]:visible')
    await expect
      .poll(async () => {
        agentsApp = (await (await frame.elementHandle())?.contentFrame()) ?? agentsApp
        return agentsApp?.evaluate(() => window.__agents?.status).catch(() => 'loading')
      })
      .toBe('connected')
    const mate = listed(MATE, 'Valve labels', { at: '2026-11-25T09:00:00Z' })
    const answer = (reported: object | null): Promise<unknown> =>
      agentsApp.evaluate((l) => Object.assign(window.__agents, { list: l }), [{ ...mate, reported }])
    const report = { app: 'harbor-app', page: { tab: { route: 'cards/QUIZ-3' } } }
    await answer(null)
    await expect.poll(() => page.evaluate(async (id) => (await window.pomade.agents.projectSessions(id))?.map((s) => s.title), alpha)).toEqual(['Valve labels'])
    await openPlan(NOTES)
    await comment(page, editor(), 'before the season starts', 'Which week?')
    await session().click()
    await menu().getByTestId(`comments-other-${MATE}`).click()
    await expect(session()).toContainText('Valve labels')

    // Its app reports it now.
    await answer(report)
    const [before, tabsBefore] = [await starts(), await agentTabs()]
    await sendButton().click()
    await expect(strip()).toContainText('Valve labels did not start: it belongs to harbor-app and is in no agent tab. Your comments were not sent.')
    await saveShot(SHOTS, page, '08-app-session')
    await expect(unsent()).toHaveCount(1)
    await session().click()
    await expect(menu().getByTestId('comments-others-empty')).toHaveText('None')
    await menu().getByTestId('comments-session-search').fill('valve')
    await expect(menu().getByTestId('comments-others-empty')).toHaveText('No session found')
    await page.keyboard.press('Escape')
    expect(await starts()).toBe(before)
    expect(await agentTabs()).toHaveLength(tabsBefore.length)

    // A Runner run runs it now.
    await answer(null)
    await agentsApp.evaluate((s) => Object.assign(window.__agents, { live: s }), [{ sessionId: MATE, agent: 'claude-test', cwd: alphaDir, source: 'run', job: 'Nightly labels' }])
    await sendButton().click()
    await expect(strip()).toContainText('Valve labels did not start: it runs now in the Runner job “Nightly labels” and is in no agent tab. Try again when it ends. Your comments were not sent.')
    expect(await starts()).toBe(before)
    await agentsApp.evaluate(() => Object.assign(window.__agents, { live: [] }))

    // Its app does not run it any more: it resumes. Reported again, its tab shows it and takes the next comments.
    await answer(null)
    await sendButton().click()
    await expect.poll(async () => (await arrived()).at(-1)).toBe(`claude-test ${MATE}: Which week?`)
    await answer(report)
    await session().click()
    await menu().getByTestId('comments-session-search').fill('valve')
    await expect(others()).toHaveCount(1)
    await menu().getByTestId(`comments-other-${MATE}`).click()
    await comment(page, editor(), 'Sensors are the largest item', 'Since when?')
    await sendButton().click()
    await expect.poll(async () => (await arrived()).at(-1)).toBe(`claude-test ${MATE}: Since when?`)
    expect(await starts()).toBe(before + 1)
    await expectDocInFront()
  })
})
