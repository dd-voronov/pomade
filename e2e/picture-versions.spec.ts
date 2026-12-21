// modules: git, editor, tabs
// Pomade E-055 / T-379 e2e — versions of pictures: old and new side by side from the Git panel, History, a
// commit and a branch, zoomed and scrolled together; added and deleted pictures; a version in its own tab; an
// SVG's pictures and text; a renamed picture's history; a conflict's two cards; what an address of a version
// does not reach. Screenshots: POMADE_TEST_SHOTS=<folder>.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { commitAt, configRepo, git } from './fixtures/git-repos'
import { showGitPanel } from './fixtures/panels'
import { chart, png } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, resetTabs, tabsOf, type TabSnap } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'
const GREEN = [36, 87, 63]
const RED = [200, 40, 40]
const BLUE = [40, 80, 200]
const plain = (width: number, height: number, [r, g, b]: number[]): Buffer => png(width, height, () => [r, g, b, 255])
const svg = (width: number, color: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100"><rect width="${width}" height="100" fill="${color}"/></svg>\n`

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string
let beta: string
let first: string
let second: string

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const pane = (): Locator => vis('compare-pane')
const side = (which: 'left' | 'right'): Locator => pane().getByTestId(`compare-picture-${which}`)
const label = (which: 'left' | 'right'): Locator => pane().getByTestId(`compare-label-${which}`)
const picture = (of: Locator): Locator => of.getByTestId('picture')
const scroller = (which: 'left' | 'right'): Locator => side(which).getByTestId('picture-view')
const row = (id: string): Locator => vis('doc-history').getByTestId(`history-row-${id}`)

const active = async (): Promise<TabSnap> => {
  const id = await activeIdOf(page, alpha)
  return present((await tabsOf(page, alpha)).find((t) => t.id === id), 'the active tab')
}
/** The colour of the picture's own pixel at (x, y), once it is drawn. */
const pixel = (of: Locator, x: number, y: number): Promise<number[] | null> =>
  picture(of).evaluate(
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
const widths = async (): Promise<number[]> =>
  Promise.all((['left', 'right'] as const).map(async (s) => present(await picture(side(s)).boundingBox(), s).width))
/** Where a side is scrolled to, as a part (0…1) of the way in each direction. */
const place = (which: 'left' | 'right'): Promise<[number, number]> =>
  scroller(which).evaluate((el) => [
    el.scrollLeft / Math.max(1, el.scrollWidth - el.clientWidth),
    el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
  ])
const expectPlace = async (which: 'left' | 'right', x: number, y: number): Promise<void> => {
  await expect
    .poll(async () => {
      const at = await place(which)
      return Math.abs(at[0] - x) < 0.02 && Math.abs(at[1] - y) < 0.02
    }, `${which} at ${x}, ${y}`)
    .toBe(true)
}
const scrollTo = (which: 'left' | 'right', x: number, y: number): Promise<void> =>
  scroller(which).evaluate(
    (el, at) => el.scrollTo((el.scrollWidth - el.clientWidth) * at.x, (el.scrollHeight - el.clientHeight) * at.y),
    { x, y }
  )
const openChange = async (rel: string): Promise<void> => {
  await showGitPanel(page)
  await page.getByTestId(`git-change-${DIR}/${rel}`).click()
}
const openCommitFile = async (hash: string, rel: string): Promise<void> => {
  await showGitPanel(page)
  await page.getByTestId(`git-commit-${hash.slice(0, 7)}`).click()
  await vis('commit-pane').getByTestId(`commit-file-${rel}`).click()
  await expect(pane()).toHaveAttribute('data-path', `${DIR}/${rel}`)
}
const openHistoryOf = async (rel: string): Promise<void> => {
  await page.evaluate(({ p, path }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, path), { p: alpha, path: `${DIR}/${rel}` })
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${rel}`)
  await vis('doc-history-toggle').click()
  await expect(vis('doc-history')).toBeVisible()
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  beta = fixture.projects.beta
  const repo = abs('')
  await fs.mkdir(abs('shots'))
  await fs.writeFile(abs('shots/plan.png'), chart([140, 240, 330, 200, 280]))
  await fs.writeFile(abs('shots/resized.png'), plain(1600, 900, GREEN))
  await fs.writeFile(abs('shots/dropped.png'), plain(300, 200, RED))
  await fs.writeFile(abs('shots/trashed.png'), plain(300, 200, BLUE))
  await fs.writeFile(abs('shots/was.png'), plain(320, 200, GREEN))
  await fs.writeFile(abs('shots/lost.png'), plain(330, 200, RED))
  await fs.writeFile(abs('shots/logo.svg'), svg(200, '#c82828'))
  git(repo, 'init', '-q', '-b', 'main')
  configRepo(repo)
  git(repo, 'add', '-A')
  commitAt(repo, '2026-10-10T09:00:00', '-m', 'First pictures')
  first = git(repo, 'rev-parse', 'HEAD').trim()

  await fs.writeFile(abs('shots/plan.png'), chart([220, 380, 300, 470, 390, 560]))
  await fs.writeFile(abs('shots/resized.png'), plain(3200, 1800, BLUE))
  await fs.writeFile(abs('shots/added.png'), plain(300, 200, GREEN))
  await fs.writeFile(abs('shots/logo.svg'), svg(220, '#24573f'))
  // Main refuses to draw a version of this size; the content is empty bytes, so the repository stays small.
  await fs.writeFile(abs('shots/huge.png'), Buffer.alloc(33 * 1024 * 1024))
  git(repo, 'rm', '-q', 'shots/dropped.png')
  git(repo, 'mv', 'shots/was.png', 'shots/is.png')
  git(repo, 'add', '-A')
  commitAt(repo, '2026-10-12T09:00:00', '-m', 'Redraw the pictures')
  second = git(repo, 'rev-parse', 'HEAD').trim()
  git(repo, 'checkout', '-q', '-b', 'redraw')
  await fs.writeFile(abs('shots/plan.png'), plain(400, 300, RED))
  commitAt(repo, '2026-10-13T09:00:00', '-am', 'Red plan')
  git(repo, 'checkout', '-q', 'main')

  await fs.writeFile(abs('shots/plan.png'), chart([400, 500, 200, 100, 600, 300]))
  await fs.writeFile(abs('shots/logo.svg'), svg(240, '#2850c8'))
  await fs.writeFile(abs('shots/fresh.png'), plain(300, 200, BLUE))
  await fs.rm(abs('shots/trashed.png'))
  await fs.rename(abs('shots/lost.png'), abs('shots/found.png'))

  // beta: a merge stopped on a picture that both sides changed.
  const other = join(fixture.workspaceRoot, 'Projects/beta')
  git(other, 'init', '-q', '-b', 'main')
  configRepo(other)
  await fs.writeFile(join(other, 'map.png'), plain(600, 400, GREEN))
  git(other, 'add', '-A')
  commitAt(other, '2026-10-10T09:00:00', '-m', 'Map')
  git(other, 'checkout', '-q', '-b', 'trip')
  await fs.writeFile(join(other, 'map.png'), plain(600, 400, BLUE))
  commitAt(other, '2026-10-11T09:00:00', '-am', 'Blue map')
  git(other, 'checkout', '-q', 'main')
  await fs.writeFile(join(other, 'map.png'), plain(600, 400, RED))
  commitAt(other, '2026-10-12T09:00:00', '-am', 'Red map')
  expect(() => git(other, 'merge', '-q', 'trip')).toThrow()

  ;({ app, page } = await launchAppPage(fixture))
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

test('a changed picture in the Git panel: old and new side by side, zoomed and scrolled together', async () => {
  await openChange('shots/plan.png')
  await expect(pane()).toHaveAttribute('data-mode', 'version-current')
  await expect(label('left')).toContainText(`HEAD · ${second.slice(0, 7)} · Oct 12`)
  await expect(label('right')).toContainText('On disk now')
  for (const s of ['left', 'right'] as const) await expect(label(s).getByTestId('picture-facts')).toContainText('1600 × 900 · ')
  // The version chip is whole; the commit's subject is in its tooltip.
  const chip = pane().getByTestId('compare-chip-left')
  expect(await chip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expect(label('left')).not.toContainText('Redraw the pictures')
  // The first bar is 220 high in the commit and 400 on disk.
  await expect.poll(() => pixel(side('left'), 150, 500)).toEqual([255, 255, 255])
  await expect.poll(() => pixel(side('right'), 150, 500)).toEqual(GREEN)
  await expect(pane().locator('.cm-content')).toHaveCount(0)
  await expect(pane().getByTestId('compare-save')).toHaveCount(0)
  await expect(pane().getByTestId('compare-view')).toHaveCount(0)
  await saveShot(SHOTS, page, '01-git-panel')

  const fitted = await widths()
  expect(fitted[0]).toBeLessThan(1600)
  expect(fitted[1]).toBe(fitted[0])
  await vis('picture-zoom').click()
  await expect(vis('picture-zoom')).toHaveText('100%')
  expect(await widths()).toEqual([1600, 1600])
  await scrollTo('left', 0.25, 0.75)
  await expectPlace('right', 0.25, 0.75)
  await scrollTo('right', 1, 0)
  await expectPlace('left', 1, 0)
  await saveShot(SHOTS, page, '02-full-size')
  await picture(side('left')).dblclick()
  await expect(vis('picture-zoom')).toHaveText('Fit')
  expect(await widths()).toEqual(fitted)

  // A pinch on one side zooms both about the point under the pointer.
  const at = present(await picture(side('left')).boundingBox(), 'the old picture')
  const point = { clientX: at.x + at.width * 0.8, clientY: at.y + at.height * 0.3 }
  await scroller('left').dispatchEvent('wheel', { deltaY: -120, ctrlKey: true, ...point, bubbles: true, cancelable: true })
  await expect(vis('picture-zoom')).toHaveText(/%/)
  const now = present(await picture(side('left')).boundingBox(), 'the old picture')
  expect(now.width).toBeGreaterThan(fitted[0])
  expect(Math.abs((point.clientX - now.x) / now.width - 0.8)).toBeLessThan(0.01)
  const [x, y] = await place('left')
  expect(x).toBeGreaterThan(0.5)
  await expectPlace('right', x, y)

  // The keys are the comparison's: the application menu's items zoom it, Cmd+C copies a picture.
  await scroller('left').click()
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-zoom-reset')!.click())
  await expect(vis('picture-zoom')).toHaveText('Fit')
  await page.keyboard.press('Meta+c')
  await expect
    .poll(() => app.evaluate(({ nativeImage }) => {
      const copied = globalThis.__pomadeCopiedPicture
      return copied ? nativeImage.createFromBuffer(Buffer.from(copied)).getSize().width : 0
    }))
    .toBe(1600)
  await picture(side('left')).click({ button: 'right' })
  await expect(page.getByTestId('picture-menu').getByRole('menuitem')).toHaveText([/^Copy image/])
  await page.keyboard.press('Escape')
  await picture(side('right')).click({ button: 'right' })
  await expect(page.getByTestId('picture-menu').getByRole('menuitem')).toHaveText([/^Copy image/, 'Copy path', 'Reveal in Finder'])
  await page.keyboard.press('Escape')

  await pane().getByTestId('compare-open-editor').click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/shots/plan.png`)
  await openChange('shots/plan.png')
  await pane().getByTestId('compare-close').click()
  await expect(pane()).toHaveCount(0)
})

