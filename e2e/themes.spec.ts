// modules: core, editor, terminal
// T-006 e2e — themes (Settings ▸ Appearance). A click on a card changes all of Pomade at once and loses
// nothing: an open editor keeps its text, cursor, scroll, undo and folds, a terminal what it printed, one
// out of sight too. The theme is this Mac's (`.pomade/state/view.json`) and is on the page and the window
// from the first frame after a restart.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { THEMES, themeTokens, type ColourToken, type ThemeId } from '../src/shared/themes'
import { launchAppPage, relaunchApp } from './fixtures/app'
import { readSettingsJson, readViewState } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, setEditorMode, writeWhenReady } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const NOTES = 'Projects/alpha/lessons.md'
const PLAIN = 'Projects/alpha/plain.html'

const notes = (): string =>
  Array.from(
    { length: 30 },
    (_, i) => `## Lesson ${i + 1}\n\nRead [the page](https://example.com), then \`run\` it.\n\n- one\n- two\n`
  ).join('\n')

/** A token of a theme as `getComputedStyle` gives a colour. */
function rgb(theme: ThemeId, token: ColourToken): string {
  const hex = themeTokens(theme)[token]
  return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
}

let fixture: Fixture
let app: ElectronApplication
let page: Page

const windowColour = (): Promise<string> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase())
const pane = (): Locator => page.locator('[data-testid="editor-pane"]:visible')
const card = (theme: ThemeId): Locator => page.getByTestId(`theme-${theme}`)

async function openAppearance(): Promise<void> {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-appearance').click()
  await expect(page.getByTestId('settings-appearance')).toBeVisible()
}

/** Pick a theme as the user does. */
async function pick(theme: ThemeId): Promise<void> {
  await openAppearance()
  await card(theme).click()
  await expect(card(theme)).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('modal-close').click()
}

async function openDoc(path: string): Promise<void> {
  await page.getByTestId(`tree-node-${path}`).click()
  await expect(pane().or(page.locator('webview:visible')).first()).toBeVisible()
}

async function newTerminal(): Promise<string> {
  const before = await page.locator('[data-term-id]').count()
  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-terminal').click()
  await expect(page.locator('[data-term-id]')).toHaveCount(before + 1)
  const el = page.locator('[data-term-id]:visible')
  await expect(el).toHaveCount(1)
  return (await el.getAttribute('data-term-id'))!
}

const screen = (term: string): Locator => page.locator(`[data-term-id="${term}"] .xterm-rows`)
/** What xterm paints the terminal with. */
const paper = (term: string): Locator => page.locator(`[data-term-id="${term}"] .xterm-scrollable-element`)

