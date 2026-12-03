// modules: git, editor, tabs
// Pomade T-338 e2e — History names branches and tags: ref chips on a row's subject line (never the
// current branch, never the branch its "on <branch>" names), the Merge tag and "feat → main" on a
// merge, "on feat" on what a merge brought in (its opened commits; every commit with Every commit
// on), a branch made later showing without a reload, a narrow panel, the commit tab's "main · via
// feat", and Document History's commit rows.
// Fixture (Projects/alpha, pushed to a local bare remote):
//   c1 Initial import ← c2 Release notes [v1.0, experiment/long-branch-name] ← c3 Settings page [spare]
//   ← c4 Bump version [origin/spare — the remote ahead of the local spare] ← M "Merge branch 'feat'"
//   (feat: f1 Login form ← f2 Remember me [feat = origin/feat]) ← c5 Polish the header and the footer [main, v1.1]
// notes.md changes in c1, f1 and c5.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { commitAt, configRepo, git, write } from './fixtures/git-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ALPHA = 'proj-alpha'
const LONG = 'experiment/long-branch-name'

let fx: Fixture
let remote: string
let alpha: string
let app: ElectronApplication
let page: Page
const h: Record<string, string> = {}

async function shot(name: string): Promise<void> {
  if (!SHOTS) return
  // No tooltip of the last click over the rows.
  await page.mouse.move(1300, 850)
  await saveShot(SHOTS, page, `${name}.png`)
}