test('two sizes: one scale for both, and the same part of each on screen', async () => {
  await openCommitFile(second, 'shots/resized.png')
  await expect(label('left')).toContainText('1600 × 900')
  await expect(label('right')).toContainText('3200 × 1800')
  await expect.poll(async () => { const [a, b] = await widths(); return Math.abs(b - 2 * a) }).toBeLessThanOrEqual(2)
  await saveShot(SHOTS, page, '03-two-sizes')
  await vis('picture-zoom').click()
  await expect.poll(widths).toEqual([1600, 3200])
  await scrollTo('right', 0.3, 0.6)
  await expectPlace('left', 0.3, 0.6)
  await scrollTo('left', 0.9, 0.1)
  await expectPlace('right', 0.9, 0.1)
  await expectPlace('left', 0.9, 0.1)
})

test('added and deleted pictures show the one side they have: a commit, a branch, the Git panel', async () => {
  await openCommitFile(second, 'shots/added.png')
  await expect(label('left')).toContainText('not in this version')
  await expect(side('left').getByTestId('compare-no-picture')).toHaveText('No picture on this side')
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(GREEN)
  await saveShot(SHOTS, page, '04-added')
  await openCommitFile(second, 'shots/dropped.png')
  await expect.poll(() => pixel(side('left'), 5, 5)).toEqual(RED)
  await expect(side('right').getByTestId('compare-no-picture')).toBeVisible()

  await openChange('shots/fresh.png')
  await expect(side('left').getByTestId('compare-no-picture')).toBeVisible()
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(BLUE)

  await page.getByTestId(`git-change-${DIR}/shots/trashed.png`).click()
  const overlay = page.getByTestId('deleted-file-overlay')
  await expect(overlay.getByTestId('picture-facts')).toContainText('300 × 200')
  await expect.poll(() => pixel(overlay, 5, 5)).toEqual(BLUE)
  await saveShot(SHOTS, page, '05-deleted')
  await page.getByTestId('deleted-file-close').click()

  await page.evaluate(
    ({ p, repo }) =>
      window.__pomadeStores.useTabsStore.getState().openTab({ id: 'branch-1', projectId: p, kind: 'branch', repo, branch: 'redraw', title: 'redraw' }),
    { p: alpha, repo: DIR }
  )
  await vis('branch-pane').getByTestId(`branch-file-${DIR}/shots/plan.png`).click()
  await expect(label('right')).toContainText('400 × 300')
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(RED)
  await expect(label('left')).toContainText('1600 × 900')
})

