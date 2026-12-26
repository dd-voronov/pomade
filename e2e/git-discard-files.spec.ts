// modules: git, editor, core
// Pomade E-055 / T-204 e2e — Discard keeps byte-exact copies of files that are no text: a changed picture, a
// 5 MB log and a text that is not UTF-8 go, and come back with the same SHA-256, by Restore file or from the
// picture's History; a file that is there is never replaced; Settings counts and deletes the copies.
// Screenshots: POMADE_TEST_SHOTS=<folder>.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { commitAt, configRepo, git } from './fixtures/git-repos'
import { showGitPanel } from './fixtures/panels'
import { chart } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { resetTabs } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'
const MB = 1024 * 1024
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

const OLD = chart([140, 240, 330, 200, 280])
const EDITED = chart([400, 500, 200, 100, 600, 300])
const DRAFT = chart([300, 300, 300])
const LOG = Buffer.alloc(5 * MB, '12:00:00 worker 3 finished a job\n')
const LATIN_OLD = Buffer.from('caf\xe9\r\n', 'latin1')
const LATIN = Buffer.from('caf\xe9 cr\xe8me br\xfbl\xe9e\r\n', 'latin1')

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const shaOnDisk = (rel: string): Promise<string | null> => fs.readFile(abs(rel)).then(sha, () => null)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const view = (): Locator => page.getByTestId('git-repo-view')
const dialog = (): Locator => page.getByTestId('git-op-dialog')
const discarded = (rel: string): Locator => view().getByTestId(`git-discarded-${DIR}/${rel}`)
const toast = (text: string | RegExp): Locator => page.getByTestId('toast').filter({ hasText: text })
const history = (): Locator => vis('doc-history')
const discardedVersions = (): Locator => history().locator('[data-testid^="history-row-"][data-kind="discarded"]')

/** The height of white above the first bar tells the charts apart. */
const pixel = (of: Locator, x: number, y: number): Promise<number[] | null> =>
  of.getByTestId('picture').evaluate(
    (el, at) => {
      const img = el as HTMLImageElement
      if (!img.complete || img.naturalWidth === 0) return null
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(img, 0, 0)
      return [...context.getImageData(at.x, at.y, 1, 1).data].slice(0, 3)
    },
    { x, y }
  )