async function expectTerminal(term: string, theme: ThemeId): Promise<void> {
  await expect(paper(term)).toHaveCSS('background-color', rgb(theme, '--panel-raised'))
  await expect(screen(term)).toHaveCSS('color', rgb(theme, '--text'))
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  await fs.writeFile(join(fixture.workspaceRoot, NOTES), notes())
  await fs.writeFile(join(fixture.workspaceRoot, PLAIN), '<!doctype html><title>Plain</title><p>Words on no background.</p>')
  ;({ app, page } = await launchAppPage(fixture))
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  await expect(page.getByTestId(`tree-node-${NOTES}`)).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('Pomade opens in Diamond light; Appearance shows the 14 themes four to a line, each in its own colours', async () => {
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'diamond-light')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  expect(await windowColour()).toBe('#fafbfc')

  await page.getByTestId('projects-panel-settings').click()
  await expect(page.locator('[data-testid^="settings-nav-"]').nth(1)).toHaveText('Appearance')
  await page.getByTestId('settings-nav-appearance').click()
  await expect(page.locator('[data-testid="settings-appearance"] [role="group"] button')).toHaveText(
    THEMES.map((t) => new RegExp(`${t.name}${t.id === 'diamond-light' ? 'On' : ''}$`))
  )
  await expect(page.locator('[data-testid="settings-appearance"] [aria-pressed="true"]')).toHaveCount(1)
  for (const { id, base } of THEMES) {
    const drawing = page.getByTestId(`theme-preview-${id}`)
    await expect(drawing).toHaveCSS('background-color', rgb(id, '--bg'))
    await expect(drawing).toHaveCSS('color-scheme', base)
  }
  const tops = await Promise.all(THEMES.map(async ({ id }) => Math.round((await card(id).boundingBox())!.y)))
  expect(tops.map((y) => [...new Set(tops)].indexOf(y))).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3])
  // The drawing fills its card's width: no strip of the card beside it.
  const inner = (await page.getByTestId('theme-preview-paper').boundingBox())!
  expect(Math.abs(inner.width - ((await card('paper').boundingBox())!.width - 10))).toBeLessThan(1)

  // In the smallest window the cards are narrower; no name is cut off or runs out of its card.
  const resize = (width: number, height: number): Promise<void> =>
    app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s.width, s.height), { width, height })
  const full = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  await resize(900, 520)
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(full.width)
  await card('catppuccin-mocha').click()
  await saveShot(SHOTS, page, 'appearance-small-window')
  for (const { id } of THEMES) {
    expect(await card(id).evaluate((el) => el.lastElementChild!.scrollWidth - el.lastElementChild!.clientWidth), id).toBeLessThanOrEqual(0)
  }
  await card('diamond-light').click()
  await resize(full.width, full.height)
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(full.width)
  await page.getByTestId('modal-close').click()
})

test('a click changes everything at once; the raw editor keeps its cursor, scroll, undo and folds', async () => {
  await openDoc(NOTES)
  await setEditorMode(page, 'raw')
  const scroller = pane().locator('.cm-scroller')
  const content = pane().locator('.cm-content')
  await content.locator('.cm-line', { hasText: 'Lesson 3' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' kept')
  await pane().locator('.cm-foldGutter span[title="Fold line"]').first().click()
  await expect(pane().locator('.cm-foldPlaceholder')).toHaveCount(1)
  await scroller.evaluate((el) => el.scrollTo(0, 120))
  const top = await scroller.evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(0)

  const marks = (): Promise<string[]> =>
    pane()
      .locator('.cm-editor')
      .evaluate((el) => [...el.classList].filter((name) => name !== 'cm-focused'))
  const light = await marks()

  await pick('neon-club')

  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await expect(page.locator('body')).toHaveCSS('background-color', rgb('neon-club', '--bg'))
  await expect.poll(windowColour).toBe(themeTokens('neon-club')['--bg'])
  const editor = pane().locator('.cm-editor')
  await expect(editor).toHaveCSS('background-color', rgb('neon-club', '--panel-raised'))
  await expect(editor).toHaveCSS('color', rgb('neon-club', '--text'))
  // CodeMirror's mark for its own parts (light or dark) turned with it.
  expect(await marks()).not.toEqual(light)

  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(top)
  await expect(pane().locator('.cm-foldPlaceholder')).toHaveCount(1)
  await content.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }))
  await page.keyboard.type('!')
  await expect(content.locator('.cm-line', { hasText: 'Lesson 3' }).first()).toHaveText('## Lesson 3 kept!')
  await page.keyboard.press('Meta+z')
  await expect(content.locator('.cm-line', { hasText: 'Lesson 3' }).first()).not.toContainText('!')
  await page.keyboard.press('Meta+z')
  await expect(content.locator('.cm-line', { hasText: 'Lesson 3' }).first()).toHaveText('## Lesson 3')
  await saveShot(SHOTS, page, 'raw-neon-club')
})

test('all of the page changes in one frame: nothing fades to the new colours', async () => {
  const fading = await page.evaluate(() => {
    void window.__pomadeStores.useAppSettingsStore.getState().setTheme('chalk')
    return document.getAnimations().filter((a) => a instanceof CSSTransition).length
  })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'chalk')
  expect(fading).toBe(0)
})

