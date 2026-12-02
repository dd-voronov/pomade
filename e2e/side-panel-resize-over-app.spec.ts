// modules: core
// T-341 e2e — the side panel's edge follows the pointer through a whole drag while an app frame
// sits under the pointer. Narrowing a side panel that shows the hello fixture's panel moves the
// pointer over that panel's frame; widening it with a hello tab in the main area moves the pointer
// over the tab's frame. Either way the panel tracks the pointer to within a pixel on every step,
// in one drag. The Projects panel's edge shares the divider: a drag released over an app frame
// ends there. Collapsing the side panel mid-drag removes the divider; the drag ends with it and
// app frames take the pointer again. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { afterFiveFrames, connectedFrame, HELLO_DIR } from './fixtures/hello-app'
import { toggleSidePanelKeys } from './fixtures/keys'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)
const DIVIDER = 'divider-filetree'
const DEFAULT_WIDTH = 240

test.describe('T-341 side panel resize over an app frame', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  /** The side panel's width as the layout holds it. */
  const panelWidth = (): Promise<number> =>
    page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().layout.fileTreeWidth)

  /** The divider's centre: where the side panel's edge is on screen. */
  async function edge(): Promise<{ x: number; y: number }> {
    const box = (await page.getByTestId(DIVIDER).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  /** One drag of the edge by `delta` px in 4 px moves; after every move the edge sits under the
   *  pointer (within a pixel). */
  async function dragEdgeBy(delta: number): Promise<void> {
    const start = await edge()
    const widthAtStart = await panelWidth()
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    const step = Math.sign(delta) * 4
    for (let moved = step; Math.abs(moved) <= Math.abs(delta); moved += step) {
      await page.mouse.move(start.x + moved, start.y)
      await expect.poll(panelWidth, { message: `after a ${moved} px move` }).toBeGreaterThanOrEqual(widthAtStart + moved - 1)
      await expect.poll(panelWidth, { message: `after a ${moved} px move` }).toBeLessThanOrEqual(widthAtStart + moved + 1)
    }
    await page.mouse.up()
  }

  test('a side panel showing an app panel, dragged wide, drags back narrower in one drag', async () => {
    await page.getByTestId('strip-app-hello-panel').click()
    await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
    await afterFiveFrames(page)
    expect(await panelWidth()).toBe(DEFAULT_WIDTH)

    await dragEdgeBy(DEFAULT_WIDTH)
    expect(await panelWidth()).toBe(2 * DEFAULT_WIDTH)
    await saveShot(SHOTS, page, 'app-panel-wide.png')

    await dragEdgeBy(-DEFAULT_WIDTH)
    expect(await panelWidth()).toBe(DEFAULT_WIDTH)
    await saveShot(SHOTS, page, 'app-panel-back-to-default.png')
    // The drag is over: app frames take the pointer again.
    await expect(page.getByTestId('panel-frame-app-hello-panel')).toHaveCSS('pointer-events', 'auto')
  })

  test('the Projects panel edge, released over the app panel, ends its drag there', async () => {
    const projectsWidth = (): Promise<number> =>
      page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().layout.projectsPanelWidth)
    const box = (await page.getByTestId('divider-projects-panel').boundingBox())!
    const y = box.y + box.height / 2
    const frame = (await page.getByTestId('panel-frame-app-hello-panel').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    // Far right, past the Projects panel's widest (twice its default here), so the pointer ends
    // over the app panel's frame, which the widened Projects panel has pushed right.
    await page.mouse.move(frame.x + frame.width + DEFAULT_WIDTH / 2, y, { steps: 20 })
    const released = await projectsWidth()
    expect(released).toBe(2 * DEFAULT_WIDTH)
    const shifted = (await page.getByTestId('panel-frame-app-hello-panel').boundingBox())!
    expect(frame.x + frame.width + DEFAULT_WIDTH / 2).toBeGreaterThan(shifted.x)
    expect(frame.x + frame.width + DEFAULT_WIDTH / 2).toBeLessThan(shifted.x + shifted.width)
    await page.mouse.up()

    // A move after the release, with no button held, leaves the column where the release left it.
    await page.mouse.move(box.x - 40, y, { steps: 10 })
    await afterFiveFrames(page)
    expect(await projectsWidth()).toBe(released)
    await page.evaluate((w) => window.__pomadeStores.useAppSettingsStore.getState().setProjectsPanelWidth(w), DEFAULT_WIDTH)
  })

  test('with an app tab in the main area, the side panel widens in one drag', async () => {
    await page.getByTestId('strip-app-hello-tab').click()
    await connectedFrame(page.getByTestId('app-frame-hello'))
    await page.getByTestId('strip-files').click()
    await expect(page.getByTestId('side-panel-files')).toBeVisible()
    await afterFiveFrames(page)

    await dragEdgeBy(DEFAULT_WIDTH)
    expect(await panelWidth()).toBe(2 * DEFAULT_WIDTH)
    await saveShot(SHOTS, page, 'files-wide-over-app-tab.png')
  })

  test('collapsing the side panel mid-drag ends the drag: app frames take the pointer again', async () => {
    await expect(page.getByTestId('side-panel')).toBeVisible()
    const widthBefore = await panelWidth()
    const start = await edge()
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 20, start.y, { steps: 5 })
    await expect(page.locator('body[data-column-resizing]')).toHaveCount(1)
    await expect(page.getByTestId('app-frame-hello')).toHaveCSS('pointer-events', 'none')

    // The shortcut collapses the side panel and takes the divider with it, button still down.
    await toggleSidePanelKeys(app)
    await expect(page.getByTestId('side-panel')).toBeHidden()
    await expect(page.getByTestId(DIVIDER)).toHaveCount(0)
    await page.mouse.up()

    await expect(page.locator('body[data-column-resizing]')).toHaveCount(0)
    await expect(page.getByTestId('app-frame-hello')).toHaveCSS('pointer-events', 'auto')
    expect(await page.evaluate(() => document.body.style.cursor + document.body.style.userSelect)).toBe('')
    expect(await panelWidth()).toBe(widthBefore + 20)

    // Opened again, the edge drags as before.
    await toggleSidePanelKeys(app)
    await expect(page.getByTestId(DIVIDER)).toBeVisible()
    await afterFiveFrames(page)
    await dragEdgeBy(-20)
    expect(await panelWidth()).toBe(widthBefore)
  })
})