test('History lists a picture’s commits; a version compares, and opens as a picture in its own tab', async () => {
  await openHistoryOf('shots/plan.png')
  await expect(row(`commit-${second.slice(0, 7)}`)).toBeVisible()
  await expect(row(`commit-${first.slice(0, 7)}`)).toBeVisible()
  // A picture that is no text has no Restore yet.
  await row(`commit-${first.slice(0, 7)}`).hover()
  await expect(vis('doc-history').locator('[data-testid^="history-restore-"]')).toHaveCount(0)
  await saveShot(SHOTS, page, '06-history')
  await row(`commit-${first.slice(0, 7)}`).click()
  await expect(label('left')).toContainText(first.slice(0, 7))
  await expect(label('right')).toContainText('On disk now')
  await expect.poll(() => pixel(side('left'), 150, 700)).toEqual(GREEN)
  await expect.poll(() => pixel(side('left'), 150, 600)).toEqual([255, 255, 255])

  // The chip's list changes the side in place.
  await pane().getByTestId('compare-chip-left').click()
  await page.getByTestId(`compare-version-commit-${second.slice(0, 7)}`).click()
  await expect(label('left')).toContainText(second.slice(0, 7))
  await expect.poll(() => pixel(side('left'), 150, 600)).toEqual(GREEN)

  await pane().getByTestId('compare-label-left-open').click()
  const version = vis('editor-pane')
  await expect(version).toHaveAttribute('data-version', second.slice(0, 7))
  await expect(version.getByTestId('picture-facts')).toContainText('1600 × 900')
  await expect.poll(() => pixel(version, 150, 600)).toEqual(GREEN)
  expect(await active()).toMatchObject({ kind: 'doc', title: `plan.png @ ${second.slice(0, 7)}` })
  await expect(version.getByTestId('doc-save')).toHaveCount(0)
  await saveShot(SHOTS, page, '07-version-tab')
  // It is no file of the folder, and nothing writes it over the picture.
  const before = await fs.readFile(abs('shots/plan.png'))
  await version.getByTestId('picture-view').click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Meta+s')
  await expectQuiet(async () => {
    expect((await active()).title).toBe(`plan.png @ ${second.slice(0, 7)}`)
    expect((await fs.readFile(abs('shots/plan.png'))).equals(before)).toBe(true)
  }, 500)
  // Cmd+Shift+H on it opens the picture's own History.
  await page.keyboard.press('Meta+Shift+KeyH')
  await expect(vis('doc-history')).toBeVisible()
  expect((await active()).title).toBe('plan.png')
})

