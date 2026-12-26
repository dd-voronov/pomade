// modules: git, editor, core
// Pomade E-055 / T-380 e2e — local versions of pictures: an untracked picture that another process writes over
// is in History and Restore brings back the same bytes, with no notice of Pomade's own write; Restore of a
// commit and under an earlier name; a refusal leaves the file alone; what is kept and what is not; the
// pictures' own space in Settings. Screenshots: POMADE_TEST_SHOTS=<folder>.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { LOCAL_HISTORY_CAP_CHOICES_MB, blobHash, capLabel } from '../src/shared/local-history'
import { recoveryFileName } from '../src/shared/recovery'
import { launchAppPage } from './fixtures/app'
import { commitAt, configRepo, git } from './fixtures/git-repos'
import { chart, png } from './fixtures/pictures'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { moveOnDisk, resetTabs } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'
const STORE = 'Apps/Pomade/dev/local-history'
const ENV = { POMADE_TEST_LOCAL_HISTORY_DEBOUNCE_MS: '150', POMADE_TEST_LOCAL_HISTORY_MAX_WAIT_MS: '2000' }
const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const GREEN = [36, 87, 63]
const RED = [200, 40, 40]
const BLUE = [40, 80, 200]
const plain = (width: number, [r, g, b]: number[]): Buffer => png(width, 200, () => [r, g, b, 255])
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string
let first: string

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const history = (): Locator => vis('doc-history')
const snapshotRows = (): Locator => history().locator('[data-testid^="history-row-"][data-kind="snapshot"]')
const toast = (text: string | RegExp): Locator => page.getByTestId('toast').filter({ hasText: text })
const shaOnDisk = async (rel: string): Promise<string> => sha(await fs.readFile(abs(rel)))
/** The hashes of a picture's local versions, newest first. */
const versions = (rel: string): Promise<string[]> =>
  page.evaluate(async (path) => (await window.pomade.localHistory.list(path)).map((v) => v.hash), `${DIR}/${rel}`)

/** Another process writes `bytes` over the picture. */
async function writtenByAnotherProcess(rel: string, bytes: Buffer): Promise<void> {
  const from = join(fixture.userDataDir, `new-${Date.now()}`)
  await fs.writeFile(from, bytes)
  execFileSync('/bin/sh', ['-c', 'cat "$1" > "$2"', 'sh', from, abs(rel)])
}

const pixel = (of: Locator, x = 5, y = 5): Promise<number[] | null> =>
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

