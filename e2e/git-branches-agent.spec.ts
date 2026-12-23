// modules: git, terminal
// Pomade E-041 e2e — "blocked while an agent is live": a worktree's branch cannot be
// rebased or removed while an agent runs in that worktree; merging it changes nothing there. The agent is started the way a person
// does it: the branch tab's Open terminal there opens a terminal in the worktree, and the agent's
// command is typed into it (its folder at launch is the worktree). T-339: an agent working in the
// repository's own checkout holds what rewrites it — Merge into main (it lands there), Pull, Get
// their changes then push, Rebase, Switch branch. A real zsh — heavy partition.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'

import type { GitOpRequest } from '../src/shared/git-ops'
import { launchAppPage } from './fixtures/app'
import { FAKE_AGENT_ECHO_EXIT, seedFakeAgent } from './fixtures/fake-agent'
import { createBranchFixture, type BranchFixture } from './fixtures/git-branch-repos'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

let fx: BranchFixture
let app: ElectronApplication
let page: Page
let script: string
const SHOTS = shotsDir(__filename)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createBranchFixture()
  script = await seedFakeAgent(fx, { script: FAKE_AGENT_ECHO_EXIT })
  ;({ app, page } = await launchAppPage(fx, fx.env))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('An agent live in the worktree: Rebase is disabled with the reason, Merge is not; when it ends, Rebase is back', async () => {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await showGitPanel(page)
  await expect(page.getByTestId('git-panel')).toBeVisible()
  const view = page.getByTestId('git-repo-view')
  await view.getByTestId('git-progress-agent/t1').click()
  const pane = page.locator('[data-testid="branch-pane"]:visible')
  await expect(pane.getByTestId('branch-rebase')).toBeEnabled()
  await expect(pane.getByTestId('branch-live')).toHaveCount(0)

  await pane.getByTestId('branch-open-terminal').click()
  let termId = ''
  await expect
    .poll(async () => {
      const t = (await tabsOf(page, fx.projects.alpha)).find((x) => x.kind === 'terminal' && x.cwd === fx.agentWt)
      termId = t?.termId ?? ''
      return termId
    })
    .not.toBe('')
  await expect.poll(async () => (await readBuffer(page, termId)).length, { timeout: 20000 }).toBeGreaterThan(0)
  await writePty(page, termId, `${script}\r`)
  await expect.poll(async () => readBuffer(page, termId), { timeout: 20000 }).toContain('AGENT_READY')

  // The branch tab and the row say so; Rebase waits, Merge does not.
  await view.getByTestId('git-progress-agent/t1').click()
  await expect(pane.getByTestId('branch-live')).toContainText('An agent is working here (claude-test)', { timeout: 15000 })
  await expect(pane.getByTestId('branch-live')).toContainText('Rebase and Remove wait until it ends.')
  await expect(pane.getByTestId('branch-merge')).toBeEnabled()
  await expect(pane.getByTestId('branch-rebase')).toBeDisabled()
  await expect(view.getByTestId('git-progress-live-agent/t1')).toBeVisible()
  // The disabled action still explains itself on hover: the reason it waits.
  await pane.getByTestId('branch-rebase').hover()
  await expect(page.getByRole('tooltip')).toHaveText('An agent is working here — this waits until it ends.')
  await page.mouse.move(0, 0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  // The operation itself refuses too, with the reason.
  expect(await blockedOf({ op: 'rebase-branch', branch: 'agent/t1' })).toBe(`An agent is working here (claude-test in ${fx.agentWt}) — this waits until it ends, so nothing changes under its feet.`)
  expect(await blockedOf({ op: 'merge-branch', branch: 'agent/t1', mode: 'squash' })).toBeNull()
  await saveShot(SHOTS, page, 'e041-agent-live.png')

  // The agent ends: Rebase is back.
  await writePty(page, termId, '/exit\r')
  await expect(pane.getByTestId('branch-live')).toHaveCount(0, { timeout: 15000 })
  await expect(pane.getByTestId('branch-rebase')).toBeEnabled()
})

/** A new terminal in the project's folder (alpha's own checkout); its id. */
function newTerminalIn(projectId: string): Promise<string> {
  return page.evaluate(async (pid) => {
    const stores = window.__pomadeStores
    const before = new Set((stores.useTabsStore.getState().tabsByProject[pid] ?? []).map((t) => t.termId))
    await stores.useTerminalsStore.getState().newTerminal(stores.useWorkspaceStore.getState().projectById(pid))
    return ((stores.useTabsStore.getState().tabsByProject[pid] ?? []).find((t) => t.termId && !before.has(t.termId))?.termId ?? '') as string
  }, projectId)
}

async function blockedOf(req: GitOpRequest): Promise<string | null> {
  const p = await page.evaluate((r) => window.pomade.git.preview('Projects/alpha', r), req)
  return p.blocked?.message ?? null
}

test("T-339 an agent working in the repository's own checkout: Merge into main, Pull and Switch wait; when it ends, Merge is back", async () => {
  const view = page.getByTestId('git-repo-view')
  await view.getByTestId('git-progress-feature').click()
  const pane = page.locator('[data-testid="branch-pane"]:visible')
  await expect(pane.getByTestId('branch-merge')).toBeEnabled()
  await expect(pane.getByTestId('branch-live')).toHaveCount(0)
  const ops: GitOpRequest[] = [
    { op: 'merge-branch', branch: 'feature', mode: 'squash' },
    { op: 'pull' },
    { op: 'sync-push' },
    { op: 'rebase', onto: 'upstream' },
    { op: 'switch-branch', branch: 'stale' }
  ]
  for (const req of ops) expect((await blockedOf(req)) ?? '').not.toMatch(/An agent is working/)

  const termId = await newTerminalIn(fx.projects.alpha)
  expect(termId).not.toBe('')
  await expect.poll(async () => (await readBuffer(page, termId)).length, { timeout: 20000 }).toBeGreaterThan(0)
  await writePty(page, termId, `${script}\r`)
  await expect.poll(async () => readBuffer(page, termId), { timeout: 20000 }).toContain('AGENT_READY')

  // The branch tab of feature (no worktree): Merge waits — it lands in that checkout.
  await view.getByTestId('git-progress-feature').click()
  await expect(pane.getByTestId('branch-live')).toContainText("An agent is working in this repository’s checkout (claude-test), where a merge lands", { timeout: 15000 })
  await expect(pane.getByTestId('branch-merge')).toBeDisabled()
  // Rebasing feature happens outside this checkout: it does not wait.
  await expect(pane.getByTestId('branch-rebase')).toBeEnabled()
  await pane.getByTestId('branch-merge').hover()
  await expect(page.getByRole('tooltip')).toHaveText('An agent is working in this repository’s checkout, where it lands — this waits until it ends.')
  await page.mouse.move(0, 0)
  await saveShot(SHOTS, page, 't339-checkout-agent-branch-tab.png')

  // Every operation that rewrites the checkout refuses, with the reason.
  const message = `An agent is working here (claude-test in ${fx.alpha}) — this waits until it ends, so nothing changes under its feet.`
  for (const req of ops) expect(await blockedOf(req)).toBe(message)
  // Commit, Fetch, a new branch do not wait.
  expect(await blockedOf({ op: 'fetch' })).toBeNull()
  expect(await blockedOf({ op: 'create-branch', name: 'notes' })).toBeNull()
  expect(await blockedOf({ op: 'rebase-branch', branch: 'stale' })).toBeNull()

  // ⋯ › Pull…: the dialog says why and its button is disabled.
  await view.getByTestId('git-repo-menu').click()
  await page.getByTestId('git-menu-pull').click()
  await expect(page.getByTestId('git-op-blocked')).toContainText('An agent is working here (claude-test in')
  await expect(page.getByTestId('git-op-run')).toBeDisabled()
  await saveShot(SHOTS, page, 't339-checkout-agent-pull.png')
  await page.getByTestId('git-op-cancel').click()

  // The agent ends: Merge is back.
  await writePty(page, termId, '/exit\r')
  await expect(pane.getByTestId('branch-live')).toHaveCount(0, { timeout: 15000 })
  await expect(pane.getByTestId('branch-merge')).toBeEnabled()
  expect(await blockedOf({ op: 'merge-branch', branch: 'feature', mode: 'squash' })).toBeNull()
})