const history = (): Locator => page.getByTestId('git-history')
const row = (name: string): Locator => history().getByTestId(`git-commit-${h[name].slice(0, 7)}`).first()
const chipNames = (r: Locator): Promise<string[]> =>
  r.locator('[data-testid^="git-ref-"]').evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.refKind}:${e.textContent}`))
/** Where a row's text starts (its second line, which no tag precedes), in page pixels: it must not move
 *  with the chevron's presence or the mode. */
const textLeft = (name: string): Promise<number> =>
  row(name).getByTestId(`git-commit-meta-${h[name].slice(0, 7)}`).evaluate((el) => el.getBoundingClientRect().left)
let textLeftFirstParent = 0
const meta = (name: string): Locator => row(name).getByTestId(`git-commit-meta-${h[name].slice(0, 7)}`)

async function commit(message: string, date: string, file?: string): Promise<string> {
  if (file) {
    await fs.appendFile(join(alpha, file), `${message}\n`)
    git(alpha, 'add', '-A')
    commitAt(alpha, date, '-m', message)
  } else {
    commitAt(alpha, date, '--allow-empty', '-m', message)
  }
  return git(alpha, 'rev-parse', 'HEAD').trim()
}

test.beforeAll(async () => {
  fx = await createFixtureWorkspace()
  alpha = join(fx.workspaceRoot, 'Projects/alpha')
  remote = await tempDir('pomade-remote-')
  git(remote, 'init', '-q', '--bare', '-b', 'main')
  await write(join(alpha, 'notes.md'), '# Notes\n')
  git(alpha, 'init', '-q', '-b', 'main')
  configRepo(alpha)
  h.c1 = await commit('Initial import', '2026-10-01T09:00:00', 'notes.md')
  h.c2 = await commit('Release notes for the first public version', '2026-10-02T09:00:00')
  git(alpha, 'tag', 'v1.0')
  git(alpha, 'branch', LONG)
  h.c3 = await commit('Settings page', '2026-10-03T09:00:00')
  git(alpha, 'branch', 'spare')
  git(alpha, 'checkout', '-q', '-b', 'feat')
  h.f1 = await commit('Login form', '2026-10-04T09:00:00', 'notes.md')
  h.f2 = await commit('Remember me', '2026-10-05T09:00:00')
  git(alpha, 'checkout', '-q', 'main')
  h.c4 = await commit('Bump version', '2026-10-06T09:00:00')
  execFileSync('git', ['merge', '-q', '--no-ff', '--no-edit', 'feat'], {
    cwd: alpha,
    env: { ...process.env, GIT_AUTHOR_DATE: '2026-10-07T09:00:00', GIT_COMMITTER_DATE: '2026-10-07T09:00:00' }
  })
  h.m = git(alpha, 'rev-parse', 'HEAD').trim()
  h.c5 = await commit('Polish the header and the footer', '2026-10-08T09:00:00', 'notes.md')
  git(alpha, 'tag', '-a', 'v1.1', '-m', 'v1.1')
  git(alpha, 'remote', 'add', 'origin', remote)
  git(alpha, 'push', '-q', '-u', 'origin', 'main', 'feat')
  git(alpha, 'push', '-q', 'origin', `${h.c4}:refs/heads/spare`)
  git(alpha, 'fetch', '-q', 'origin')
  ;({ app, page } = await launchAppPage(fx))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanup()
  await rm(remote, { recursive: true, force: true })
})

test('History: chips for other branches, remotes ahead and tags — none for main; the merge says feat → main', async () => {
  await page.getByTestId(`project-${ALPHA}`).click()
  await showGitPanel(page)
  await expect(history()).toBeVisible()
  await expect(row('c1')).toBeVisible()

  // The top row is main's tip: its tag, no main chip (the head names it), no origin/main (same commit).
  await expect.poll(() => chipNames(row('c5'))).toEqual(['tag:v1.1'])
  expect(await chipNames(row('c2'))).toEqual([`branch:${LONG}`, 'tag:v1.0'])
  expect(await chipNames(row('c3'))).toEqual(['branch:spare'])
  expect(await chipNames(row('c4'))).toEqual(['remote:origin/spare'])
  expect(await chipNames(row('c1'))).toEqual([])
  await expect(history().getByTestId('git-ref-branch-main')).toHaveCount(0)
  await expect(row('c4').getByTestId('git-ref-remote-origin/spare')).toHaveCSS('border-top-style', 'dashed')

  // The merge: the Merge tag before its subject, "feat → main" leading its second line.
  await expect(row('m').getByTestId('git-merge-tag')).toHaveText('Merge')
  await expect(row('m').getByTestId('git-merged-note')).toHaveText('feat → main · ')
  await expect(meta('c4')).not.toContainText('on ')
  await expect(row('c4').getByTestId('git-merge-tag')).toHaveCount(0)
  // The merge row's chevron sits in the gutter every row has: its text lines up with a plain row's.
  await expect(history().getByTestId(`git-merge-toggle-${h.m.slice(0, 7)}`)).toHaveCount(1)
  textLeftFirstParent = await textLeft('m')
  expect(await textLeft('c1')).toBe(textLeftFirstParent)
  await shot('01-history-chips')
})

test('an opened merge: its commits read "on feat" and show no feat chip', async () => {
  await page.getByTestId(`git-merge-toggle-${h.m.slice(0, 7)}`).click()
  const inner = page.getByTestId(`git-merge-inner-${h.m.slice(0, 7)}`)
  const f1 = inner.getByTestId(`git-commit-${h.f1.slice(0, 7)}`)
  const f2 = inner.getByTestId(`git-commit-${h.f2.slice(0, 7)}`)
  await expect(f1.getByTestId('git-on-note')).toHaveText('on feat · ')
  await expect(f2.getByTestId('git-on-note')).toHaveText('on feat · ')
  await expect(inner.getByTestId('git-ref-branch-feat')).toHaveCount(0)
  await expect(inner.locator('[data-testid^="git-ref-remote-"]')).toHaveCount(0)
  await shot('02-merge-opened')
})

test('a branch made later at a History commit shows its chip without a reload', async () => {
  git(alpha, 'branch', 'hotfix', h.c1)
  await expect.poll(() => chipNames(row('c1'))).toEqual(['branch:hotfix'])
})

test('Every commit: feat\'s commits read "on feat"; main\'s own read no branch', async () => {
  await page.getByTestId('git-show-all').click()
  await expect(history()).toHaveAttribute('data-mode', 'all')
  await expect(row('f1').getByTestId('git-on-note')).toHaveText('on feat · ')
  await expect(row('f2').getByTestId('git-on-note')).toHaveText('on feat · ')
  for (const name of ['c1', 'c2', 'c3', 'c4', 'c5']) await expect(row(name).getByTestId('git-on-note')).toHaveCount(0)
  await expect(row('m').getByTestId('git-merged-note')).toHaveText('feat → main · ')
  await expect(history().getByTestId('git-ref-branch-feat')).toHaveCount(0)
  // Its commits are rows of their own: the merge has no chevron here.
  await expect(history().getByTestId(`git-merge-toggle-${h.m.slice(0, 7)}`)).toHaveCount(0)
  // No row has a chevron, and the text stays where it was with the chevron.
  await expect(history().locator('[data-testid^="git-merge-toggle-"]')).toHaveCount(0)
  expect(await textLeft('m')).toBe(textLeftFirstParent)
  expect(await textLeft('c1')).toBe(textLeftFirstParent)
  await shot('03-every-commit')
})

test('the commit tab names the branch: "main · via feat" for a merged commit, "main" for main\'s own', async () => {
  await row('f1').click()
  const f1 = page.locator(`[data-testid="commit-pane"][data-hash="${h.f1}"]`)
  await expect(f1.getByTestId('commit-branch')).toHaveText('main·via feat')
  await shot('04-commit-tab-via')
  await row('c4').click()
  await expect(page.locator(`[data-testid="commit-pane"][data-hash="${h.c4}"]`).getByTestId('commit-branch')).toHaveText('main')
  await page.getByTestId('git-show-all').click()
  await expect(history()).toHaveAttribute('data-mode', 'first-parent')
})

test('a narrow panel (200 px): chips stay whole, the subject ellipsizes, nothing overflows', async () => {
  await page.getByTestId('side-panel').evaluate((el) => (el as HTMLElement).style.setProperty('--filetree-w', '200px'))
  const whole = (chip: Locator): Promise<boolean> => chip.evaluate((el) => {
    const name = el.lastElementChild as HTMLElement
    return name.scrollWidth <= name.clientWidth
  })
  const subjectCut = (name: string): Promise<boolean> =>
    page.getByTestId(`git-commit-subject-${h[name].slice(0, 7)}`).first().evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(await whole(row('c3').getByTestId('git-ref-branch-spare'))).toBe(true)
  expect(await whole(row('c4').getByTestId('git-ref-remote-origin/spare'))).toBe(true)
  expect(await whole(row('c5').getByTestId('git-ref-tag-v1.1'))).toBe(true)
  // Next to a long branch name, the tag stays whole: the long name gives way.
  expect(await whole(row('c2').getByTestId('git-ref-tag-v1.0'))).toBe(true)
  const inside = await row('c2').evaluate((el) => {
    const tag = el.querySelector('[data-testid="git-ref-tag-v1.0"]')!.getBoundingClientRect()
    const refs = el.querySelector('[data-testid="git-refs"]')!.getBoundingClientRect()
    return tag.right <= refs.right + 0.5
  })
  expect(inside).toBe(true)
  expect(await subjectCut('c5')).toBe(true)
  expect(await row('c2').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  const body = page.getByTestId('git-panel-body')
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await shot('05-narrow-200')
  await page.getByTestId('side-panel').evaluate((el) => (el as HTMLElement).style.removeProperty('--filetree-w'))
})

test('Document History: the same chips, and "on feat" on a commit the merge brought in', async () => {
  await page.getByTestId(`project-${ALPHA}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', ALPHA)
  await page.evaluate(
    ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'raw' }),
    { p: ALPHA, f: 'Projects/alpha/notes.md' }
  )
  await expect(page.locator('[data-testid="editor-pane"][data-doc-path="Projects/alpha/notes.md"]')).toBeVisible()
  const panel = page.locator('[data-testid="doc-history"]:visible')
  await page.locator('[data-testid="doc-history-toggle"]:visible').click()
  await expect(panel).toBeVisible()
  const docRow = (name: string): Locator => panel.getByTestId(`history-row-commit-${h[name].slice(0, 7)}`)
  await expect(docRow('c5').getByTestId('git-ref-tag-v1.1')).toBeVisible()
  await expect(docRow('c5').getByTestId('git-on-note')).toHaveCount(0)
  await expect(docRow('c1').getByTestId('git-ref-branch-hotfix')).toBeVisible()

  await panel.getByTestId('history-show-all').click()
  await expect(docRow('f1').getByTestId('git-on-note')).toHaveText('on feat · ')
  await expect(docRow('f1').getByTestId('git-ref-branch-feat')).toHaveCount(0)
  await expect(docRow('c1').getByTestId('git-on-note')).toHaveCount(0)
  await shot('06-doc-history')
})
