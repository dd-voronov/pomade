// modules: core
// T-443 e2e — Settings ▸ Appearance ▸ Adjust: each theme's own background. Gradient, Texture and See-through in
// any combination, Colours for none, the strength blocked without the first two; the changed row is the
// active one and in the preview, all of Pomade follows when its theme is in use; the rows alone scroll and
// keep their place; Reset; the keyboard; a restart. What a background draws is `theme-backgrounds.spec.ts`'s.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { defaultBackground } from '../src/shared/theme-backgrounds'
import { THEMES, type ThemeId } from '../src/shared/themes'
import { launchAppPage, relaunchApp } from './fixtures/app'
import { readViewState, setTheme } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

let fixture: Fixture
let app: ElectronApplication
let page: Page

const rows = (): Locator => page.getByTestId('adjust-rows')
const row = (theme: ThemeId): Locator => page.getByTestId(`adjust-row-${theme}`)
const background = (theme: ThemeId, choice: string): Locator => page.getByTestId(`adjust-background-${theme}-${choice}`)
const strength = (theme: ThemeId, choice: string): Locator => page.getByTestId(`adjust-strength-${theme}-${choice}`)
const reset = (theme: ThemeId): Locator => page.getByTestId(`adjust-reset-${theme}`)
const pressed = (theme: ThemeId, column: 'background' | 'strength'): Locator =>
  page.locator(`[data-testid="adjust-${column}-${theme}"] [aria-pressed="true"]`)
const preview = (theme: ThemeId): Locator => page.getByTestId('adjust-preview').getByTestId(`theme-preview-${theme}`)
const window_ = (): Locator => page.locator('html')
const scrollTop = (): Promise<number> => rows().evaluate((el) => el.scrollTop)

async function openAdjust(): Promise<void> {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-appearance').click()
  await page.getByTestId('theme-adjust').click()
  await expect(rows()).toBeVisible()
}

const resize = (width: number, height: number): Promise<void> =>
  app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setSize(s.width, s.height), { width, height })

/** How many rows are in sight from the top of the list, a part of one counted as a part. */
const rowsInSight = (): Promise<number> =>
  rows().evaluate((el) => el.clientHeight / el.firstElementChild!.getBoundingClientRect().height)

/** What must hold at every window size: nothing but the rows scrolls, and nothing is cut off. */
async function expectFits(): Promise<void> {
  const content = page.getByTestId('settings-content-appearance')
  expect(await content.evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])).toEqual([0, 0])
  expect(await rows().evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const inSight = await rowsInSight()
  expect(inSight).toBeGreaterThan(3.2)
  expect(inSight).toBeLessThan(3.9)
  // No control runs into the next one, and each header stands over its column (the last one ends there).
  const overlaps = await page.locator('[data-testid="settings-appearance"] [role="row"]').evaluateAll((all) =>
    all.flatMap((r) => {
      const cells = [...r.children].map((cell) => {
        const range = document.createRange()
        range.selectNodeContents(cell)
        const { left, right } = range.getBoundingClientRect()
        return { left, right, start: cell.getBoundingClientRect().left }
      })
      return cells.slice(1).filter((c, i) => c.right > c.left && c.left < cells[i]!.right).map(() => r.textContent)
    })
  )
  expect(overlaps).toEqual([])
  const starts = await page
    .locator('[data-testid="settings-appearance"] [role="row"]')
    .evaluateAll((all) => new Set(all.map((r) => [...r.children].slice(0, -1).map((c) => Math.round(c.getBoundingClientRect().left)).join())).size)
  expect(starts).toBe(1)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  ;({ app, page } = await launchAppPage(fixture))
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('Adjust opens with the theme in use as the active row, in sight and in the preview', async () => {
  await setTheme(page, 'chalk')
  await openAdjust()
  await expect(row('chalk')).toBeInViewport({ ratio: 1 })
  await expect(row('chalk')).toHaveAttribute('data-active', 'true')
  await expect(page.locator('[data-testid="adjust-rows"] [data-active="true"]')).toHaveCount(1)
  await expect(page.getByTestId('adjust-name')).toHaveText('Chalk')
  await expect(page.getByTestId('adjust-use')).toHaveText('On now')
  await expect(preview('chalk')).toBeVisible()
  await expect(rows().getByRole('rowheader')).toHaveText(THEMES.map((t) => t.name))
  await page.getByTestId('modal-close').click()

  await setTheme(page, 'diamond-light')
  await openAdjust()
  expect(await scrollTop()).toBe(0)
  await saveShot(SHOTS, page, 'diamond-light')
})

test('three rows and a part of the fourth, and only the rows scroll, in a small window too', async () => {
  await expectFits()
  // The scrollbar takes its own place, so macOS never hides it.
  expect(await rows().evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth)).toBeGreaterThan(0)

  const places = async (): Promise<(number | undefined)[]> =>
    Promise.all(
      [page.getByTestId('adjust-preview'), page.getByRole('columnheader', { name: 'Background' })].map(
        async (el) => (await el.boundingBox())?.y
      )
    )
  const before = await places()
  await rows().hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(scrollTop).toBeGreaterThan(0)
  expect(await places()).toEqual(before)
  await rows().evaluate((el) => el.scrollTo(0, 0))

  const full = await page.evaluate(() => ({ width: window.outerWidth, height: window.outerHeight }))
  await resize(900, 600)
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(full.width)
  await expectFits()
  expect((await page.getByTestId('adjust-preview').boundingBox())!.height).toBeGreaterThan(150)
  await saveShot(SHOTS, page, 'small-window')
  await resize(full.width, full.height)
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(full.width)
})