async function open(rel: string): Promise<void> {
  await page.evaluate(({ p, path }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, path), { p: alpha, path: `${DIR}/${rel}` })
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${rel}`)
}
async function openWithHistory(rel: string): Promise<void> {
  await open(rel)
  await vis('doc-history-toggle').click()
  await expect(history()).toBeVisible()
}
async function restore(row: Locator): Promise<void> {
  await row.hover()
  await row.locator('[data-testid^="history-restore-"]').click()
}

interface Seeded {
  path: string
  ageDays: number
  sizeMb: number
}
/** Versions that claim a size: the content itself is tiny. */
async function seed(dir: string, ext: string, hashOf: (content: string) => string, all: readonly Seeded[]): Promise<void> {
  await fs.mkdir(join(dir, 'blobs'), { recursive: true })
  await fs.mkdir(join(dir, 'paths'), { recursive: true })
  for (const { path, ageDays, sizeMb } of all) {
    const hash = hashOf(path)
    await fs.writeFile(join(dir, 'blobs', `${hash}${ext}`), path)
    const entries = [{ at: Date.now() - ageDays * DAY, hash, size: sizeMb * MB, origin: 'disk' }]
    await fs.writeFile(join(dir, 'paths', recoveryFileName(path)), JSON.stringify({ path, entries }))
  }
}
const TEXTS: Seeded[] = [5, 4, 3, 2].map((ageDays) => ({ path: `Projects/beta/t${ageDays}.md`, ageDays, sizeMb: 25 }))
const PICTURES: Seeded[] = [6, 5, 4, 3].map((ageDays) => ({ path: `Projects/beta/p${ageDays}.png`, ageDays, sizeMb: 25 }))
const kept = async (all: readonly Seeded[]): Promise<string[]> => {
  const paths = all.map((v) => v.path)
  return page.evaluate(async (paths) => {
    const lists = await Promise.all(paths.map((p) => window.pomade.localHistory.list(p)))
    return paths.filter((_, i) => lists[i].length > 0)
  }, paths)
}
const paths = (all: readonly Seeded[]): string[] => all.map((v) => v.path)

const CHART = chart([140, 240, 330, 200, 280])
const CHART_NEW = chart([400, 500, 200, 100, 600, 300])

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  const repo = abs('')
  await fs.mkdir(abs('shots'))
  await fs.writeFile(abs('.gitignore'), 'out/\n')
  await fs.writeFile(abs('shots/committed.png'), plain(300, GREEN))
  git(repo, 'init', '-q', '-b', 'main')
  configRepo(repo)
  git(repo, 'add', '-A')
  commitAt(repo, '2026-10-10T09:00:00', '-m', 'First pictures')
  first = git(repo, 'rev-parse', 'HEAD').trim()
  await fs.writeFile(abs('shots/committed.png'), plain(310, BLUE))
  commitAt(repo, '2026-10-11T09:00:00', '-am', 'Blue')
  // Never committed, and there before Pomade runs.
  await fs.writeFile(abs('shots/chart.png'), CHART)
  await fs.writeFile(abs('shots/huge.png'), plain(300, GREEN))
  await seed(join(fixture.workspaceRoot, STORE), '.txt', blobHash, TEXTS)
  await seed(join(fixture.workspaceRoot, STORE, 'pictures'), '.bin', (c) => sha(Buffer.from(c)), PICTURES)
  ;({ app, page } = await launchAppPage(fixture, ENV))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', alpha)
})

test.beforeEach(async () => {
  await resetTabs(page, alpha)
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('an untracked picture written over by another process: Restore brings back the same bytes', async () => {
  const rel = 'shots/chart.png'
  await openWithHistory(rel)
  const pane = vis('editor-pane')
  // The first bar is 140 high; the new one is 400.
  await expect.poll(() => pixel(pane, 150, 600)).toEqual([255, 255, 255])
  await expect.poll(() => versions(rel)).toEqual([sha(CHART)])

  await writtenByAnotherProcess(rel, CHART_NEW)
  expect(await shaOnDisk(rel)).toBe(sha(CHART_NEW))
  await expect(pane.getByTestId('editor-changed-outside')).toBeVisible()
  await expect.poll(() => versions(rel)).toEqual([sha(CHART_NEW), sha(CHART)])
  // The new one is the Saved row; the one it replaced is a local version.
  await expect(snapshotRows()).toHaveCount(1)
  await expect(snapshotRows()).toContainText('local version · ')
  await expect(history().getByTestId('history-meta-saved')).toHaveText('new file · not committed')
  await snapshotRows().hover()
  await saveShot(SHOTS, page, '01-history')

  // Side by side, drawn from the store.
  await snapshotRows().click()
  const compare = vis('compare-pane')
  await expect.poll(() => pixel(compare.getByTestId('compare-picture-left'), 150, 600)).toEqual([255, 255, 255])
  await expect.poll(() => pixel(compare.getByTestId('compare-picture-right'), 150, 600)).toEqual(GREEN)
  // The label gives way with an ellipsis; its chevron stays in the chip.
  const chip = compare.getByTestId('compare-chip-left')
  const [chipBox, chevronBox] = [await chip.boundingBox(), await chip.locator('svg').boundingBox()]
  expect(chevronBox!.x + chevronBox!.width).toBeLessThanOrEqual(chipBox!.x + chipBox!.width)
  await saveShot(SHOTS, page, '02-compare')
  await open(rel)

  await restore(snapshotRows())
  await expect(toast(/^Restored “.*”\. The picture it replaced is in Local versions\./)).toBeVisible()
  expect(await shaOnDisk(rel)).toBe(sha(CHART))
  await expect.poll(() => pixel(pane, 150, 600)).toEqual([255, 255, 255])
  await expect.poll(() => versions(rel)).toEqual([sha(CHART), sha(CHART_NEW), sha(CHART)])
  await expectQuiet(async () => {
    await expect(pane.getByTestId('editor-changed-outside')).toHaveCount(0, { timeout: 1 })
  }, 1000)
  await saveShot(SHOTS, page, '03-restored')

  // The comparison that was open shows it too, without a notice.
  await page.evaluate((p) => {
    const tabs = window.__pomadeStores.useTabsStore.getState()
    tabs.setActive(p, tabs.tabsFor(p).find((t) => t.kind === 'compare')!.id)
  }, alpha)
  await expect.poll(() => pixel(compare.getByTestId('compare-picture-right'), 150, 600)).toEqual([255, 255, 255])
  await expect(compare.getByTestId('editor-changed-outside')).toHaveCount(0)

  // And back again: what was replaced is a version like any other.
  await open(rel)
  await restore(snapshotRows().first())
  await expect.poll(() => shaOnDisk(rel)).toBe(sha(CHART_NEW))
  await expect.poll(() => pixel(pane, 150, 600)).toEqual(GREEN)
  // Another writer is still told of.
  await writtenByAnotherProcess(rel, plain(300, RED))
  await expect(pane.getByTestId('editor-changed-outside')).toBeVisible()
})

test('Restore of a commit keeps the picture on disk first, committed or not', async () => {
  const rel = 'shots/committed.png'
  await openWithHistory(rel)
  // Git has it: opening it keeps no copy.
  await expectQuiet(async () => expect(await versions(rel)).toEqual([]), 700)
  await writtenByAnotherProcess(rel, plain(320, RED))
  await expect.poll(() => versions(rel)).toEqual([sha(plain(320, RED))])
  await restore(history().getByTestId(`history-row-commit-${first.slice(0, 7)}`))
  await expect.poll(() => shaOnDisk(rel)).toBe(sha(plain(300, GREEN)))
  await expect.poll(() => pixel(vis('editor-pane'))).toEqual(GREEN)
  await expect.poll(() => versions(rel)).toEqual([sha(plain(300, GREEN)), sha(plain(320, RED))])
  // By the menu, on the version it already is.
  await history().getByTestId(`history-row-commit-${first.slice(0, 7)}`).click({ button: 'right' })
  await page.getByTestId('history-menu-restore').click()
  await expect(toast('The picture is already this version.')).toBeVisible()
  expect(await versions(rel)).toHaveLength(2)
})

test('a version from before a rename goes back under its earlier name', async () => {
  await writtenByAnotherProcess('shots/draft.png', plain(300, GREEN))
  await expect.poll(() => versions('shots/draft.png')).toHaveLength(1)
  await moveOnDisk(page, `${DIR}/shots/draft.png`, `${DIR}/shots/final.png`)
  await expect.poll(() => versions('shots/final.png')).toHaveLength(2)
  await writtenByAnotherProcess('shots/final.png', plain(300, BLUE))
  await expect.poll(() => versions('shots/final.png')).toHaveLength(3)
  await openWithHistory('shots/final.png')
  await expect(snapshotRows()).toHaveCount(2)
  await expect(snapshotRows().first()).toContainText('same picture — only the name changed')
  await restore(snapshotRows().last())
  await expect(page.getByTestId('restore-under-text')).toContainText('under its earlier name draft.png?')
  await saveShot(SHOTS, page, '04-rename-back')
  await page.getByTestId('restore-under-ok').click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/shots/draft.png`)
  expect(await shaOnDisk('shots/draft.png')).toBe(sha(plain(300, GREEN)))
  await expect(fs.access(abs('shots/final.png'))).rejects.toThrow()
  await expect.poll(() => versions('shots/draft.png')).toContain(sha(plain(300, BLUE)))
})

