// modules: git, core
// T-353 e2e — a `pomade-git` Commit & push that failed on a conflict, then the way back to it: on the
// git-ops fixture (e2e/fixtures/git-ops-repos.ts, LOCAL BARE remotes) Projects/alpha also holds a
// nested repo (Projects/alpha/pull), so the project lists two repos. Their clone pushes a change to
// the line alpha edited; `pomade-git commit-push alpha` (built out/main/pomade-git.js, as Runner runs
// it) fails and puts everything back. Then:
//   - an app's `git.reveal` (a command over the socket) lands on alpha's view, not the list;
//   - Pomade's own Commit & push there: the push is turned down, the failure box offers to get their
//     changes; that opens the conflict tab with the file to resolve, and the conflict's toast replaces
//     the turned-down push's — no stale error stays beside it.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { launchAppPage } from './fixtures/app'
import { createGitOpsFixture, gitIn, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { HELLO_DIR, activeProjectOf } from './fixtures/hello-app'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'

const BIN = resolve(__dirname, '../bin/pomade-git')
const SHOTS = shotsDir(__filename)
const APP_ID = 'hello-git-conflict'

let fx: GitOpsFixture
let home: string
let appDir: string
let app: ElectronApplication
let page: Page

const g = (cwd: string, ...args: string[]): string => gitIn(fx.scratch, cwd, ...args).trim()
const view = (): ReturnType<Page['locator']> => page.getByTestId('git-repo-view')
const dialog = (): ReturnType<Page['locator']> => page.getByTestId('git-op-dialog')

async function shot(name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, `${name}.png`)
}

/** Every toast's text, the visible ones. */
async function toastTexts(): Promise<string[]> {
  return page.getByTestId('toast').allInnerTexts()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createGitOpsFixture()
  home = join(fx.scratch, 'pomade-home')
  await write(join(home, 'workspace'), `${fx.workspaceRoot}\n`)
  // alpha's notes, pushed; their clone catches up.
  await write(join(fx.alpha, 'notes.md'), '# Notes\n\nThe first line.\n')
  g(fx.alpha, 'add', '-A')
  g(fx.alpha, 'commit', '-q', '-m', 'Alpha: notes')
  g(fx.alpha, 'push', '-q')
  g(fx.other, 'pull', '-q')
  // The nested repo: the project holds two.
  const pull = join(fx.alpha, 'pull')
  await write(join(pull, 'README.md'), '# Pull\n')
  g(pull, 'init', '-q', '-b', 'main')
  g(pull, 'add', '-A')
  g(pull, 'commit', '-q', '-m', 'Pull: start')

  // An app with a command, so the spec may call `git.reveal` over the socket as that command.
  appDir = await tempDir('pomade-hello-git-conflict-')
  await fs.cp(HELLO_DIR, appDir, { recursive: true })
  await write(join(appDir, 'cli/main.js'), '')
  const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  const commands = [{ name: APP_ID, entry: 'cli/main.js' }]
  await fs.writeFile(join(appDir, 'manifest.json'), JSON.stringify({ ...manifest, id: APP_ID, name: APP_ID, capabilities: ['git.read'], commands }))

  ;({ app, page } = await launchAppPage(fx, { ...fx.env, POMADE_DEV_APPS: appDir }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
  if (appDir) await fs.rm(appDir, { recursive: true, force: true })
})

test("a failed run's Open in Git: git.reveal lands on the repo's view in a project with two repos", async () => {
  // Their change to the same line, pushed; ours, uncommitted.
  await write(join(fx.other, 'notes.md'), '# Notes\n\nTheir first line.\n')
  g(fx.other, 'commit', '-q', '-am', 'Other: notes')
  g(fx.other, 'push', '-q')
  await write(join(fx.alpha, 'notes.md'), '# Notes\n\nOur first line.\n')

  const run = spawnSync(process.execPath, [BIN, 'commit-push', 'alpha', '--json'], {
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', POMADE_USER_DATA: fx.userDataDir, POMADE_HOME: home, ...fx.env }
  })
  expect(run.status, run.stdout + run.stderr).toBe(1)
  const result = (JSON.parse(run.stdout) as { results: { status: string; reason: string; path: string }[] }).results[0]
  expect(result.status).toBe('failed')
  expect(result.reason).toMatch(/^Their changes conflict with yours in notes\.md\./)

  await page.getByTestId('project-__workspace__').click()
  await waitForSocket(fx.userDataDir, APP_ID)
  const host = await clientAs(fx.userDataDir, APP_ID, 'command')
  try {
    await host.git.reveal(result.path, fx.projects.alpha)
  } finally {
    host.close()
  }
  await expect.poll(() => activeProjectOf(page)).toBe(fx.projects.alpha)
  await showGitPanel(page)
  await expect(page.getByTestId('git-repo-list')).toHaveCount(0)
  await expect(view()).toHaveAttribute('data-repo', 'Projects/alpha')
  await expect(view().getByTestId('git-back')).toBeVisible()
  await shot('T-353-reveal-failed-run')
})

test("Commit & push on it: the failure offers their changes; then the conflict tab with the file to resolve, the failure's toast replaced", async () => {
  await view().getByTestId('git-commit-open').click()
  await expect(view().getByTestId('git-commit-preview')).toBeVisible()
  await view().getByTestId('git-commit-message').fill('Alpha: notes')
  await view().getByTestId('git-commit-run').click()
  const failure = view().getByTestId('git-commit-failure')
  await expect(failure).toBeVisible()
  await shot('T-353-commit-push-failure')
  expect(await toastTexts()).toEqual([expect.stringMatching(/^Commit & push failed in alpha: Committed [0-9a-f]{7}, but it was not pushed\./)])

  await failure.getByTestId('git-op-sync').click()
  await expect(dialog()).toBeVisible()
  await shot('T-353-sync-dialog')
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog()).toHaveCount(0)

  const pane = page.getByTestId('conflict-pane')
  await expect(pane.getByTestId('conflict-file-Projects/alpha/notes.md')).toBeVisible()
  await expect(pane.getByTestId('conflict-theirs-0')).toHaveText('Their first line.\n')
  await expect(pane.getByTestId('conflict-yours-0')).toHaveText('Our first line.\n')
  await expect(view().getByTestId('git-op-bar')).toContainText('stopped on a conflict in 1 file')
  await shot('T-353-conflict-tab')
  // The turned-down push's toast is gone: the conflict is what is on screen now.
  expect(await toastTexts()).toEqual([expect.stringMatching(/^Their changes conflict with yours in notes\.md\. Combine them in the conflict tab/)])

  // Back to before, so no conflict read is in flight when the app closes (its temp folder goes with it).
  await pane.getByTestId('conflict-abort').click()
  await dialog().getByTestId('git-op-run').click()
  await expect(view().getByTestId('git-op-bar')).toHaveCount(0)
})
