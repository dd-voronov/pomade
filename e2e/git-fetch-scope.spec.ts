// modules: git, core
// Pomade E-053 e2e — a repository can fetch only main and your branches (T-363), on fixture repos
// with a LOCAL BARE remote (e2e/fixtures/git-ops-repos.ts). Under 200 remote branches there is no
// offer; past it the Remote group offers "Fetch only main and yours?". Narrowing keeps main, the
// user's branches and a branch a local one follows; a later Fetch brings no other branch; Fetch a
// branch… brings one by name; a push adds its branch; Fetch all branches… brings them all back.
// Keep all hides the offer for that repository, across a restart. Set POMADE_TEST_SHOTS=<dir> for
// screenshots.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { createGitOpsFixture, gitIn, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

let fx: GitOpsFixture
let app: ElectronApplication
let page: Page

const SHOTS = shotsDir(__filename)
const TEAM = 250

const g = (cwd: string, ...args: string[]): string => gitIn(fx.scratch, cwd, ...args).trim()
const pad = (n: number): string => String(n).padStart(3, '0')

/** TEAM branches off main in `other`, each one commit by someone else (Nora). */
function pushTeamBranches(): void {
  const main = g(fx.other, 'rev-parse', 'HEAD')
  let stream = ''
  for (let n = 1; n <= TEAM; n++) {
    const msg = `Team change ${n}\n`
    stream += `commit refs/heads/team/b${pad(n)}\ncommitter Nora <nora@example.com> ${1_800_000_000 + n * 60} +0000\ndata ${Buffer.byteLength(msg)}\n${msg}from ${main}\n\n`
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
  for (const name of ['one', 'two']) {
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
const offer = (): ReturnType<Page['locator']> => view().getByTestId('git-fetch-offer')
const dialog = (): ReturnType<Page['locator']> => page.getByTestId('git-op-dialog')
const remoteRefs = (cwd: string): string[] =>
  g(cwd, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/')
    .split('\n')
    .filter((r) => r && r !== 'HEAD')
    .sort()

async function shot(name: string, target: ReturnType<Page['locator']> = page.getByTestId('git-panel')): Promise<void> {
  if (!SHOTS) return
  await page.mouse.move(0, 0)
  await saveShot(SHOTS, target, `${name}.png`)
}

async function openRepo(project: string): Promise<void> {
  await page.getByTestId(`project-${project}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', project)
  await showGitPanel(page)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createGitOpsFixture()
  await pushMine()
  ;({ app, page } = await launchAppPage(fx, fx.env))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('T-363 Under 200 remote branches there is no offer; past it the Remote group offers to fetch only main and yours', async () => {
  await openRepo(fx.projects.alpha)
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('2', { timeout: 20000 })
  await expect(offer()).toHaveCount(0)

  pushTeamBranches()
  // A local branch following one of the team's.
  await view().getByTestId('git-fetch').click()
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('252')
  g(fx.alpha, 'branch', '-q', '--track', 'follow', 'origin/team/b007')
  await expect(offer()).toBeVisible()
  await expect(view().getByTestId('git-fetch-offer-text')).toHaveText('This repository has 252 remote branches. Fetch only main and yours?')
  // Above the Remote group's rows, right under its head.
  const order = await view()
    .getByTestId('git-progress-list')
    .locator('[data-testid="git-progress-remote"], [data-testid="git-fetch-offer"], [data-testid="git-progress-origin/mine/one"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  expect(order).toEqual(['git-progress-remote', 'git-fetch-offer', 'git-progress-origin/mine/one'])
  await shot('t363-offer')
})

test('T-363 Fetch only main and yours keeps main, yours and the followed; a later Fetch brings no other branch', async () => {
  await view().getByTestId('git-fetch-offer-narrow').click()
  await expect(dialog()).toBeVisible()
  await expect(dialog().getByTestId('git-op-preview')).toContainText('remove the other 249 remote branches here — 4 stay, listed below.')
  await expect(dialog().getByTestId('git-op-stays').locator('li')).toHaveText([
    'origin/main — main',
    'origin/mine/one — yours',
    'origin/mine/two — yours',
    'origin/team/b007 — followed by follow'
  ])
  await shot('t363-narrow-preview', dialog())
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog()).toHaveCount(0)

  expect(remoteRefs(fx.alpha)).toEqual(['main', 'mine/one', 'mine/two', 'team/b007'])
  expect(g(fx.alpha, 'config', '--get-all', 'remote.origin.fetch').split('\n')).toEqual(
    ['main', 'mine/one', 'mine/two', 'team/b007'].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)
  )
  await expect(offer()).toHaveCount(0)
  await expect(view().getByTestId('git-progress-remote-scope')).toHaveText('Fetching main and yours')
  await expect(view().getByTestId('git-progress-remote-count')).toHaveText('3')
  await expect(row('origin/team/b007')).toHaveAttribute('data-kind', 'remote')
  await expect(view().getByTestId('git-progress-others')).toHaveCount(0)
  await shot('t363-narrowed')
  // The label on its own line, the two actions under it side by side when they fit; each link
  // wraps whole, never broken across lines, at any panel width.
  const lines = async (): Promise<{ label: number; branch: number; all: number; lineH: number }> =>
    view().evaluate((v) => {
      const box = (id: string): DOMRect => v.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
      return {
        label: box('git-progress-remote-scope').top,
        branch: box('git-fetch-branch').top,
        all: box('git-fetch-all-branches').top,
        lineH: Math.max(box('git-fetch-branch').height, box('git-fetch-all-branches').height)
      }
    })
  const setWidth = (w: number): Promise<void> => page.evaluate((x) => window.__pomadeStores.useAppSettingsStore.getState().setFileTreeWidth(x), w)
  const width = await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().layout.fileTreeWidth)
  const at = await lines()
  expect(at.branch).toBeGreaterThan(at.label)
  expect(at.lineH).toBeLessThanOrEqual(16)
  await setWidth(320)
  await expect.poll(async () => { const l = await lines(); return l.all === l.branch && l.lineH <= 16 }).toBe(true)
  await shot('t363-narrowed-320')
  await setWidth(160)
  await expect.poll(async () => (await lines()).lineH).toBeLessThanOrEqual(16)
  await shot('t363-narrowed-min-width')
  await setWidth(width)

  // Someone pushes a new branch and deletes one of yours: Fetch brings neither.
  g(fx.other, 'push', '-q', 'origin', 'main:refs/heads/team/late')
  g(fx.other, 'push', '-q', 'origin', '--delete', 'mine/two')
  await view().getByTestId('git-fetch').click()
  await expect(row('origin/mine/two')).toHaveCount(0)
  expect(remoteRefs(fx.alpha)).toEqual(['main', 'mine/one', 'team/b007'])
})

test('T-363 Fetch a branch… brings one by name; a branch pushed from Pomade is fetched from then on', async () => {
  await view().getByTestId('git-fetch-branch').click()
  await expect(dialog().getByTestId('git-op-blocked')).toContainText('Name the branch on origin, e.g. fix/login-typo.')
  await shot('t363-fetch-branch-empty', dialog())
  await dialog().getByTestId('git-fetch-branch-name').fill('team/b120')
  await expect(dialog().getByTestId('git-op-preview')).toContainText('(origin/team/b120) now, and with main and yours from now on.')
  await shot('t363-fetch-branch', dialog())
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog()).toHaveCount(0)
  await expect(row('origin/team/b120')).toHaveAttribute('data-kind', 'remote')

  // A new branch, published from Pomade.
  g(fx.alpha, 'switch', '-q', '-c', 'shipped')
  const published = await page.evaluate(async () => {
    const p = await window.pomade.git.preview('Projects/alpha', { op: 'publish' })
    return window.pomade.git.run('Projects/alpha', { op: 'publish' }, { token: p.token })
  })
  expect(published.ok).toBe(true)
  expect(g(fx.alpha, 'rev-parse', '--abbrev-ref', 'shipped@{u}')).toBe('origin/shipped')
  expect(g(fx.alpha, 'config', '--get-all', 'remote.origin.fetch')).toContain('+refs/heads/shipped:refs/remotes/origin/shipped')
  g(fx.alpha, 'switch', '-q', 'main')
})

test('T-363 Fetch all branches… brings them all back, and the offer does not come back', async () => {
  await view().getByTestId('git-fetch-all-branches').click()
  await expect(dialog()).toBeVisible()
  await expect(dialog().getByTestId('git-op-preview')).toContainText('again, now and from now on — the Remote group lists them all.')
  await shot('t363-fetch-all-preview', dialog())
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog()).toHaveCount(0)
  expect(g(fx.alpha, 'config', '--get-all', 'remote.origin.fetch')).toBe('+refs/heads/*:refs/remotes/origin/*')
  // TEAM + team/late + mine/one + shipped + main; team/late is main itself, so not listed.
  expect(remoteRefs(fx.alpha)).toHaveLength(TEAM + 4)
  await expect(view().getByTestId('git-progress-remote-scope')).toHaveCount(0)
  await expect(view().getByTestId('git-progress-others')).toHaveText('250 other remote branches')
  await expect(offer()).toHaveCount(0)
})

test('T-363 Keep all hides the offer for that repository, after a restart too', async () => {
  // beta gets the same remote: 250+ branches, all fetched.
  g(fx.beta, 'remote', 'add', 'origin', fx.remote)
  g(fx.beta, 'fetch', '-q', 'origin')
  await openRepo(fx.projects.beta)
  await expect(offer()).toBeVisible({ timeout: 20000 })
  await view().getByTestId('git-fetch-offer-keep').click()
  await expect(offer()).toHaveCount(0)

  ;({ app, page } = await relaunchApp(app, fx, fx.env))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await openRepo(fx.projects.beta)
  await expect(view().getByTestId('git-progress-others')).toBeVisible({ timeout: 20000 })
  await expect(offer()).toHaveCount(0)
})