test('a picture too large to keep is not replaced', async () => {
  const rel = 'shots/huge.png'
  await openWithHistory(rel)
  await expect.poll(() => versions(rel)).toHaveLength(1)
  await fs.writeFile(abs(rel), Buffer.alloc(33 * MB))
  await expect(vis('editor-pane').getByTestId('editor-changed-outside')).toBeVisible()
  await restore(snapshotRows())
  await expect(toast('huge.png on disk is larger than 32 MB')).toBeVisible()
  await saveShot(SHOTS, page, '05-refused')
  expect((await fs.stat(abs(rel))).size).toBe(33 * MB)
  expect(await versions(rel)).toHaveLength(1)
})

test('a picture that is not open is kept as a text is: not an ignored one, not in node_modules', async () => {
  await fs.mkdir(abs('out'))
  await fs.mkdir(abs('node_modules/pkg'), { recursive: true })
  for (const rel of ['out/a.png', 'node_modules/pkg/a.png']) await writtenByAnotherProcess(rel, plain(300, RED))
  await writtenByAnotherProcess('shots/other.png', plain(300, GREEN))
  await expect.poll(() => versions('shots/other.png')).toHaveLength(1)
  await writtenByAnotherProcess('shots/other.png', plain(300, BLUE))
  await expect.poll(() => versions('shots/other.png')).toEqual([sha(plain(300, BLUE)), sha(plain(300, GREEN))])
  expect(await versions('out/a.png')).toEqual([])
  expect(await versions('node_modules/pkg/a.png')).toEqual([])
  // The bytes never cross IPC.
  const read = await page.evaluate(async (path) => {
    const [v] = await window.pomade.localHistory.list(path)
    return window.pomade.localHistory.read(path, v.id)
  }, `${DIR}/shots/other.png`)
  expect(read).toBeNull()
})

