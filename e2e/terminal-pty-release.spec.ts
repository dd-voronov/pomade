// modules: terminal, tabs, agents
// Pomade T-343 e2e — Pomade main holds exactly one PTY master per live terminal.
//
// A PTY master is an fd on `/dev/ptmx` in the Electron main process (counted with `lsof`); a live
// terminal is a `pty.list()` entry with `alive: true`. The two counts stay equal through every
// path that starts or ends a terminal's process: new tabs, `exit` into a dead pane, Relaunch,
// closing live tabs, reopen closed tab, and an agent tab whose agent hands the shell back and
// whose shell then exits. Main holds no terminal side (`/dev/ttysN`, `(revoked)` once its process
// exited) of any term, live or dead: that side belongs to the term's own process.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { activeIdOf, readBuffer, waitForPrompt, writePty, writeWhenReady } from './fixtures/stores'
import { FAKE_AGENT_ECHO_EXIT, seedFakeAgent } from './fixtures/fake-agent'

function lsofLines(app: ElectronApplication): string[] {
  return execFileSync('lsof', ['-p', String(app.process().pid)]).toString().split('\n')
}

function ptyMasters(app: ElectronApplication): number {
  return lsofLines(app).filter((line) => line.includes('/dev/ptmx')).length
}

function terminalSides(app: ElectronApplication): number {
  return lsofLines(app).filter((line) => line.includes('/dev/ttys') || line.includes('(revoked)')).length
}

async function liveTerms(page: Page): Promise<number> {
  const list = await page.evaluate(() => window.pomade.pty.list())
  return list.filter((t) => t.alive).length
}

/** Masters and live terms, once both have settled on `live`; no terminal side in main. */
async function expectMastersMatch(app: ElectronApplication, page: Page, live: number): Promise<void> {
  await expect.poll(() => liveTerms(page), { timeout: 20_000 }).toBe(live)
  await expect.poll(() => ptyMasters(app), { timeout: 5_000 }).toBe(live)
  expect(terminalSides(app)).toBe(0)
}

function termIdOf(page: Page, projectId: string, tabId: string): Promise<string> {
  return page.evaluate(
    ({ p, t }) =>
      window.__pomadeStores.useTabsStore.getState().tabsByProject[p]?.find((x) => x.id === t)?.termId ?? '',
    { p: projectId, t: tabId }
  )
}

async function openTab(page: Page, projectId: string, addTestId: string): Promise<string> {
  await page.getByTestId('tab-add').click()
  await page.getByTestId(addTestId).click()
  const tabId = (await activeIdOf(page, projectId)) ?? ''
  expect(tabId).not.toBe('')
  return tabId
}

test.describe('T-343 — one PTY master per live terminal', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    await seedFakeAgent(fixture, { script: FAKE_AGENT_ECHO_EXIT })
    app = await launchApp(fixture)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('ten terminals: open, exit into dead panes, relaunch, close, reopen', async () => {
    test.setTimeout(180_000)
    const { alpha } = fixture.projects
    await page.getByTestId(`project-${alpha}`).click()
    await expectMastersMatch(app, page, 0)

    const tabIds: string[] = []
    for (let i = 0; i < 10; i++) tabIds.push(await openTab(page, alpha, 'tab-add-terminal'))
    for (const [i, tabId] of tabIds.entries()) {
      await writeWhenReady(page, await termIdOf(page, alpha, tabId), `echo PTY_RELEASE_${i}\r`)
    }
    await expectMastersMatch(app, page, 10)

    // `exit` in each: ten dead panes, no master left — and each pane keeps its scrollback.
    for (const tabId of tabIds) await writePty(page, await termIdOf(page, alpha, tabId), 'exit\r')
    await expect(page.locator('[data-testid^="terminal-dead-"]')).toHaveCount(10, { timeout: 20_000 })
    await expectMastersMatch(app, page, 0)
    const lastTerm = await termIdOf(page, alpha, tabIds[9])
    expect(await readBuffer(page, lastTerm)).toContain('PTY_RELEASE_9')

    for (const tabId of tabIds) {
      await page.getByTestId(`tab-${tabId}`).click()
      await page.getByTestId(`relaunch-${tabId}`).click()
    }
    await expect(page.locator('[data-testid^="terminal-dead-"]')).toHaveCount(0, { timeout: 20_000 })
    for (const tabId of tabIds) await waitForPrompt(page, await termIdOf(page, alpha, tabId))
    await expectMastersMatch(app, page, 10)

    for (const tabId of tabIds.slice(0, 5)) await page.getByTestId(`close-${tabId}`).click()
    await expectMastersMatch(app, page, 5)

    for (let i = 0; i < 5; i++) {
      await page.getByTestId('bulk-actions').click()
      await page.getByTestId('bulk-reopen-closed-tab').click()
    }
    await expectMastersMatch(app, page, 10)
  })

  test('an agent tab: agent ends, then its shell exits', async () => {
    const { alpha } = fixture.projects
    await page.getByTestId(`project-${alpha}`).click()
    const base = await liveTerms(page)
    const agentTab = await openTab(page, alpha, 'tab-add-agent-claude-test')
    const termId = await termIdOf(page, alpha, agentTab)
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain('AGENT_READY')
    await expectMastersMatch(app, page, base + 1)

    const prompts = (await readBuffer(page, termId)).split('\x1b]7879;pomade:prompt;').length
    await writePty(page, termId, '/exit\r')
    await expect
      .poll(async () => (await readBuffer(page, termId)).split('\x1b]7879;pomade:prompt;').length, { timeout: 20_000 })
      .toBeGreaterThan(prompts)
    await expectMastersMatch(app, page, base + 1)

    await writePty(page, termId, 'exit\r')
    await expect(page.getByTestId(`terminal-dead-${agentTab}`)).toHaveCount(1, { timeout: 20_000 })
    await expectMastersMatch(app, page, base)
  })
})
