// modules: core, projects, filetree, tabs, editor, terminal
// T-442 e2e — what is drawn behind the side areas: gradient, texture and see-through, each on or off, per
// theme. The editor and the terminal stay solid, the drawing stands on the window's bottom left corner at
// every size, a theme's preview shows the window's own, and all of it is there from the first frame.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { defaultBackground, type BackgroundLayer, type ThemeBackground } from '../src/shared/theme-backgrounds'
import { themeTokens, type ThemeId } from '../src/shared/themes'
import { launchAppPage, relaunchApp } from './fixtures/app'
import { pixelOf } from './fixtures/pixels'
import { readSettingsJson, readViewState, setTheme, setThemeBackground } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { waitForPrompt } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const README = 'Projects/alpha/README.md'

let fixture: Fixture
let app: ElectronApplication
let page: Page

const backdrop = (): Locator => page.locator('body > [data-testid="backdrop"]')

const layers = (strength: ThemeBackground['strength'], ...on: BackgroundLayer[]): ThemeBackground => ({
  gradient: on.includes('gradient'),
  texture: on.includes('texture'),
  seeThrough: on.includes('seeThrough'),
  strength
})

/** What the backdrop draws: the gradient, the texture, and how much of its own ground is left. */
function drawn(): Promise<{ gradient: boolean; texture: boolean; ground: string; page: string }> {
  return backdrop().evaluate((el) => {
    const shows = (layer: '::before' | '::after'): boolean => {
      const style = getComputedStyle(el, layer)
      return style.content !== 'none' && style.backgroundImage !== 'none' && Number(style.opacity) > 0
    }
    const ground = getComputedStyle(el).backgroundColor
    return {
      gradient: shows('::before'),
      texture: shows('::after'),
      ground: /\/ 0\.58\)$/.test(ground) ? 'clear' : ground.startsWith('rgb(') ? 'solid' : ground,
      page: getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)' ? 'clear' : 'solid'
    }
  })
}

const resize = (width: number, height: number): Promise<void> =>
  app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s.width, s.height), { width, height })

/** The colours down a line of the Projects panel, from the window's bottom up, where the panel is empty. */
async function lineFromBottom(ups: readonly number[]): Promise<string[]> {
  const png = await page.screenshot()
  const height = await page.evaluate(() => window.innerHeight)
  return Promise.all(ups.map((up) => pixelOf(page, png, 100, height - up)))
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  ;({ app, page } = await launchAppPage(fixture))
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  await expect(page.getByTestId(`tree-node-${README}`)).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('Diamond light has nothing behind it; each switch shows and hides its own layer', async () => {
  const none = { gradient: false, texture: false, ground: 'solid', page: 'solid' }
  await expect(page.locator('html')).toHaveAttribute('data-background', '')
  expect(await drawn()).toEqual(none)

  await setTheme(page, 'diamond-dark')
  await expect(page.locator('html')).toHaveAttribute('data-background', 'gradient texture')
  expect(await drawn()).toEqual({ ...none, gradient: true, texture: true })
  await setThemeBackground(page, 'diamond-dark', layers('subtle', 'texture'))
  expect(await drawn()).toEqual({ ...none, texture: true })
  await setThemeBackground(page, 'diamond-dark', layers('subtle', 'gradient'))
  expect(await drawn()).toEqual({ ...none, gradient: true })
  await setThemeBackground(page, 'diamond-dark', layers('subtle', 'seeThrough'))
  expect(await drawn()).toEqual({ ...none, ground: 'clear', page: 'clear' })
  // A test window is never see-through itself.
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase())).toBe(
    themeTokens('diamond-dark')['--bg']
  )
  await setThemeBackground(page, 'diamond-dark', layers('subtle'))
  expect(await drawn()).toEqual(none)
})

test('the drawing shows through every side area; the editor and the terminal are solid', async () => {
  await page.getByTestId(`tree-node-${README}`).dblclick()
  await expect(page.locator('.cm-editor:visible, .ProseMirror:visible').first()).toBeVisible()
  const spots = async (testId: string): Promise<{ x: number; y: number }> => {
    const box = (await page.getByTestId(testId).boundingBox())!
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height - 60) }
  }
  const strip = (await page.getByTestId('tabstrip').boundingBox())!
  const places = {
    title: { x: 300, y: 8 },
    projects: { x: 120, y: (await spots('project-columns')).y },
    icons: { x: (await page.getByTestId('strip-files').boundingBox())!.x + 2, y: (await spots('side-panel')).y },
    side: await spots('side-panel'),
    tabs: { x: Math.round(strip.x + strip.width / 2), y: Math.round(strip.y + 6) },
    main: { x: Math.round(strip.x + strip.width - 60), y: 500 }
  }
  const colours = async (): Promise<Record<keyof typeof places, string>> => {
    const png = await page.screenshot()
    const read = await Promise.all(Object.entries(places).map(async ([name, at]) => [name, await pixelOf(page, png, at.x, at.y)]))
    return Object.fromEntries(read) as Record<keyof typeof places, string>
  }
  await setTheme(page, 'neon-club')
  await setThemeBackground(page, 'neon-club', layers('stronger'))
  const plain = await colours()
  await setThemeBackground(page, 'neon-club', layers('stronger', 'gradient'))
  const lit = await colours()
  for (const area of ['title', 'projects', 'icons', 'side', 'tabs'] as const) expect(lit[area], area).not.toBe(plain[area])
  expect(lit.main).toBe(plain.main)
  await saveShot(SHOTS, page, 'neon-club-editor')

  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-terminal').click()
  const term = (await page.locator('[data-term-id]:visible').getAttribute('data-term-id'))!
  await waitForPrompt(page, term)
  expect((await colours()).main).toBe(plain.main)
  await setThemeBackground(page, 'neon-club', layers('stronger', 'seeThrough'))
  expect((await colours()).main).toBe(plain.main)
  await saveShot(SHOTS, page, 'neon-club-terminal')
})