test('pictures and texts have a space each: lowering one removes only that kind', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-localhistory').click()
  await page.getByTestId('lh-purge').scrollIntoViewIfNeeded()
  const texts = page.getByTestId('setting-lh-cap')
  const pictures = page.getByTestId('setting-lh-pictures-cap')
  await expect(pictures).toHaveValue('256')
  for (const select of [texts, pictures]) await expect(select.locator('option')).toHaveText(LOCAL_HISTORY_CAP_CHOICES_MB.map(capLabel))
  await expect(page.getByTestId('lh-usage')).toContainText('Now: 100.0 MB.')
  await expect(page.getByTestId('lh-pictures-usage')).toContainText('Now: 100.')
  await saveShot(SHOTS, page.getByTestId('settings-local-history'), '06-settings')

  await pictures.selectOption('64')
  const dialog = page.getByTestId('confirm-dialog')
  await expect(dialog).toContainText('Lower the space for pictures to 64 MB?')
  await expect(dialog).toContainText('2 versions, 50.0 MB will be deleted now — the oldest local versions of pictures')
  await saveShot(SHOTS, page, '07-confirm')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(pictures).toHaveValue('256')
  expect(await kept(PICTURES)).toEqual(paths(PICTURES))
  await pictures.selectOption('64')
  await page.getByTestId('confirm-ok').click()
  await expect.poll(() => kept(PICTURES)).toEqual(paths(PICTURES).slice(2))
  expect(await kept(TEXTS)).toEqual(paths(TEXTS))
  expect((await readSettingsJson(fixture.workspaceRoot))['localHistoryPicturesCapMb']).toBe(64)

  await texts.selectOption('64')
  await expect(dialog).toContainText('Lower the space to 64 MB?')
  await page.getByTestId('confirm-ok').click()
  await expect.poll(() => kept(TEXTS)).toEqual(paths(TEXTS).slice(2))
  expect(await kept(PICTURES)).toEqual(paths(PICTURES).slice(2))

  // Delete versions now takes both kinds of local version.
  await page.getByTestId('lh-purge-age').selectOption('2')
  await expect(page.getByTestId('lh-purge-preview')).toContainText('4 versions, 100.0 MB')
})
