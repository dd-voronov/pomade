// modules: core
// T-444 e2e — themes take turns (Settings ▸ Appearance ▸ Rotate). Off until Apply; leaving the page any other
// way changes nothing; Remove ends it. The next theme comes on its day at the first moment Pomade is in use:
// at start before the first frame, when the window gets the focus, and never while it is away. When and which
// is `theme-rotation.unit.test.ts`'s; here a turn is over because it started long ago.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { defaultBackground, type ThemeBackground } from '../src/shared/theme-backgrounds'
import { DEFAULT_THEME_ROTATION, localDay, type ThemeRotation } from '../src/shared/theme-rotation'
import { THEMES, themeTokens } from '../src/shared/themes'
import { launchAppPage, relaunchApp } from './fixtures/app'
import { readSettingsJson, readViewState, setTheme, setThemeBackground, viewStatePath } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const LONG_AGO = '2020-01-01'
/** No theme that takes its turn here has it by default. */
const TEXTURE_ALONE: ThemeBackground = { ...defaultBackground('emerald-light'), gradient: false, texture: true }

let fixture: Fixture
let app: ElectronApplication
let page: Page

const html = (): Locator => page.locator('html')
const nextLine = (): Locator => page.getByTestId('rotate-next')
const saved = async (): Promise<ThemeRotation> => (await readViewState(fixture.workspaceRoot)).themeRotation as ThemeRotation

async function openAppearance(): Promise<void> {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-appearance').click()
  await expect(page.getByTestId('theme-rotate')).toBeVisible()
}

async function openRotate(): Promise<void> {
  await openAppearance()
  await page.getByTestId('theme-rotate').click()
  await expect(page.getByTestId('rotate-apply')).toBeVisible()
}

/** The turn that runs started long ago; the window has not looked at the clock since. */
const endTurn = (): Promise<unknown> =>
  page.evaluate(async (since) => {
    const { themeRotation } = await window.pomade.app.getSettings()
    return window.pomade.app.setSettings({ themeRotation: { ...themeRotation, since } })
  }, LONG_AGO)

const sendWindow = (event: 'focus' | 'blur'): Promise<void> =>
  app.evaluate(({ BrowserWindow }, e) => void BrowserWindow.getAllWindows()[0]!.emit(e), event)

/** `days` from today as the page writes a day. */
const written = (days: number): string => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  ;({ app, page } = await launchAppPage(fixture))
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('Rotate opens filled in, says what comes next, and changes nothing until Apply', async () => {
  await openAppearance()
  await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate…')
  await saveShot(SHOTS, page, 'picker-off-diamond-light')
  await page.getByTestId('settings-content-appearance').evaluate((el) => el.scrollTo(0, 200))
  await page.getByTestId('theme-rotate').click()

  expect(await page.getByTestId('settings-content-appearance').evaluate((el) => el.scrollTop)).toBe(0)
  await expect(page.locator('[data-testid="rotate-every"] [aria-pressed="true"]')).toHaveText('Every 2 weeks')
  await expect(page.locator('[data-testid="rotate-order"] [aria-pressed="true"]')).toHaveText('As listed')
  await expect(page.locator('[data-testid^="rotate-theme-"][aria-pressed="true"]')).toHaveCount(THEMES.length)
  await expect(nextLine()).toHaveText(`14 themes take turns. Next: Diamond dark, on ${written(14)}.`)
  await expect(page.getByTestId('rotate-remove')).toHaveCount(0)
  await saveShot(SHOTS, page, 'rotate-off-diamond-light')

  await page.getByTestId('rotate-every-day').click()
  await page.getByTestId('rotate-pick-dark').click()
  await page.getByTestId('rotate-theme-diamond-dark').click()
  await expect(nextLine()).toHaveText(`6 themes take turns. Next: Emerald dark, on ${written(1)}.`)
  await page.getByTestId('rotate-order-random').click()
  await expect(nextLine()).toHaveText(`6 themes take turns. Next: a random one of 6, on ${written(1)}.`)
  await page.getByTestId('rotate-theme-diamond-light').click()
  await expect(nextLine()).toHaveText(`7 themes take turns. Next: a random one of the other 6, on ${written(1)}.`)

  // Left by its own way back, by another section and by closing Settings.
  for (const way of [['appearance-back', 'modal-close'], ['settings-nav-general', 'modal-close'], ['modal-close']]) {
    for (const button of way) await page.getByTestId(button).click()
    await openAppearance()
    await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate…')
    await page.getByTestId('theme-rotate').click()
    await expect(nextLine()).toContainText('14 themes take turns.')
    await page.getByTestId('rotate-every-day').click()
  }
  expect(await page.evaluate(() => window.pomade.app.getSettings().then((s) => s.themeRotation))).toEqual(DEFAULT_THEME_ROTATION)
  await page.getByTestId('modal-close').click()
})