test('the drawing stands on the bottom left corner: the same at two window sizes', async () => {
  await setTheme(page, 'emerald-dark')
  await setThemeBackground(page, 'emerald-dark', layers('stronger', 'gradient', 'texture'))
  const full = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  const ups = Array.from({ length: 60 }, (_, i) => 70 + i * 5)
  await resize(1100, 640)
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(640)
  const small = await lineFromBottom(ups)
  await saveShot(SHOTS, page, 'emerald-dark-small')
  await resize(full.width, full.height)
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBe(full.height)
  const large = await lineFromBottom(ups)
  await saveShot(SHOTS, page, 'emerald-dark-full')
  await setThemeBackground(page, 'emerald-dark', layers('stronger', 'gradient'))
  const withoutStones = await lineFromBottom(ups)
  await setThemeBackground(page, 'emerald-dark', layers('stronger', 'gradient', 'texture'))
  // A colour may round a step or two apart; a drawing that moved or grew is tens apart at a stone.
  const channels = (colours: string[]): number[] => colours.flatMap((c) => c.match(/\d+/g)!.map(Number))
  const apart = (a: string[], b: string[]): number => {
    const other = channels(b)
    return Math.max(...channels(a).map((v, i) => Math.abs(v - other[i]!)))
  }
  expect(apart(large, small)).toBeLessThanOrEqual(3)
  // The line does cross stones, so the comparison is of the drawing and not of the gradient alone.
  expect(apart(large, withoutStones)).toBeGreaterThan(20)
})

test('muted text corrects itself to the background; a theme keeps its own background', async () => {
  const muted = (): Promise<string> => page.evaluate(() => document.documentElement.style.getPropertyValue('--text-muted'))
  await setTheme(page, 'neon-club')
  await setThemeBackground(page, 'neon-club', layers('stronger'))
  const plain = await muted()
  expect(plain).toBe(themeTokens('neon-club', layers('stronger'))['--text-muted'])
  await setThemeBackground(page, 'neon-club', defaultBackground('neon-club'))
  expect(await muted()).toBe(themeTokens('neon-club')['--text-muted'])
  expect(await muted()).not.toBe(plain)

  await setTheme(page, 'paper')
  await expect(page.locator('html')).toHaveAttribute('data-background', 'gradient')
  await setTheme(page, 'emerald-dark')
  await expect(page.locator('html')).toHaveAttribute('data-background', 'gradient texture')
})

test('each preview shows its theme with its own background, whatever the window has', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-appearance').click()
  const layersOf = (theme: ThemeId): Promise<{ gradient: string; texture: string }> =>
    page.getByTestId(`theme-preview-${theme}`).evaluate((el) => {
      const own = el.querySelector(':scope > .backdrop')!
      return { gradient: getComputedStyle(own, '::before').content, texture: getComputedStyle(own, '::after').content }
    })
  expect(await layersOf('diamond-light')).toEqual({ gradient: 'none', texture: 'none' })
  expect(await layersOf('emerald-light')).toEqual({ gradient: '""', texture: 'none' })
  expect(await layersOf('emerald-dark')).toEqual({ gradient: '""', texture: '""' })
  expect(await layersOf('chalk')).toEqual({ gradient: 'none', texture: '""' })
  // The preview draws what the window draws.
  const image = (el: Element): string => getComputedStyle(el, '::after').backgroundImage
  expect(await page.getByTestId('theme-preview-emerald-dark').locator('.backdrop').evaluate(image)).toBe(await backdrop().evaluate(image))
  await saveShot(SHOTS, page, 'previews')
  await page.getByTestId('modal-close').click()
})

test("only what differs from the default is saved, on this Mac; it is there from the first frame after a restart", async () => {
  await expect
    .poll(async () => (await readViewState(fixture.workspaceRoot)).themeBackgrounds)
    .toEqual({ 'diamond-dark': layers('subtle'), 'emerald-dark': layers('stronger', 'gradient', 'texture') })
  expect(await readSettingsJson(fixture.workspaceRoot)).not.toHaveProperty('themeBackgrounds')

  ;({ app, page } = await relaunchApp(app, fixture))
  // The page while it is parsed, before any script of its own has run.
  await page.addInitScript(() => {
    new MutationObserver((_seen, observer) => {
      const el = document.querySelector('body > .backdrop')
      if (!el) return
      observer.disconnect()
      const root = document.documentElement
      sessionStorage.setItem('at-parse', `${root.dataset.background} ${root.style.getPropertyValue('--backdrop-texture').slice(0, 9)}`)
    }).observe(document, { childList: true, subtree: true })
  })
  await page.reload()
  await expect(page.getByTestId('app-shell')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('at-parse'))).toBe('gradient texture url("data')

  await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().resetAllThemeBackgrounds())
  await expect(page.locator('html')).toHaveAttribute('data-background', 'gradient')
  await expect.poll(async () => (await readViewState(fixture.workspaceRoot)).themeBackgrounds).toEqual({})
})
