// modules: core
// T-441 e2e — apps change with the theme (docs/HOST-API.md §3 `welcome.themeInfo`, §4 `theme.changed`, §5 "Theme
// and design tokens"). The kit's hello app takes the theme's own colours in a shown and in a hidden frame,
// starts in the theme in a frame opened later without showing another one first, and in the side panel lets
// what Pomade draws behind it through. The same app on an older kit (e2e/fixtures/apps/kit-hello-older/: the UI of
// hello built from pomade-kit v0.34.1, with a manifest of its own) hears the base and stays light and readable.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type FrameLocator, type Locator, type Page } from '@playwright/test'

import { contrast } from '../src/shared/colour'
import { defaultBackground, plainBackground } from '../src/shared/theme-backgrounds'
import { themeDef, themeTokens, type ColourToken, type ThemeId } from '../src/shared/themes'
import { launchAppPage } from './fixtures/app'
import { pixelAt, pixelOf } from './fixtures/pixels'
import { setTheme, setThemeBackground } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APPS = ['kit-hello', 'kit-hello-older'].map((name) => resolve(__dirname, 'fixtures/apps', name))
const TAB = 'app-frame-hello'
const PANEL = 'panel-frame-app-hello-hello'

let fixture: Fixture
let app: ElectronApplication
let page: Page

function rgb(theme: ThemeId, token: ColourToken): string {
  const hex = themeTokens(theme)[token]
  return `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
}

/** `rgb(r, g, b)` as `#rrggbb`. */
const hex = (colour: string): string => `#${colour.match(/\d+/g)!.map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`

/** The same colour, give or take what the screencast's colour conversion shifts it by. */
const near = (a: string, b: string): boolean => {
  const [p, q] = [a, b].map((colour) => colour.match(/\d+/g)!.map(Number))
  return p.every((v, i) => Math.abs(v - q[i]) <= 3)
}

const frameOf = (testId: string): FrameLocator => page.frameLocator(`[data-testid="${testId}"]`)

/** What the theme put on a frame's root: every property of its style, by name. */
const onRoot = (frame: FrameLocator): Promise<Record<string, string>> =>
  frame.locator('html').evaluate((el) => Object.fromEntries([...el.style].map((name) => [name, el.style.getPropertyValue(name)])))

async function expectTheme(frame: FrameLocator, theme: ThemeId): Promise<void> {
  const { base } = themeDef(theme)
  await expect.poll(() => onRoot(frame)).toEqual({ ...themeTokens(theme), 'color-scheme': base })
  await expect(frame.locator('html')).toHaveAttribute('data-theme', base)
  await expect(frame.locator('html')).toHaveCSS('color-scheme', base)
  await expect(frame.locator('body')).toHaveCSS('color', rgb(theme, '--text'))
}

async function openTab(appId: string): Promise<void> {
  await page.getByTestId('tab-add').click()
  await page.getByTestId(`tab-add-app-${appId}`).click()
}

/** The hello app with a script that starts late: its page has painted in its own colours, light, long before it
 *  meets Pomade. */
async function slowHello(dir: string): Promise<string> {
  await fs.cp(APPS[0], dir, { recursive: true })
  const manifest = { id: 'hello-slow', name: 'Hello slow', version: '0.1.0', hostApi: 0, capabilities: ['project.read', 'files.read', 'git.read'] }
  await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest))
  const script = join(dir, 'assets', (await fs.readdir(join(dir, 'assets'))).find((name) => name.endsWith('.js'))!)
  await fs.writeFile(script, `await new Promise((done) => setTimeout(done, 500));\n${await fs.readFile(script, 'utf8')}`)
  return dir
}