test('Gradient, Texture and See-through in any combination; Colours for none; the strength needs one of the first two', async () => {
  await expect(pressed('diamond-light', 'background')).toHaveText(['Colours'])
  await expect(strength('diamond-light', 'subtle')).toBeDisabled()
  await expect(strength('diamond-light', 'stronger')).toBeDisabled()
  await expect(pressed('diamond-light', 'strength')).toHaveCount(0)

  // The theme in use: the preview and the window both.
  const both = async (attribute: string): Promise<void> => {
    await expect(preview('diamond-light')).toHaveAttribute('data-background', attribute)
    await expect(window_()).toHaveAttribute('data-background', attribute)
  }
  await background('diamond-light', 'seeThrough').click()
  await expect(pressed('diamond-light', 'background')).toHaveText(['See-through'])
  await expect(strength('diamond-light', 'subtle')).toBeDisabled()
  await both('see-through')
  await background('diamond-light', 'texture').click()
  await expect(pressed('diamond-light', 'background')).toHaveText(['Texture', 'See-through'])
  await expect(pressed('diamond-light', 'strength')).toHaveText(['Subtle'])
  await background('diamond-light', 'gradient').click()
  await expect(pressed('diamond-light', 'background')).toHaveText(['Gradient', 'Texture', 'See-through'])
  await both('gradient texture see-through')
  await background('diamond-light', 'seeThrough').click()
  await both('gradient texture')

  const drawing = (): Promise<string> => preview('diamond-light').evaluate((el) => (el as HTMLElement).style.cssText)
  const subtle = await drawing()
  await strength('diamond-light', 'stronger').click()
  await expect(pressed('diamond-light', 'strength')).toHaveText(['Stronger'])
  expect(await drawing()).not.toBe(subtle)

  await background('diamond-light', 'colours').click()
  await expect(pressed('diamond-light', 'background')).toHaveText(['Colours'])
  await expect(strength('diamond-light', 'stronger')).toBeDisabled()
  await both('')
  // The last layer switched off is Colours too, and the strength comes back as it was.
  await background('diamond-light', 'gradient').click()
  await expect(pressed('diamond-light', 'strength')).toHaveText(['Stronger'])
  await background('diamond-light', 'gradient').click()
  await expect(pressed('diamond-light', 'background')).toHaveText(['Colours'])
})

test('a click or a change makes a row active and leaves the list where it was; Pomade keeps its theme until asked', async () => {
  // Emerald light's row is cut at its top, Neon club's at its bottom.
  await rows().evaluate((el) => el.scrollTo(0, 2.3 * el.firstElementChild!.getBoundingClientRect().height))
  const place = await scrollTop()
  expect(place).toBeGreaterThan(0)

  await strength('emerald-dark', 'stronger').click()
  await expect(row('emerald-dark')).toHaveAttribute('data-active', 'true')
  await expect(preview('emerald-dark')).toBeVisible()
  await expect(page.getByTestId('adjust-name')).toHaveText('Emerald dark')
  await background('day-club', 'texture').click()
  await expect(preview('day-club')).toHaveAttribute('data-background', 'gradient')
  expect(await scrollTop()).toBe(place)
  // Beside the controls: the row itself, and a blocked strength.
  await row('emerald-dark').click({ position: { x: 200, y: 6 } })
  await expect(row('emerald-dark')).toHaveAttribute('data-active', 'true')
  await background('day-club', 'colours').click()
  await row('emerald-dark').click({ position: { x: 200, y: 6 } })
  const blocked = (await strength('day-club', 'subtle').boundingBox())!
  await page.mouse.click(blocked.x + blocked.width / 2, blocked.y + blocked.height / 2)
  await expect(row('day-club')).toHaveAttribute('data-active', 'true')
  expect(await scrollTop()).toBe(place)
  // Light and dark of a pair are apart.
  await expect(pressed('neon-club', 'background')).toHaveText(['Gradient', 'Texture'])

  await expect(window_()).toHaveAttribute('data-theme', 'diamond-light')
  await page.getByTestId('adjust-show-emerald-dark').click()
  await page.getByTestId('adjust-use').click()
  await expect(window_()).toHaveAttribute('data-theme', 'emerald-dark')
  await expect(page.getByTestId('adjust-use')).toHaveText('On now')
  await expect(page.getByTestId('adjust-use')).toBeFocused()
  expect(await scrollTop()).toBe(place)
})