test('the live view follows too, and keeps its cursor and scroll', async () => {
  await setEditorMode(page, 'live')
  const line = pane().locator('.cm-line', { hasText: 'Lesson 9' })
  await line.click()
  await page.keyboard.press('End')
  const place = (): Promise<number> => line.evaluate((el) => Math.round(el.getBoundingClientRect().top))
  const before = await place()

  await pick('paper')

  const editor = pane().locator('.cm-editor')
  await expect(editor).toHaveCSS('background-color', rgb('paper', '--panel-raised'))
  await expect(pane().locator('.cm-live-link').first()).toHaveCSS('color', rgb('paper', '--accent-active'))
  expect(await place()).toBe(before)
  await pane().locator('.cm-content').evaluate((el: HTMLElement) => el.focus({ preventScroll: true }))
  await page.keyboard.type(' here')
  await expect(line).toHaveText(/Lesson 9 here$/)
  await page.keyboard.press('Meta+z')
  await expect(line).toHaveText(/Lesson 9$/)
})

test('terminals change with their text in place, one out of sight as well', async () => {
  const hidden = await newTerminal()
  await writeWhenReady(page, hidden, 'echo first-$((20+1))\r')
  await expect(screen(hidden)).toContainText('first-21')
  const shown = await newTerminal()
  await writeWhenReady(page, shown, 'echo second-$((20+2))\r')
  await expect(screen(shown)).toContainText('second-22')
  await expect(page.locator(`[data-term-id="${hidden}"]`)).toBeHidden()
  await expectTerminal(shown, 'paper')

  await pick('emerald-dark')

  await expectTerminal(shown, 'emerald-dark')
  await expect(screen(shown)).toContainText('second-22')
  await expectTerminal(hidden, 'emerald-dark')
  // The line xterm draws beside the scrollbar is not seen.
  const line = await page.locator(`[data-term-id="${shown}"] canvas.xterm-decoration-overview-ruler`).evaluate((el) => {
    const { data } = (el as HTMLCanvasElement).getContext('2d')!.getImageData(0, 40, 1, 1)
    return `rgb(${data.slice(0, 3).join(', ')})`
  })
  expect(line).toBe(rgb('emerald-dark', '--panel-raised'))
  // One made after the change has the theme from the start.
  await expectTerminal(await newTerminal(), 'emerald-dark')
  expect(await readBuffer(page, hidden)).toContain('first-21')
  await saveShot(SHOTS, page, 'terminal-emerald-dark')
})

test("a web page with no background of its own stays on white in a dark theme", async () => {
  await openDoc(PLAIN)
  await expect(page.locator('webview:visible')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await saveShot(SHOTS, page, 'page-emerald-dark')
})

test("the theme is this Mac's, and is there from the first frame after a restart", async () => {
  await expect.poll(async () => (await readViewState(fixture.workspaceRoot)).theme).toBe('emerald-dark')
  expect(await readSettingsJson(fixture.workspaceRoot)).not.toHaveProperty('theme')

  ;({ app, page } = await relaunchApp(app, fixture))
  expect(await windowColour()).toBe(themeTokens('emerald-dark')['--bg'])
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'emerald-dark')

  // The page as it is while it is parsed, before any script of its own has run.
  await page.addInitScript(() => {
    new MutationObserver((_seen, observer) => {
      if (!document.getElementById('root')) return
      observer.disconnect()
      const root = document.documentElement
      sessionStorage.setItem('at-parse', `${root.dataset.theme} ${root.style.getPropertyValue('--bg')} ${root.style.colorScheme}`)
    }).observe(document, { childList: true, subtree: true })
  })
  await page.reload()
  await expect(page.getByTestId('app-shell')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('at-parse'))).toBe(`emerald-dark ${themeTokens('emerald-dark')['--bg']} dark`)
})
