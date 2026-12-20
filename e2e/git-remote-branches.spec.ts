// modules: git, core
// Pomade E-053 e2e — a repository with many remote branches, on fixture repos with a LOCAL BARE
// remote (e2e/fixtures/git-ops-repos.ts): 300 branches someone else pushed and 3 of the test
// user's. In progress lists the user's under Remote and folds the others into one row; expanding it
// lists the 50 most recent and searches them by name; the read takes well under 2 s (T-362). Fetch
// prunes: a branch deleted on the remote leaves In progress, and a local branch that followed one
// keeps its row and commits (T-364). Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { createGitOpsFixture, gitIn, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

let fx: GitOpsFixture
let app: ElectronApplication
let page: Page

const SHOTS = shotsDir(__filename)
const TEAM = 300

const g = (cwd: string, ...args: string[]): string => gitIn(fx.scratch, cwd, ...args).trim()
const pad = (n: number): string => String(n).padStart(3, '0')

/** TEAM branches off main in `other`, each one commit by someone else (Nora), newer as n grows. */
function pushTeamBranches(): void {
  const main = g(fx.other, 'rev-parse', 'HEAD')
  let stream = ''
  for (let n = 1; n <= TEAM; n++) {
    const msg = `Team change ${n}\n`
    const body = `# Change ${n}\n`
    stream +=
      `commit refs/heads/team/b${pad(n)}\n` +
      `committer Nora <nora@example.com> ${1_800_000_000 + n * 60} +0000\n` +
      `data ${Buffer.byteLength(msg)}\n${msg}` +
      `from ${main}\n` +
      `M 644 inline team/b${pad(n)}.md\ndata ${Buffer.byteLength(body)}\n${body}\n`
  }
  execFileSync('git', ['fast-import', '--quiet'], {
    cwd: fx.other,
    input: stream,
    env: { ...process.env, GIT_CONFIG_GLOBAL: join(fx.scratch, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
  })
  g(fx.other, 'push', '-q', 'origin', 'refs/heads/team/*:refs/heads/team/*')
}

/** The test user's own branches (the fixture's identity is the app's `user.email`). */
async function pushMine(): Promise<void> {
  for (const name of ['one', 'two', 'three']) {
    g(fx.other, 'switch', '-q', '-c', `mine/${name}`, 'main')
    await write(join(fx.other, `mine-${name}.md`), `# Mine ${name}\n`)
    g(fx.other, 'add', '-A')
    g(fx.other, 'commit', '-q', '-m', `Mine: ${name}`)
    g(fx.other, 'push', '-q', 'origin', `mine/${name}`)
  }
  g(fx.other, 'switch', '-q', 'main')
}

const view = (): ReturnType<Page['locator']> => page.getByTestId('git-repo-view')
const row = (name: string): ReturnType<Page['locator']> => view().getByTestId(`git-progress-${name}`)
const others = (): ReturnType<Page['locator']> => view().getByTestId('git-progress-others')
const search = (): ReturnType<Page['locator']> => view().getByTestId('git-progress-others-search')
const teamRows = (): ReturnType<Page['locator']> => view().locator('[data-testid^="git-progress-origin/team/"][data-kind="remote"]')

async function shot(name: string): Promise<void> {
  if (!SHOTS) return
  await page.mouse.move(0, 0)
  await saveShot(SHOTS, page.getByTestId('git-panel'), `${name}.png`)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createGitOpsFixture()
  pushTeamBranches()
  await pushMine()
  ;({ app, page } = await launchAppPage(fx, fx.env))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('T-362 Remote shows yours, then one row for the 300 others; the read is fast', async () => {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', fx.projects.alpha)
  await showGitPanel(page)

  // Opening the panel fetched in the background: every branch is in the clone now.
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('303', { timeout: 20000 })
  await expect(view().getByTestId('git-progress-count')).toHaveText('303')
  for (const name of ['one', 'two', 'three']) {
    await expect(row(`origin/mine/${name}`)).toHaveAttribute('data-kind', 'remote')
    await expect(row(`origin/mine/${name}`)).toHaveAttribute('data-ahead', '1')
  }
  await expect(others()).toHaveText('300 other remote branches')
  await expect(others()).toHaveAttribute('aria-expanded', 'false')
  await expect(teamRows()).toHaveCount(0)
  await expect(search()).toHaveCount(0)
  // Yours first, the others' row last.
  const order = await view()
    .getByTestId('git-progress-list')
    .locator('[data-testid^="git-progress-origin/"], [data-testid="git-progress-others"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(order.slice(-1)).toEqual(['git-progress-others'])
  expect(order).toHaveLength(4)
  await shot('t362-collapsed')

  const ms = await page.evaluate(async () => {
    const t0 = performance.now()
    await window.pomade.git.inProgress('Projects/alpha', { others: { query: '' } })
    return performance.now() - t0
  })
  expect(ms).toBeLessThan(2000)
})

test('T-362 Expanding lists the 50 most recent others; a search finds a branch by part of its name', async () => {
  await others().click()
  await expect(others()).toHaveAttribute('aria-expanded', 'true')
  await expect(search()).toBeFocused()
  await expect(teamRows()).toHaveCount(50)
  await expect(teamRows().first()).toHaveAttribute('data-testid', 'git-progress-origin/team/b300')
  await expect(teamRows().last()).toHaveAttribute('data-testid', 'git-progress-origin/team/b251')
  await expect(view().getByTestId('git-progress-others-more')).toHaveText('and 250 more — search to narrow')
  await shot('t362-expanded')

  await search().fill('B04')
  await expect(teamRows()).toHaveCount(10)
  await expect(row('origin/team/b047')).toHaveAttribute('data-ahead', '1')
  await expect(view().getByTestId('git-progress-others-more')).toHaveCount(0)
  // Yours stay above, whatever the search.
  await expect(row('origin/mine/one')).toBeVisible()
  await shot('t362-search')

  await search().fill('nothing-like-this')
  await expect(view().getByTestId('git-progress-others-none')).toHaveText('No other remote branch matches “nothing-like-this”.')
  await expect(teamRows()).toHaveCount(0)
  await search().press('Escape')
  await expect(search()).toHaveValue('')
  await expect(teamRows()).toHaveCount(50)

  await others().click()
  await expect(search()).toHaveCount(0)
  await expect(teamRows()).toHaveCount(0)
})

test('T-364 Fetch removes branches deleted on the remote; a local branch that followed one keeps its row', async () => {
  // A local branch following mine/two: its own row stands for it.
  g(fx.alpha, 'branch', '-q', '--track', 'mine/two', 'origin/mine/two')
  const tip = g(fx.alpha, 'rev-parse', 'mine/two')
  await expect(row('mine/two')).toHaveAttribute('data-kind', 'branch')
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('302')

  g(fx.other, 'push', '-q', 'origin', '--delete', 'mine/one', 'mine/two', 'team/b300')
  await view().getByTestId('git-fetch').click()

  await expect(row('origin/mine/one')).toHaveCount(0)
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('300')
  await expect(others()).toHaveText('299 other remote branches')
  expect(g(fx.alpha, 'for-each-ref', '--format=%(refname)', 'refs/remotes/origin/mine/', 'refs/remotes/origin/team/b300')).toBe('refs/remotes/origin/mine/three')
  // The local branch keeps its commits and its row.
  expect(g(fx.alpha, 'rev-parse', 'mine/two')).toBe(tip)
  await expect(row('mine/two')).toHaveAttribute('data-kind', 'branch')
  await expect(row('mine/two')).toHaveAttribute('data-ahead', '1')
})