async function launch(): Promise<void> {
  ;({ app, page } = await launchAppPage(fixture))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', alpha)
  await showGitPanel(page)
}
async function changes(n: number): Promise<void> {
  if (n === 0) await expect(view().getByTestId('git-changes-empty')).toBeVisible()
  else await expect(view().getByTestId('git-changes-count')).toHaveText(String(n))
}
async function openDiscard(rel?: string): Promise<void> {
  if (rel === undefined) {
    await view().getByTestId('git-repo-menu').click()
    await page.getByTestId('git-menu-discard-all').click()
  } else {
    await view().getByTestId(`git-change-${DIR}/${rel}`).hover()
    await view().getByTestId(`git-discard-${DIR}/${rel}`).click()
  }
  await expect(dialog().getByTestId('git-op-preview')).toBeVisible()
}
async function discard(rel?: string): Promise<void> {
  await openDiscard(rel)
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog()).toHaveCount(0)
}
async function restoreFile(rel: string): Promise<void> {
  await discarded(rel).hover()
  await view().getByTestId(`git-discarded-restore-${DIR}/${rel}`).click()
}
async function clearToasts(): Promise<void> {
  for (const t of await page.getByTestId('toast').all()) await t.click({ timeout: 500 }).catch(() => undefined)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  const repo = abs('')
  await fs.mkdir(abs('shots'))
  await fs.writeFile(abs('shots/photo.png'), OLD)
  await fs.writeFile(abs('menu.txt'), LATIN_OLD)
  git(repo, 'init', '-q', '-b', 'main')
  configRepo(repo)
  git(repo, 'add', '-A')
  commitAt(repo, '2026-10-10T09:00:00', '-m', 'First')
  await launch()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('a changed picture, a 5 MB log and a text that is not UTF-8 are discarded; a file over the bound stays', async () => {
  await fs.writeFile(abs('shots/photo.png'), EDITED)
  await fs.writeFile(abs('app.log'), LOG)
  await fs.writeFile(abs('menu.txt'), LATIN)
  await fs.writeFile(abs('film.mov'), '')
  await fs.truncate(abs('film.mov'), 101 * MB)
  await changes(4)
  await openDiscard()
  await expect(dialog().getByTestId('git-op-preview')).toHaveText(
    'This will discard the changes to 3 files. What they hold now is kept for 7 days under Discarded.'
  )
  await expect(dialog().getByTestId(`git-op-file-${DIR}/app.log`)).toHaveText('app.log — new, deleted')
  await expect(dialog().getByTestId(`git-op-file-${DIR}/shots/photo.png`)).toHaveText('photo.png — back to the last commit')
  await expect(dialog().getByTestId(`git-op-skipped-${DIR}/film.mov`)).toHaveText('film.mov — stays: over 100 MB, too big to keep a copy of')
  await expect(dialog().getByTestId('git-op-bounds')).toHaveText('Pomade keeps up to 100 MB a file, 500 MB a discard, 1 GB in all.')
  await saveShot(SHOTS, page, '01-preview')
  await dialog().getByTestId('git-op-run').click()
  await expect(toast('Discarded 3 files — kept for 7 days under Discarded. 1 file was left as it is.')).toBeVisible()
  expect(await shaOnDisk('shots/photo.png')).toBe(sha(OLD))
  expect(await shaOnDisk('menu.txt')).toBe(sha(LATIN_OLD))
  expect(await shaOnDisk('app.log')).toBeNull()
  expect((await fs.stat(abs('film.mov'))).size).toBe(101 * MB)
  await fs.rm(abs('film.mov'))
  await changes(0)
  for (const rel of ['shots/photo.png', 'app.log', 'menu.txt']) await expect(discarded(rel)).toBeVisible()
})

test('Restore file writes the same bytes back, after a restart too, and never over a file', async () => {
  await app.close()
  await launch()
  await clearToasts()
  await discarded('app.log').hover()
  await saveShot(SHOTS, page, '02-discarded')
  // Document history cannot show a log of this size: the row opens nothing.
  await discarded('app.log').click()
  await expect(vis('editor-pane')).toHaveCount(0)
  await restoreFile('app.log')
  await expect(toast('Restored app.log.')).toBeVisible()
  expect(await shaOnDisk('app.log')).toBe(sha(LOG))
  await expect(discarded('app.log')).toHaveCount(0)

  // The committed text is there.
  await restoreFile('menu.txt')
  await expect(discarded('menu.txt')).toContainText('menu.txt is there now and stays as it is. Restore the discarded one beside it, as menu (discarded).txt?')
  await clearToasts()
  await saveShot(SHOTS, page, '03-taken')
  await view().getByTestId('git-discarded-restore-beside').click()
  await expect.poll(() => shaOnDisk('menu (discarded).txt')).toBe(sha(LATIN))
  expect(await shaOnDisk('menu.txt')).toBe(sha(LATIN_OLD))
  await fs.rm(abs('menu (discarded).txt'))
  await fs.rm(abs('menu.txt'))
  await changes(2)
  await restoreFile('menu.txt')
  await expect.poll(() => shaOnDisk('menu.txt')).toBe(sha(LATIN))
  await expect(discarded('menu.txt')).toHaveCount(0)
})

test('a discarded picture is in its History: it opens, compares and restores, and what it replaces is kept', async () => {
  await discarded('shots/photo.png').click()
  const pane = vis('editor-pane')
  await expect(pane).toHaveAttribute('data-doc-path', `${DIR}/shots/photo.png`)
  await expect.poll(() => pixel(pane, 150, 600)).toEqual([255, 255, 255])
  await expect(discardedVersions()).toHaveCount(1)
  await expect(discardedVersions()).toContainText('Discarded change')
  await discardedVersions().hover()
  await clearToasts()
  await saveShot(SHOTS, page, '04-history')

  await discardedVersions().click()
  const compare = vis('compare-pane')
  await expect.poll(() => pixel(compare.getByTestId('compare-picture-left'), 150, 600)).toEqual([36, 87, 63])
  await expect.poll(() => pixel(compare.getByTestId('compare-picture-right'), 150, 600)).toEqual([255, 255, 255])
  await saveShot(SHOTS, page, '05-compare')

  await resetTabs(page, alpha)
  await discarded('shots/photo.png').click()
  await discardedVersions().click({ button: 'right' })
  await page.getByTestId('history-menu-open-tab').click()
  await expect.poll(() => pixel(vis('editor-pane'), 150, 600)).toEqual([36, 87, 63])

  await resetTabs(page, alpha)
  await discarded('shots/photo.png').click()
  await discardedVersions().hover()
  await discardedVersions().locator('[data-testid^="history-restore-"]').click()
  await expect(toast(/^Restored “Discarded change · .*”\. The picture it replaced is in Local versions\./)).toBeVisible()
  expect(await shaOnDisk('shots/photo.png')).toBe(sha(EDITED))
  await expect.poll(() => pixel(vis('editor-pane'), 150, 600)).toEqual([36, 87, 63])
  await expect(discarded('shots/photo.png')).toHaveCount(0)
  const kept = await page.evaluate(async (path) => (await window.pomade.localHistory.list(path)).map((v) => v.hash), `${DIR}/shots/photo.png`)
  expect(kept).toContain(sha(OLD))
})

test('a new picture whose folder went with it comes back from its History', async () => {
  await resetTabs(page, alpha)
  await fs.mkdir(abs('drafts'))
  await fs.writeFile(abs('drafts/idea.png'), DRAFT)
  await expect(view().getByTestId(`git-change-${DIR}/drafts`)).toBeVisible()
  await discard('drafts')
  await expect.poll(() => fs.access(abs('drafts')).then(() => true, () => false)).toBe(false)
  await discarded('drafts/idea.png').click()
  await expect(discardedVersions()).toHaveCount(1)
  await clearToasts()
  await saveShot(SHOTS, page, '06-gone')
  await discardedVersions().hover()
  await discardedVersions().locator('[data-testid^="history-restore-"]').click()
  await expect.poll(() => shaOnDisk('drafts/idea.png')).toBe(sha(DRAFT))
  // Nothing was there: nothing is said to be replaced.
  await expect(toast(/^Restored “Discarded change · [^”]*”\.$/)).toBeVisible()
  await expect(vis('editor-pane').getByTestId('picture')).toBeVisible()
  await expect(discarded('drafts/idea.png')).toHaveCount(0)
})

test('several kept copies of one file: a menu names them', async () => {
  await resetTabs(page, alpha)
  await fs.writeFile(abs('app.log'), Buffer.concat([LOG, LOG]))
  await expect(view().getByTestId(`git-change-${DIR}/app.log`)).toBeVisible()
  await discard('app.log')
  await restoreFile('app.log')
  const menu = page.getByTestId('git-discarded-copies')
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  await expect(menu.getByRole('menuitem').first()).toContainText('10.0 MB')
  await saveShot(SHOTS, page, '07-copies')
  await menu.getByRole('menuitem').last().click()
  await expect.poll(() => shaOnDisk('app.log')).toBe(sha(LOG))
  await expect(discarded('app.log')).toHaveCount(0)
})

test('Delete versions now counts the copies under Discarded, and deletes them', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-localhistory').click()
  await page.getByTestId('lh-purge').scrollIntoViewIfNeeded()
  await page.getByTestId('lh-purge-group').selectOption('discarded')
  // The photo, the log twice, the menu and the idea.
  await expect(page.getByTestId('lh-purge-preview')).toContainText('5 versions, 15.')
  await expect(page.getByTestId('settings-local-history')).toContainText('with the copies of pictures, other binary files and large files')
  await saveShot(SHOTS, page.getByTestId('settings-local-history'), '08-settings')
  await page.getByTestId('lh-purge').click()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByTestId('lh-purge-preview')).toHaveText('Nothing to delete')
  await expect.poll(() => fs.readdir(join(fixture.userDataDir, 'recovery/discarded'))).toEqual([])
  expect(await shaOnDisk('app.log')).toBe(sha(LOG))
})
