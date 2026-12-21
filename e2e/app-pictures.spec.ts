// modules: core, editor
// T-384 e2e — an app opens the picture popup (docs/HOST-API.md §4 `pictures`): a click in its tab's frame
// shows a picture of its own files over the window, the arrow keys walk the list, Esc and Close give the
// keyboard back to the frame; what is refused, and that a refusal opens nothing.
// Screenshots: POMADE_TEST_SHOTS=<folder>.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, HELLO_DIR, openHelloFromMenu, setActiveProject, type CallResult } from './fixtures/hello-app'
import { chart, LOGO_SVG } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP_ID = 'cards'
/** Where an app keeps its cards' pictures: in the workspace, outside every project. */
const CARD = 'Apps/cards/cards/nora/card-7'

let fixture: Fixture
let app: ElectronApplication
let page: Page
let appDir: string
let tab: Frame

const popup = (): Locator => page.getByTestId('picture-popup')
const name = (): Locator => popup().getByTestId('picture-popup-name')
const show = (frame: Frame, names: string[], start?: number): Promise<CallResult> =>
  callIn(frame, 'pictures.show', { paths: names.map((n) => `${CARD}/${n}`), ...(start === undefined ? {} : { start }) })

/** Put a thumbnail in the frame: a click on it opens `names` at `start`. `data-keys` lists the keys the frame
 *  gets. The focus inside the frame is the SDK's to put back (`host.pictures.show`); this app calls without it. */
async function addThumbnail(frame: Frame, names: string[], start: number): Promise<Locator> {
  await frame.evaluate(
    ([paths, first]) => {
      document.getElementById('thumb')?.remove()
      const b = document.createElement('button')
      b.id = 'thumb'
      b.textContent = 'Picture'
      b.style.cssText = 'position:fixed;top:8px;left:8px;z-index:99'
      b.onclick = () => void window.__hello.call('pictures.show', { paths, start: first })
      window.onkeydown = (e) => (b.dataset.keys = `${b.dataset.keys ?? ''}${e.key} `)
      document.body.append(b)
    },
    [names.map((n) => `${CARD}/${n}`), start] as const
  )
  return frame.locator('#thumb')
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const dir = join(fixture.workspaceRoot, CARD)
  await fs.mkdir(join(dir, 'folder.png'), { recursive: true })
  await fs.writeFile(join(dir, 'before.png'), chart([140, 240, 330, 200, 280]))
  await fs.writeFile(join(dir, 'after.png'), chart([220, 380, 300, 470, 390, 560]))
  await fs.writeFile(join(dir, 'logo.svg'), LOGO_SVG)
  await fs.writeFile(join(dir, 'card.md'), '# Card 7\n')
  await fs.writeFile(join(fixture.workspaceRoot, '.pomade', 'inside.png'), chart([1, 2]))
  await fs.symlink(join(fixture.workspaceRoot, '.pomade', 'inside.png'), join(dir, 'link.png'))
  appDir = await tempDir('pomade-cards-app-')
  await fs.cp(HELLO_DIR, appDir, { recursive: true })
  const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  await fs.writeFile(
    join(appDir, 'manifest.json'),
    JSON.stringify({ ...manifest, id: APP_ID, name: 'Cards', shortcuts: [], capabilities: ['tabs.open'] })
  )
  app = await launchApp(fixture, { POMADE_DEV_APPS: `${HELLO_DIR};${appDir}` })
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  await openHelloFromMenu(page, APP_ID)
  tab = await connectedFrame(page.getByTestId(`app-frame-${APP_ID}`))
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
  if (appDir) await fs.rm(appDir, { recursive: true, force: true })
})

for (const [how, close] of [
  ['Esc', () => page.keyboard.press('Escape')],
  ['Close', () => popup().getByTestId('picture-popup-close').click()]
] as const) {
  test(`a click in the frame opens the picture; the arrows walk the list; ${how} returns the keyboard to the frame`, async () => {
    const thumb = await addThumbnail(tab, ['before.png', 'after.png', 'logo.svg'], 1)
    await thumb.click()
    await expect(name()).toHaveText('after.png')
    await expect(popup().getByTestId('picture-place')).toHaveText('2 of 3')
    await expect(popup().getByTestId('picture-facts')).toContainText('1600 × 900')
    await saveShot(SHOTS, page, '01-popup-over-app')
    await page.keyboard.press('ArrowRight')
    await expect(name()).toHaveText('logo.svg')
    await page.keyboard.press('ArrowRight')
    await expect(name()).toHaveText('before.png')
    await page.keyboard.press('ArrowLeft')
    await expect(name()).toHaveText('logo.svg')
    await close()
    await expect(popup()).toHaveCount(0)
    await expect(page.getByTestId(`app-frame-${APP_ID}`)).toBeFocused()
    await expect(async () => {
      await page.keyboard.press('x')
      await expect(thumb).toHaveAttribute('data-keys', /x /, { timeout: 100 })
    }).toPass()
    // None of the popup's own keys reached the frame.
    await expect(thumb).not.toHaveAttribute('data-keys', /Arrow|Escape/)
  })
}

test('from the panel too; a missing picture says so in its place', async () => {
  await page.getByTestId(`strip-app-${APP_ID}-panel`).click()
  const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${APP_ID}-panel`))
  expect(await show(panel, ['gone.png', 'before.png'])).toEqual({ ok: true, value: {} })
  await expect(popup().getByTestId('picture-failed')).toContainText(`No file at ${CARD}/gone.png.`)
  await saveShot(SHOTS, page, '02-missing')
  await page.keyboard.press('ArrowRight')
  await expect(name()).toHaveText('before.png')
  await expect(popup().getByTestId('picture-failed')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`panel-frame-app-${APP_ID}-panel`)).toBeFocused()
  await page.getByTestId('strip-files').click()
})

test('refusals, each with its code, and nothing opens', async () => {
  const code = async (frame: Frame, params: unknown): Promise<string | undefined> => (await callIn(frame, 'pictures.show', params)).error?.code
  const at = (n: string): string => `${CARD}/${n}`
  expect(await code(tab, undefined)).toBe('invalid-params')
  expect(await code(tab, { paths: [] })).toBe('invalid-params')
  expect(await code(tab, { paths: [at('before.png')], start: 1 })).toBe('invalid-params')
  expect(await code(tab, { paths: [at('before.png'), at('card.md')] })).toBe('invalid-params')
  expect(await code(tab, { paths: [at('folder.png')] })).toBe('io-error')
  expect(await code(tab, { paths: ['../before.png'] })).toBe('outside-workspace')
  expect(await code(tab, { paths: [join(fixture.workspaceRoot, at('before.png'))] })).toBe('outside-workspace')
  expect(await code(tab, { paths: ['.pomade/inside.png'] })).toBe('capability-denied')
  expect(await code(tab, { paths: [at('link.png')] })).toBe('capability-denied')
  // Hello may not open tabs.
  await page.getByTestId('strip-app-hello-panel').click()
  const hello = await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
  expect(await code(hello, { paths: [at('before.png')] })).toBe('capability-denied')
  // A tab in the background pops nothing over the user.
  await setActiveProject(page, fixture.projects.beta)
  await expect(page.getByTestId(`app-frame-${APP_ID}`)).toBeHidden()
  expect(await code(tab, { paths: [at('before.png')] })).toBe('invalid-params')
  await setActiveProject(page, fixture.projects.alpha)
  await expect(popup()).toHaveCount(0)
})
