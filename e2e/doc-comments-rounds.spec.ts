// modules: editor, agents
// T-389 e2e — a review over several rounds and its end: Reply, Resolve, Open again, what a send takes, a
// restart between two rounds, "Finish review", and "Finish and close session" with everything that keeps
// the tab open. The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs); its
// log is the oracle. The spec speaks for a stand-in agents app, which also starts a session of its own.
//
// State chains within the describe (one app at a time, one agent tab): append, never insert.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { emptyReview, type Review } from '../src/shared/doc-comments'
import { launchAppPage } from './fixtures/app'
import { comment, markText, ownAgentStores } from './fixtures/comments'
import { seedFakeAgent } from './fixtures/fake-agent'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { activeIdOf, tabsOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const TUI = resolve(__dirname, 'fixtures/claude-tui.mjs')
const AGENTS_APP = 'pomade-agents'
const PLAN = 'Projects/alpha/docs/plan.md'
/** The minute, in this spec. */
const CLOSE_MS = 3000
const TEXT = `# Greenhouse plan

We replace the watering before the season starts.

## Watering

If the controller loses power, the valves stay in their last position until somebody closes them by hand.

## Costs

The parts cost about 1,400 euros. Sensors are the largest item.
`
const CHANGED = TEXT.replace('The parts cost about 1,400 euros.', 'Valves 480, sensors 620, controller 300.')

test.describe('T-389 rounds and the end of a review', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let zdotdir: string
  let appDir: string
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let alpha: string
  let docTab: string
  let agent: { tabId: string; termId: string }
  let agentPid: number
  const statuses: unknown[] = []

  const pane = (): Locator => page.locator('[data-testid="editor-pane"]:visible')
  const editor = (): Locator => pane().getByTestId('live-editor')
  const panel = (): Locator => pane().getByTestId('comments-panel')
  const strip = (): Locator => pane().getByTestId('comments-strip')
  const card = (n: number): Locator => panel().getByTestId(`comment-card-${n}`)
  const sendButton = (): Locator => panel().getByTestId('comments-send')
  const toasts = (text: string): Locator => page.getByText(text, { exact: true })

  const messages = async (): Promise<string[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l !== '')
      .flatMap((l) => (JSON.parse(l) as { message?: string }).message ?? [])
      .filter((m) => m.startsWith('Comments on ') || m.startsWith('Review of '))
  const started = async (): Promise<number[]> =>
    (await fs.readFile(log, 'utf8').catch(() => ''))
      .split('\n')
      .filter((l) => l.includes('"started"'))
      .map((l) => (JSON.parse(l) as { started: number }).started)
  const typed = (data: string): Promise<void> => writePty(page, agent.termId, data)
  const state = (): Promise<string | undefined> =>
    page.evaluate((term) => window.__pomadeStores.useAgentLiveStore.getState().states[term], agent.termId)
  const show = (tabId: string): Promise<void> =>
    page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().setActive(p, t), { p: alpha, t: tabId })
  const isOpen = async (tabId = agent.tabId): Promise<boolean> => (await tabsOf(page, alpha)).some((t) => t.id === tabId)
  // An atomic write's temp file (`<name>.json.<hex>.tmp`) may come and go: only the reviews count.
  const reviews = async (): Promise<string[]> =>
    (await fs.readdir(join(fixture.userDataDir, 'doc-reviews')).catch(() => [])).filter((f) => f.endsWith('.json'))
  const sessionOf = (tabId: string): Promise<string | null> =>
    page.evaluate(
      ({ p, t }) => {
        const tab = window.__pomadeStores.useTabsStore.getState().tabsByProject[p].find((x) => x.id === t) as { resumeSessionId?: string } | undefined
        return tab?.resumeSessionId ?? null
      },
      { p: alpha, t: tabId }
    )
  /** The turn that answers what was sent last: it works, then it ends. */
  const turn = async (): Promise<void> => {
    await typed('/work\r')
    await expect.poll(state).toBe('working')
    await typed('/done\r')
  }

  const start = async (): Promise<void> => {
    ;({ app, page } = await launchAppPage(fixture, env))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, AGENTS_APP)
    host = await clientAs(fixture.userDataDir, AGENTS_APP, 'backend')
    await host.api.serve({
      'sessions.setStatus': (params) => {
        statuses.push(params)
        return { sessions: [] }
      }
    })
    await page.getByTestId(`project-${alpha}`).click()
  }
  const openDoc = async (path: string): Promise<void> => {
    docTab = await page.evaluate(
      ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'live' }),
      { p: alpha, f: path }
    )
    await expect(editor()).toBeVisible()
    await expect(pane()).toHaveAttribute('data-doc-path', path)
  }
  const pick = async (): Promise<void> => {
    await panel().getByTestId('comments-session').click()
    await page.getByTestId(`comments-session-${agent.tabId}`).click()
  }
  const reply = async (n: number, text: string): Promise<void> => {
    await panel().getByTestId(`comment-reply-${n}`).click()
    await panel().getByTestId(`comment-reply-text-${n}`).fill(text)
    await panel().getByTestId(`comment-reply-text-${n}`).press('Enter')
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), TEXT)
    zdotdir = await tempDir('pomade-t389-zdotdir-')
    appDir = await tempDir('pomade-t389-agents-')
    await fs.mkdir(join(appDir, 'backend'))
    await fs.writeFile(join(appDir, 'index.html'), '<!doctype html><title>Agents</title>')
    await fs.writeFile(join(appDir, 'backend', 'main.mjs'), 'setInterval(() => {}, 60_000)\n')
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({
        id: AGENTS_APP,
        name: 'Agents (test)',
        version: '0.1.0',
        hostApi: 0,
        capabilities: ['project.read', 'agentTabs.read', 'tabs.open'],
        api: ['sessions.setStatus'],
        backend: { entry: 'backend/main.mjs', mode: 'with-pomade' }
      })
    )
    log = join(fixture.userDataDir, 'claude-tui.log')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t389> "\n`)
    await seedFakeAgent(fixture, { script: `#!/bin/zsh\n"${process.execPath}" "${TUI}" "$@"\n` })
    env = {
      ...ownAgentStores(fixture),
      POMADE_DEV_APPS: appDir,
      ZDOTDIR: zdotdir,
      CLAUDE_TUI_LOG: log,
      CLAUDE_TUI_STORE: join(fixture.workspaceRoot, 'Agents/claude-test'),
      POMADE_TEST_SESSION_CLOSE_DELAY_MS: String(CLOSE_MS)
    }
    await start()
    await openDoc(PLAN)
    agent = await page.evaluate(async (pid) => {
      const stores = window.__pomadeStores
      const project = stores.useWorkspaceStore.getState().projectById(pid)
      const info = (await window.pomade.agents.roster()).find((a) => a.id === 'claude-test')
      const before = new Set(stores.useTabsStore.getState().tabsByProject[pid].map((t) => t.id))
      await stores.useTerminalsStore.getState().startAgent(project, info)
      const tab = stores.useTabsStore.getState().tabsByProject[pid].find((t) => !before.has(t.id))!
      return { tabId: tab.id, termId: tab.termId! }
    }, alpha)
    await expect.poll(async () => (await started()).length, { timeout: 20_000 }).toBe(1)
    agentPid = (await started())[0]
    await show(docTab)
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
    await fs.rm(appDir, { recursive: true, force: true })
  })

  test('round 1: sent comments have Reply and Resolve; a text the agent changed is gone from the document, not from the comment', async () => {
    await comment(page, editor(), 'the valves stay in their last position', 'Unsafe: they must close without power.')
    await comment(page, editor(), 'The parts cost about 1,400 euros.', 'Where does this number come from?')
    await expect(panel().getByTestId('comment-resolve-1')).toHaveCount(0)
    await pick()
    await sendButton().click()
    await expect.poll(async () => (await messages()).length).toBe(1)
    await expect(panel().getByTestId('comment-resolve-1')).toBeVisible()
    await expect(panel().getByTestId('comment-reply-2')).toBeVisible()
    await turn()
    await expect(strip()).toContainText('replied. Read its answer first, it may have questions.')
    await expect(panel().getByTestId('comment-changed-2')).toHaveCount(0)

    await fs.writeFile(join(fixture.workspaceRoot, PLAN), CHANGED)
    await pane().getByTestId('editor-reload').click()
    await expect(editor()).toContainText('Valves 480')
    await expect(panel().getByTestId('comment-changed-2')).toHaveText('This text has changed since you sent it')
    await expect(card(2)).toContainText('The parts cost about 1,400 euros.')
    await expect.poll(() => markText(editor(), 2)).toBe('')
    await expect(panel().getByTestId('comment-changed-1')).toHaveCount(0)
    await expect.poll(() => markText(editor(), 1)).toBe('the valves stay in their last position')
    // The text comes back: so does the mark, and the words about the change go.
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), TEXT)
    await pane().getByTestId('editor-reload').click()
    await expect.poll(() => markText(editor(), 2)).toBe('The parts cost about 1,400 euros.')
    await expect(panel().getByTestId('comment-changed-2')).toHaveCount(0)
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), CHANGED)
    await pane().getByTestId('editor-reload').click()
    await expect(panel().getByTestId('comment-changed-2')).toBeVisible()
    // The session is bound by its first message; the review learns of it.
    await expect.poll(() => sessionOf(agent.tabId), { timeout: 15_000 }).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('Resolve sends nothing; a resolved comment loses its mark and can be opened again', async () => {
    await panel().getByTestId('comment-resolve-1').click()
    await expect(card(1)).toHaveCount(0)
    await expect(pane().getByTestId('doc-comments-toggle')).toHaveText('Comments 1')
    await expect.poll(() => markText(editor(), 1)).toBe('')
    await expect(panel().getByTestId('comments-resolved-count')).toContainText('Resolved 1')
    await panel().getByTestId('comments-resolved-toggle').click()
    await panel().getByTestId('comment-reopen-1').click()
    await expect(panel().getByTestId('comments-sent').getByTestId('comment-card-1')).toBeVisible()
    await expect.poll(() => markText(editor(), 1)).toBe('the valves stay in their last position')
    await panel().getByTestId('comment-resolve-1').click()
    await expect(sendButton()).toBeDisabled()
    expect(await messages()).toHaveLength(1)
  })

  test('round 2 after a restart: the resolved number once, the earlier words above the reply', async () => {
    await reply(2, 'Good. Add the shop for each part too.')
    await expect(panel().getByTestId('comments-unsent').getByTestId('comment-card-2')).toContainText('not sent yet')
    host.close()
    await app.close()
    await start()
    await openDoc(PLAN)
    await pane().getByTestId('doc-comments-toggle').click()
    await expect(card(2)).toContainText('Good. Add the shop for each part too.')
    await expect.poll(async () => (await started()).length, { timeout: 20_000 }).toBe(2)
    agentPid = (await started())[1]
    agent.termId = (await tabsOf(page, alpha)).find((t) => t.id === agent.tabId)!.termId!
    await pick()
    await panel().getByTestId('comments-resolved-toggle').click()
    await saveShot(SHOTS, page, '01-round-2')
    await expect(sendButton()).toHaveText('Send 1 comment')
    await sendButton().click()
    await expect.poll(async () => (await messages()).length).toBe(2)
    expect((await messages())[1]).toBe(
      [
        `Comments on ${join(fixture.workspaceRoot, PLAN)}, round 2`,
        'Resolved: 1',
        '',
        '2. Section: Costs',
        '> The parts cost about 1,400 euros.',
        'Before: Where does this number come from?',
        'Comment: Good. Add the shop for each part too.'
      ].join('\n')
    )
    await turn()
    await expect(strip()).toContainText('replied.')
  })

  test('a reply written while a delivery waits does not go with it and is not marked sent', async () => {
    await typed('/ask\r')
    await expect.poll(state).toBe('needs-you')
    await reply(2, 'Name the shop.')
    await sendButton().click()
    await expect(strip()).toContainText('needs you. Your comments go after you answer it.')
    // What is on its way cannot be taken back or resolved.
    await expect(panel().getByTestId('comment-unreply-2')).toHaveCount(0)
    await expect(panel().getByTestId('comment-resolve-2')).toHaveCount(0)
    await reply(2, 'And its address.')
    await saveShot(SHOTS, page, '02-reply-while-waiting')
    await typed('\r')
    await expect.poll(async () => (await messages()).length).toBe(3)
    expect((await messages())[2]).toContain(', round 3\n\n2. ')
    expect((await messages())[2]).toMatch(/Comment: Name the shop\.$/)
    await expect(card(2).getByText('not sent yet')).toHaveCount(1)
    await sendButton().click()
    await expect.poll(async () => (await messages()).length).toBe(4)
    expect((await messages())[3]).toMatch(/Before: Name the shop\.\nComment: And its address\.$/)
  })

  test('“Finish review” tells the session and clears the review; the tab stays', async () => {
    await expect(panel().getByTestId('comments-finish')).toHaveCount(0)
    await panel().getByTestId('comment-resolve-2').click()
    await expect(panel().getByTestId('comments-finish-footer')).toContainText('All comments are resolved.')
    await saveShot(SHOTS, page, '03-finish')
    expect(await reviews()).toHaveLength(1)
    await panel().getByTestId('comments-finish').click()
    await expect.poll(async () => (await messages()).at(-1)).toBe(`Review of ${join(fixture.workspaceRoot, PLAN)} is finished. No more comments from me.`)
    await expect(toasts('Review finished. The session was told.')).toBeVisible()
    await expect.poll(reviews).toEqual([])
    await expect(panel().getByTestId('comments-empty')).toBeVisible()
    await expect(strip()).toHaveCount(0)
    await turn()
    await expect.poll(state).toBe('idle')
    expect(await isOpen()).toBe(true)
    expect(await messages()).toHaveLength(5)
  })

  // ── Finish and close session ──
  let docs = 0
  /** Another document whose comments are all resolved, sent to the session in `tabId`. */
  const resolvedDoc = async (startedHere: boolean, tabId = agent.tabId): Promise<string> => {
    const path = `Projects/alpha/docs/plan-${++docs}.md`
    await fs.writeFile(join(fixture.workspaceRoot, path), TEXT)
    const quote = 'about 1,400 euros'
    const review: Review = {
      ...emptyReview({ kind: 'file', path }),
      lastNumber: 1,
      rounds: 1,
      session: { tabId, sessionId: await sessionOf(tabId), startedHere },
      comments: [
        {
          n: 1,
          anchor: { kind: 'text', in: 'text', text: quote, length: quote.length, before: 'The parts cost ', after: '. Sensors', at: 0.8 },
          quote,
          section: 'Costs',
          messages: [{ text: 'Where from?', sentAt: 1 }],
          resolved: true
        }
      ]
    }
    await page.evaluate((r) => window.pomade.comments.put(r), review)
    await openDoc(path)
    if ((await panel().count()) === 0) await pane().getByTestId('doc-comments-toggle').click()
    return path
  }
  const finishAndClose = async (startedHere = false): Promise<void> => {
    const path = await resolvedDoc(startedHere)
    await panel().getByTestId('comments-finish-close').click()
    await expect.poll(async () => (await messages()).at(-1)).toBe(`Review of ${join(fixture.workspaceRoot, path)} is finished. No more comments from me.`)
    await expect(strip()).toContainText('Review finished.')
    await expect(strip()).toContainText('closes after its last answer.')
  }
  const staysOpen = (): Promise<void> => expectQuiet(async () => expect(await isOpen()).toBe(true), CLOSE_MS + 1000)

  test('the main button is by who started the session', async () => {
    const primary = /primary/
    await resolvedDoc(false)
    await expect(panel().getByTestId('comments-finish')).toHaveClass(primary)
    await expect(panel().getByTestId('comments-finish-close')).not.toHaveClass(primary)
    await resolvedDoc(true)
    await expect(panel().getByTestId('comments-finish')).not.toHaveClass(primary)
    await expect(panel().getByTestId('comments-finish-close')).toHaveClass(primary)
    await saveShot(SHOTS, page, '04-finish-started-here')
  })

  test('“Keep open” ends the minute', async () => {
    await finishAndClose()
    await saveShot(SHOTS, page, '05-after-last-answer')
    await turn()
    await expect(strip()).toContainText(/closes in [1-3] s\./)
    await saveShot(SHOTS, page, '06-closing')
    await strip().getByTestId('comments-keep-open').click()
    await expect(strip()).toHaveCount(0)
    await staysOpen()
  })

  test('opening the tab ends it, also after going back to the document', async () => {
    await finishAndClose()
    await turn()
    await expect(strip()).toContainText('closes in')
    await strip().getByTestId('comments-open-session').click()
    expect(await activeIdOf(page, alpha)).toBe(agent.tabId)
    await show(docTab)
    await expect(strip()).toHaveCount(0)
    await staysOpen()
  })

  test('a session that works again, or needs the user, stays open', async () => {
    await finishAndClose()
    await turn()
    await expect(strip()).toContainText('closes in')
    await typed('/work\r')
    await expect(strip()).toContainText('stays open: it is busy.')
    await typed('/done\r')
    await staysOpen()

    await finishAndClose()
    await turn()
    await expect(strip()).toContainText('closes in')
    process.kill(agentPid, 'SIGUSR1')
    await expect(strip()).toContainText('stays open: it needs you.')
    await saveShot(SHOTS, page, '07-stays-needs-you')
    await typed('\r')
    await expect.poll(state).toBe('idle')
    await staysOpen()
  })

  test('a text of the user’s in the input box keeps the tab open', async () => {
    await typed('half a thought')
    await finishAndClose()
    // The stand-in put the text back after the message; the words of its turn go around it the same way.
    await typed('\x13/work\r')
    await expect.poll(state).toBe('working')
    await typed('\x13/done\r')
    await expect(strip()).toContainText('stays open: its input box has a text of yours.')
    await staysOpen()
    await typed('\x15')
  })

  test('when the end of the answering turn cannot be known the tab stays open and the strip says so', async () => {
    const path = await resolvedDoc(false)
    await typed('/work\r')
    await expect.poll(state).toBe('working')
    await panel().getByTestId('comments-finish-close').click()
    await expect(strip()).toContainText('closes after its last answer.')
    await typed('/done\r')
    await expect.poll(async () => (await messages()).at(-1)).toContain(path)
    await expect(strip()).toContainText('stays open: Pomade cannot tell whether it has answered.')
    await saveShot(SHOTS, page, '08-stays-unsure')
    await staysOpen()
  })

  test('a tab another app started is never closed', async () => {
    const running = (await started()).length
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha, background: true })
    await expect.poll(async () => (await started()).length, { timeout: 20_000 }).toBe(running + 1)
    await resolvedDoc(true, tabId)
    await expect(panel().getByTestId('comments-finish-close')).toBeDisabled()
    await expect(panel().getByTestId('comments-finish')).toBeEnabled()
    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), { p: alpha, t: tabId })
    // Its session is gone: the review can still be finished, and nobody is told.
    const before = (await messages()).length
    await expect(panel().getByTestId('comments-finish-footer')).toContainText('Their session is not open, so it is not told.')
    await saveShot(SHOTS, page, '09-no-session')
    await panel().getByTestId('comments-finish').click()
    await expect(toasts('Review finished. Its session is not open, so it was not told.')).toBeVisible()
    await expect(panel().getByTestId('comments-empty')).toBeVisible()
    expect(await messages()).toHaveLength(before)
  })

  test('after its minute the tab closes without a dialog, and the session is Done in the agents app', async () => {
    const sessionId = await sessionOf(agent.tabId)
    await finishAndClose(true)
    await turn()
    await expect(strip()).toContainText('closes in')
    expect(await isOpen()).toBe(true)
    expect(statuses).toEqual([])
    await expect.poll(() => isOpen()).toBe(false)
    await expect(toasts('Session closed. You can resume it from Sessions.')).toBeVisible()
    expect(statuses).toEqual([{ ids: [sessionId], status: 'done' }])
    expect(await activeIdOf(page, alpha)).toBe(docTab)
    await expect(strip()).toHaveCount(0)
    await expect
      .poll(() => {
        try {
          process.kill(agentPid, 0)
          return true
        } catch {
          return false
        }
      })
      .toBe(false)
  })
})