test('fewer than two themes: Apply is off, and the page says why', async () => {
  await openRotate()
  await page.getByTestId('rotate-pick-none').click()
  await page.getByTestId('rotate-theme-paper').click()
  await expect(nextLine()).toHaveText('Choose at least two themes.')
  await expect(page.getByTestId('rotate-apply')).toBeDisabled()
  await saveShot(SHOTS, page, 'rotate-too-few-diamond-light')
  // In the smallest window nothing runs out of the page.
  const resize = (width: number, height: number): Promise<void> =>
    app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s.width, s.height), { width, height })
  const full = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  await resize(900, 520)
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(full.width)
  expect(await page.getByTestId('settings-content-appearance').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await saveShot(SHOTS, page, 'rotate-small-window')
  await resize(full.width, full.height)
  await page.getByTestId('rotate-theme-chalk').click()
  await expect(nextLine()).toHaveText(`2 themes take turns. Next: Paper, on ${written(14)}.`)
  await expect(page.getByTestId('rotate-apply')).toBeEnabled()
  await page.getByTestId('modal-close').click()
})

test("Apply starts it, on this Mac only; the picker's button says so; a change is applied, and nothing else", async () => {
  await openRotate()
  await page.getByTestId('rotate-apply').click()
  await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate: every 2 weeks')
  await expect(page.getByTestId('theme-hint')).toContainText(`Next: Diamond dark, on ${written(14)}.`)
  await expect.poll(saved).toEqual({ ...DEFAULT_THEME_ROTATION, on: true, since: localDay(new Date()) })
  expect(await readSettingsJson(fixture.workspaceRoot)).not.toHaveProperty('themeRotation')
  await saveShot(SHOTS, page, 'picker-on-diamond-light')

  await page.getByTestId('theme-rotate').click()
  await expect(page.getByTestId('rotate-remove')).toBeVisible()
  await expect(page.getByTestId('rotate-apply')).toBeDisabled()
  await saveShot(SHOTS, page, 'rotate-on-diamond-light')
  // Off and on again is no change.
  await page.getByTestId('rotate-theme-paper').click()
  await expect(page.getByTestId('rotate-apply')).toBeEnabled()
  await page.getByTestId('rotate-theme-paper').click()
  await expect(page.getByTestId('rotate-apply')).toBeDisabled()
  await page.getByTestId('rotate-every-week').click()
  await page.getByTestId('rotate-apply').click()
  await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate: every week')
  await expect.poll(async () => (await saved()).every).toBe('week')
  await page.getByTestId('modal-close').click()
})

test('the next theme waits while the window is away and comes when it is back, one step; an open form keeps its draft', async () => {
  await openRotate()
  await page.getByTestId('rotate-order-random').click()
  await page.getByTestId('rotate-theme-paper').click()

  await sendWindow('blur')
  await endTurn()
  // The Mac wakes with Pomade behind another app.
  await app.evaluate(({ powerMonitor }) => void powerMonitor.emit('resume'))
  expect(await page.evaluate(() => window.pomade.app.getSettings().then((s) => s.theme))).toBe('diamond-light')
  await expect(html()).toHaveAttribute('data-theme', 'diamond-light')

  await sendWindow('focus')
  await expect(html()).toHaveAttribute('data-theme', 'diamond-dark')
  expect(await saved()).toMatchObject({ on: true, every: 'week', since: localDay(new Date()) })
  await expect(page.locator('[data-testid="rotate-order"] [aria-pressed="true"]')).toHaveText('Random')
  await expect(page.getByTestId('rotate-theme-paper')).toHaveAttribute('aria-pressed', 'false')

  // The rest of the days it was away bring nothing more.
  await sendWindow('blur')
  await sendWindow('focus')
  expect(await page.evaluate(() => window.pomade.app.getSettings().then((s) => s.theme))).toBe('diamond-dark')
  await page.getByTestId('modal-close').click()
})