/** A point of a frame where its page draws nothing of its own: near its bottom right corner. */
async function emptySpot(frame: Locator): Promise<[number, number]> {
  const box = (await frame.boundingBox())!
  return [box.x + box.width - 24, box.y + box.height - 24]
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const roadmap = join(fixture.workspaceRoot, 'Projects/alpha/docs/roadmap')
  await fs.mkdir(roadmap, { recursive: true })
  await fs.writeFile(join(roadmap, 'T-001-quiz.md'), '---\nid: T-001\nstatus: planned\ntitle: Quiz\n---\n')
  const slow = await slowHello(join(fixture.userDataDir, 'hello-slow'))
  ;({ app, page } = await launchAppPage(fixture, { POMADE_DEV_APPS: [...APPS, slow].join(';') }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('a change reaches a shown and a hidden frame, with every colour; none of the theme before is left', async () => {
  await openTab('hello')
  // The panel's frame loads at launch, with the side panel on Files.
  await expect(page.getByTestId(PANEL)).toBeHidden()
  const frames = [frameOf(TAB), frameOf(PANEL)]
  for (const frame of frames) await expect(frame.getByTestId('state')).toHaveText('Project: Alpha')
  // One of the other base, one of the same base after it, and back.
  for (const theme of ['diamond-light', 'neon-club', 'espresso', 'paper', 'diamond-light'] as const) {
    await setTheme(page, theme)
    for (const frame of frames) await expectTheme(frame, theme)
  }
  // Only its background: the theme stays, and the faded text that follows the background reaches the frames.
  await setTheme(page, 'neon-club')
  const plain = plainBackground(defaultBackground('neon-club'))
  const muted = themeTokens('neon-club', plain)['--text-muted']
  expect(muted).not.toBe(themeTokens('neon-club')['--text-muted'])
  await setThemeBackground(page, 'neon-club', plain)
  for (const frame of frames) await expect.poll(async () => (await onRoot(frame))['--text-muted']).toBe(muted)
  await setThemeBackground(page, 'neon-club', defaultBackground('neon-club'))
  for (const frame of frames) await expectTheme(frame, 'neon-club')
  await expect(page.getByTestId(PANEL)).toBeHidden()
})

test('a frame opened later starts in the theme, and shows no other one while it loads', async () => {
  await setTheme(page, 'neon-club')
  const surfaces = [rgb('neon-club', '--bg'), rgb('neon-club', '--panel-raised')]
  // The recording begins with the page as last painted: that is to be the new theme's.
  const [paneX, paneY] = await emptySpot(page.getByTestId('app-shell'))
  await expect.poll(async () => surfaces.includes(await pixelAt(page, paneX, paneY))).toBe(true)
  const cdp = await page.context().newCDPSession(page)
  const painted: Buffer[] = []
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    painted.push(Buffer.from(data, 'base64'))
    void cdp.send('Page.screencastFrameAck', { sessionId })
  })
  await cdp.send('Page.startScreencast', { format: 'png' })
  await openTab('hello-slow')
  const opened = page.getByTestId('app-frame-hello-slow')
  await expect(opened.contentFrame().getByTestId('state')).toHaveText('Project: Alpha')
  await expect(opened).not.toHaveAttribute('data-loading')
  const [x, y] = await emptySpot(opened)
  await expect.poll(() => pixelAt(page, x, y)).toBe(rgb('neon-club', '--bg'))
  await cdp.send('Page.stopScreencast')
  await cdp.detach()

  await expectTheme(opened.contentFrame(), 'neon-club')
  // The tab before it, the pane under the loading frame, the page itself: the theme's own surfaces, nothing else.
  const seen = await Promise.all(painted.map((png) => pixelOf(page, png, x, y)))
  expect(seen.filter((colour) => !surfaces.some((surface) => near(colour, surface)))).toEqual([])
  expect(seen.some((colour) => near(colour, surfaces[1]))).toBe(true)
})

test('in the side panel what Pomade draws behind the frame shows through, light and dark; a tab is solid', async () => {
  await openTab('hello')
  await page.getByTestId('strip-app-hello-hello').click()
  const panel = page.getByTestId(PANEL)
  await expect(panel).toBeVisible()
  const tab = page.locator(`[data-testid="${TAB}"]:visible`)
  const [x, y] = await emptySpot(panel)
  const [tabX, tabY] = await emptySpot(tab)
  // The gradient's light stands in the window's bottom left corner and has faded out at the panel's far edge.
  const lit = (await panel.boundingBox())!.x + 8
  for (const theme of ['diamond-light', 'diamond-dark', 'neon-club'] as const) {
    await setTheme(page, theme)
    await setThemeBackground(page, theme, plainBackground(defaultBackground(theme)))
    await expect.poll(() => pixelAt(page, lit, y)).toBe(rgb(theme, '--bg'))
    // The theme's gradient, drawn behind all of the window, reaches the panel and not the tab.
    await setThemeBackground(page, theme, { ...plainBackground(defaultBackground(theme)), gradient: true, strength: 'stronger' })
    await expect.poll(() => pixelAt(page, lit, y)).not.toBe(rgb(theme, '--bg'))
    expect(await pixelAt(page, tabX, tabY)).toBe(rgb(theme, '--bg'))
    await setThemeBackground(page, theme, defaultBackground(theme))
    await expectTheme(frameOf(PANEL), theme)
    await saveShot(SHOTS, page, `hello-${theme}`)
    await saveShot(SHOTS, panel, `hello-panel-${theme}`)
    await saveShot(SHOTS, tab, `hello-tab-${theme}`)
    // Something of Pomade's own behind the frame.
    await panel.evaluate((el) => (el.parentElement!.style.background = 'rgb(255, 0, 255)'))
    await expect.poll(() => pixelAt(page, x, y)).toBe('rgb(255, 0, 255)')
    await panel.evaluate((el) => (el.parentElement!.style.background = ''))
  }
  await expect(tab.contentFrame().locator('body')).toHaveCSS('background-color', rgb('neon-club', '--bg'))
})

test('an app on an older kit hears light or dark only; without a dark set it stays light and readable', async () => {
  await setTheme(page, 'diamond-light')
  await openTab('hello-older')
  await page.getByTestId('strip-app-hello-older-hello').click()
  const tab = page.getByTestId('app-frame-hello-older')
  const panel = page.getByTestId('panel-frame-app-hello-older-hello')
  await expect(tab.contentFrame().getByTestId('state')).toHaveText('Project: Alpha')

  // The second is a change of theme with the base as it was.
  for (const theme of ['neon-club', 'espresso'] as const) {
    await setTheme(page, theme)
    for (const frame of [tab, panel]) {
      const inside = frame.contentFrame()
      await expect(inside.locator('html')).toHaveAttribute('data-theme', 'dark')
      expect(await onRoot(inside)).toEqual({})
      // Its page, its native controls and scrollbars are light, all of them.
      await expect(inside.locator('html')).toHaveCSS('color-scheme', 'light')
      await expect(inside.getByTestId('state')).toHaveText('Project: Alpha')
      const text = await inside.locator('body').evaluate((el) => getComputedStyle(el).color)
      const input = await inside.getByTestId('scope-path').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])
      const [x, y] = await emptySpot(frame)
      const paper = await pixelAt(page, x, y)
      expect(paper).toBe('rgb(250, 251, 252)')
      expect(contrast(hex(text), hex(paper))).toBeGreaterThanOrEqual(7)
      expect(contrast(hex(input[0]), hex(input[1]))).toBeGreaterThanOrEqual(7)
    }
  }
  await saveShot(SHOTS, page, 'hello-older-espresso')
})