test('a renamed picture finds its commits under the old name', async () => {
  // Renamed in a commit, then one git knows only as deleted and new.
  await openHistoryOf('shots/is.png')
  await expect(row(`commit-${first.slice(0, 7)}`)).toBeVisible()
  await openHistoryOf('shots/found.png')
  await expect(row(`commit-${first.slice(0, 7)}`)).toBeVisible()
  await expect(row('saved')).toContainText('renamed from lost.png')
  await row('saved').click()
  await expect(label('left')).toContainText('330 × 200')
  await expect.poll(() => pixel(side('left'), 5, 5)).toEqual(RED)
})

test('an SVG compares as pictures, with its text a button away; its version tab has both', async () => {
  await openChange('shots/logo.svg')
  await expect.poll(() => pixel(side('left'), 5, 5)).toEqual(GREEN)
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(BLUE)
  await expect(pane().getByTestId('compare-view')).toHaveText('Rendered')
  await saveShot(SHOTS, page, '08-svg')
  await pane().getByTestId('compare-view').click()
  await expect(pane().locator('.cm-merge-a .cm-content')).toContainText('#24573f')
  await expect(pane().getByTestId('compare-view')).toHaveText('Raw')
  await saveShot(SHOTS, page, '09-svg-text')

  // An edit of the text, made here, is what the pictures show at once.
  await pane().getByTestId('compare-take-old').click()
  await pane().getByTestId('compare-view').click()
  await expect(label('right')).toHaveAttribute('data-dirty', 'true')
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(GREEN)
  expect(await fs.readFile(abs('shots/logo.svg'), 'utf8')).toBe(svg(240, '#2850c8'))

  await pane().getByTestId('compare-label-left-open').click()
  const version = vis('editor-pane')
  await expect(version.getByTestId('picture-facts')).toContainText('220 × 100')
  await expect(version.getByTestId('doc-save')).toBeEnabled()
  await version.getByTestId('mode-toggle').click()
  await expect(version.locator('.cm-content')).toContainText('#24573f')
})