test('waking in front of the user changes it too; the theme comes with the background the user gave it', async () => {
  await expect(html()).toHaveAttribute('data-background', 'gradient texture')
  await setThemeBackground(page, 'emerald-light', TEXTURE_ALONE)
  await endTurn()
  await app.evaluate(({ powerMonitor }) => void powerMonitor.emit('resume'))
  await expect(html()).toHaveAttribute('data-theme', 'emerald-light')
  await expect(html()).toHaveAttribute('data-background', 'texture')
})

test('a theme picked by hand starts a new turn', async () => {
  await endTurn()
  await openAppearance()
  await page.getByTestId('theme-espresso').click()
  await expect.poll(async () => (await saved()).since).toBe(localDay(new Date()))
  await expect(page.getByTestId('theme-hint')).toContainText(`Next: Rosé Pine Dawn, on ${written(7)}.`)
  await sendWindow('blur')
  await sendWindow('focus')
  expect(await page.evaluate(() => window.pomade.app.getSettings().then((s) => s.theme))).toBe('espresso')

  await saveShot(SHOTS, page, 'picker-on-espresso')
  await page.getByTestId('theme-rotate').click()
  await saveShot(SHOTS, page, 'rotate-on-espresso')
  await page.getByTestId('rotate-pick-none').click()
  await saveShot(SHOTS, page, 'rotate-too-few-espresso')
  await page.getByTestId('modal-close').click()
})

test('after days closed the next theme is there from the first frame; a hand-edited file does no harm', async () => {
  await setThemeBackground(page, 'rose-pine-dawn', TEXTURE_ALONE)
  await endTurn()
  ;({ app, page } = await relaunchApp(app, fixture))
  await expect(html()).toHaveAttribute('data-theme', 'rose-pine-dawn')
  await expect(html()).toHaveAttribute('data-background', 'texture')
  expect(await page.evaluate(() => window.pomade.env.look.theme)).toBe('rose-pine-dawn')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase())).toBe(
    themeTokens('rose-pine-dawn')['--bg']
  )

  await app.close()
  const view = await readViewState(fixture.workspaceRoot)
  const themeRotation = { on: true, every: 'fortnight', themes: ['midnight', 'paper', 'chalk'], since: 'last week' }
  await fs.writeFile(viewStatePath(fixture.workspaceRoot), JSON.stringify({ ...view, theme: 'midnight', themeRotation }))
  ;({ app, page } = await launchAppPage(fixture))
  await expect(html()).toHaveAttribute('data-theme', 'diamond-light')
  await openAppearance()
  await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate: every 2 weeks')
  await expect(page.getByTestId('theme-hint')).toContainText(`Next: Paper, on ${written(14)}.`)
  await page.getByTestId('modal-close').click()
})

test('Remove ends it: the theme stays, the page keeps the choices, no turn comes', async () => {
  await openRotate()
  await page.getByTestId('rotate-remove').click()
  await expect(page.getByTestId('theme-rotate')).toHaveText('Rotate…')
  await expect(page.getByTestId('theme-hint')).not.toContainText('Next')
  await expect.poll(async () => (await saved()).on).toBe(false)
  await endTurn()
  await sendWindow('blur')
  await sendWindow('focus')
  expect(await page.evaluate(() => window.pomade.app.getSettings().then((s) => s.theme))).toBe('diamond-light')
  await page.getByTestId('theme-rotate').click()
  await expect(nextLine()).toHaveText(`2 themes take turns. Next: Paper, on ${written(14)}.`)
  await expect(page.getByTestId('rotate-remove')).toHaveCount(0)
  await page.getByTestId('modal-close').click()

  await setTheme(page, 'espresso')
  await openAppearance()
  await saveShot(SHOTS, page, 'picker-off-espresso')
  await page.getByTestId('theme-rotate').click()
  await page.getByTestId('rotate-pick-all').click()
  await saveShot(SHOTS, page, 'rotate-off-espresso')
  await page.getByTestId('modal-close').click()
})