test('Reset is there only for what was changed, one theme or all of them', async () => {
  await expect(reset('emerald-dark')).toBeVisible()
  await expect(reset('neon-club')).toHaveCount(0)
  // Changed back by hand, it is no change.
  await background('neon-club', 'texture').click()
  await expect(reset('neon-club')).toHaveCount(1)
  await background('neon-club', 'texture').click()
  await expect(reset('neon-club')).toHaveCount(0)

  await rows().evaluate((el) => el.scrollTo(0, 2 * el.firstElementChild!.getBoundingClientRect().height))
  const place = await scrollTop()
  await reset('emerald-dark').click()
  await expect(reset('emerald-dark')).toHaveCount(0)
  await expect(pressed('emerald-dark', 'strength')).toHaveText(['Subtle'])
  await expect(row('emerald-dark')).toHaveAttribute('data-active', 'true')
  await expect(page.getByTestId('adjust-show-emerald-dark')).toBeFocused()
  await expect(reset('day-club')).toBeVisible()
  await page.getByTestId('adjust-reset-all').click()
  await expect(page.locator('[data-testid^="adjust-reset-"]')).toHaveCount(0)
  await expect(pressed('day-club', 'background')).toHaveText(['Gradient', 'Texture'])
  await expect(pressed('diamond-light', 'strength')).toHaveCount(0)
  await expect(rows()).toBeFocused()
  expect(await scrollTop()).toBe(place)
  await expect.poll(async () => (await readViewState(fixture.workspaceRoot)).themeBackgrounds).toEqual({})
  await page.getByTestId('modal-close').click()
})

test('all of it from the keyboard, each control named with its theme', async () => {
  await setTheme(page, 'diamond-light')
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-appearance').click()
  await page.getByTestId('theme-adjust').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('appearance-back')).toBeFocused()
  const seen = (): Promise<string> => page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  expect(await seen()).toBe('solid')

  const tab = async (to: Locator): Promise<void> => {
    await page.keyboard.press('Tab')
    await expect(to).toBeFocused()
    expect(await seen()).toBe('solid')
  }
  await tab(page.getByTestId('adjust-use'))
  await tab(page.getByTestId('adjust-show-diamond-light'))
  for (const choice of ['colours', 'gradient', 'texture', 'seeThrough']) await tab(background('diamond-light', choice))
  // Diamond light's strength is blocked, and it has nothing to reset.
  await tab(page.getByTestId('adjust-show-diamond-dark'))
  await page.keyboard.press('Enter')
  await expect(preview('diamond-dark')).toBeVisible()
  for (const choice of ['colours', 'gradient', 'texture', 'seeThrough']) await tab(background('diamond-dark', choice))
  await tab(strength('diamond-dark', 'subtle'))
  await tab(strength('diamond-dark', 'stronger'))
  await page.keyboard.press('Space')
  await expect(pressed('diamond-dark', 'strength')).toHaveText(['Stronger'])
  await saveShot(SHOTS, page, 'keyboard')
  await tab(reset('diamond-dark'))

  await expect(page.getByRole('group', { name: 'Background, Diamond dark' })).toHaveCount(1)
  await expect(page.getByRole('group', { name: 'Strength, Diamond dark' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Reset Diamond dark' })).toHaveCount(1)

  await page.keyboard.press('Enter')
  await expect(page.getByTestId('adjust-show-diamond-dark')).toBeFocused()
  expect(await seen()).toBe('solid')
  await page.getByTestId('appearance-back').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('theme-adjust')).toBeFocused()
  await page.getByTestId('modal-close').click()
})

test('the backgrounds are there after a restart', async () => {
  await openAdjust()
  await background('paper', 'texture').click()
  await strength('paper', 'subtle').click()
  await background('diamond-light', 'gradient').click()
  const kept = {
    paper: { ...defaultBackground('paper'), texture: true, strength: 'subtle' },
    'diamond-light': { ...defaultBackground('diamond-light'), gradient: true }
  }
  await expect.poll(async () => (await readViewState(fixture.workspaceRoot)).themeBackgrounds).toEqual(kept)

  ;({ app, page } = await relaunchApp(app, fixture))
  await expect(window_()).toHaveAttribute('data-background', 'gradient')
  await openAdjust()
  await expect(pressed('paper', 'background')).toHaveText(['Gradient', 'Texture'])
  await expect(pressed('paper', 'strength')).toHaveText(['Subtle'])
  await expect(pressed('diamond-light', 'background')).toHaveText(['Gradient'])
  await expect(reset('paper')).toHaveCount(1)
  await page.getByTestId('adjust-reset-all').click()

  for (const theme of ['neon-club', 'paper'] as const) {
    await page.getByTestId(`adjust-show-${theme}`).click()
    await page.getByTestId('adjust-use').click()
    await expect(window_()).toHaveAttribute('data-theme', theme)
    await saveShot(SHOTS, page, theme)
  }
})