test('the picture on disk changes: the notice shows, and the comparison stays until Reload', async () => {
  await openChange('shots/fresh.png')
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(BLUE)
  await fs.writeFile(abs('shots/fresh.png'), plain(310, 200, RED))
  await expect(pane().getByTestId('editor-changed-outside')).toBeVisible()
  expect(await pixel(side('right'), 5, 5)).toEqual(BLUE)
  await pane().getByTestId('editor-reload').click()
  await expect.poll(() => pixel(side('right'), 5, 5)).toEqual(RED)
  await expect(pane().getByTestId('editor-changed-outside')).toHaveCount(0)
})

test('an address of a version reaches only that version; one over the limit says so', async () => {
  const loads = (src: string): Promise<boolean> =>
    page.evaluate(
      (src) =>
        new Promise<boolean>((done) => {
          const img = new Image()
          img.onload = () => done(true)
          img.onerror = () => done(false)
          img.src = src
        }),
      src
    )
  const good = await page.evaluate(async (ref) => {
    const found = await window.pomade.pictures.version(ref)
    return found.kind === 'picture' ? found.src : ''
  }, { kind: 'rev' as const, repo: DIR, rev: second, path: `${DIR}/shots/added.png` })
  expect(await loads(good)).toBe(true)
  const altered = (change: (url: URL, ref: Record<string, string>) => void): string => {
    const url = new URL(good)
    const ref = JSON.parse(url.searchParams.get('version')!) as Record<string, string>
    change(url, ref)
    url.searchParams.set('version', JSON.stringify(ref))
    return url.toString()
  }
  expect(await loads(altered(() => undefined)), 'unaltered').toBe(true)
  const refused: Record<string, string> = {
    'another key': good.replace(/\/\/[0-9a-f]+\//, `//${'0'.repeat(48)}/`),
    'another state': altered((url) => url.searchParams.set('v', first)),
    'a path outside the repository': altered((_, ref) => (ref.path = `${DIR}/../beta/map.png`)),
    'a folder that is no repository': altered((_, ref) => (ref.repo = 'Projects')),
    'a revision that is an option': altered((_, ref) => (ref.rev = '--all')),
    'a store there is not': altered((_, ref) => (ref.kind = 'constructor')),
    'a file that is no picture': altered((_, ref) => (ref.path = `${DIR}/README.md`))
  }
  for (const [what, src] of Object.entries(refused)) expect(await loads(src), what).toBe(false)

  await openCommitFile(second, 'shots/huge.png')
  await expect(side('right').getByTestId('compare-no-picture')).toHaveText('huge.png is larger than 32 MB.')
})

test('after a restart the version tab and the comparison are as they were', async () => {
  await openChange('shots/logo.svg')
  await pane().getByTestId('compare-view').click()
  await expect(pane().locator('.cm-merge-a .cm-content')).toBeVisible()
  await openHistoryOf('shots/plan.png')
  await row(`commit-${first.slice(0, 7)}`).click({ button: 'right' })
  const menu = page.getByTestId('history-menu')
  await expect(menu).not.toContainText('Restore')
  await menu.getByText('Open this version in a tab').click()
  await expect(vis('editor-pane')).toHaveAttribute('data-version', first.slice(0, 7))
  const compare = present((await tabsOf(page, alpha)).find((t) => t.kind === 'compare'), 'the comparison')

  ;({ app, page } = await relaunchApp(app, fixture))
  await page.getByTestId(`project-${alpha}`).click()
  const version = vis('editor-pane')
  await expect(version).toHaveAttribute('data-version', first.slice(0, 7))
  await expect.poll(() => pixel(version, 150, 700)).toEqual(GREEN)
  await expect.poll(() => pixel(version, 150, 600)).toEqual([255, 255, 255])
  await page.getByTestId(`tab-${compare.id}`).click()
  await expect(pane().locator('.cm-merge-a .cm-content')).toContainText('#24573f')
})

test('a picture in conflict: its two cards show both', async () => {
  await page.getByTestId(`project-${beta}`).click()
  await showGitPanel(page)
  await vis('git-op-bar-resolve').click()
  const theirs = vis('conflict-whole-theirs')
  const yours = vis('conflict-whole-yours')
  await expect.poll(() => pixel(theirs, 5, 5)).toEqual(RED)
  await expect.poll(() => pixel(yours, 5, 5)).toEqual(BLUE)
  await expect(theirs).toContainText('A picture (')
  await saveShot(SHOTS, page, '10-conflict')
  await yours.getByTestId('conflict-take-whole-yours').click()
  await vis('conflict-resolve').click()
  await expect(vis('conflict-none')).toBeVisible()
  const { workspaceRoot } = fixture
  expect((await fs.readFile(join(workspaceRoot, 'Projects/beta/map.png'))).equals(plain(600, 400, BLUE))).toBe(true)
})
