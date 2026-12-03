// modules: core, tabs
// T-331 e2e — a call that names no project acts in the calling surface's own project (docs/HOST-API.md
// §4 "tabs.open", docs/PLATFORM.md rule 9): a tab frame's is its tab's project, even while another project
// is in front, and it leaves the project in front where it is; a panel frame's is the active project; a
// call that names a project still acts there and brings it forward. Driven through the raw-protocol
// conformance fixture (e2e/fixtures/apps/hello, copied with `tabs.open`).

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import {
  activeProjectOf,
  callIn,
  connectedFrame,
  HELLO_DIR,
  openHelloFromMenu,
  setActiveProject,
  tabsOf
} from './fixtures/hello-app'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP = 'hello-own'

test.describe('T-331 an app tab acts in its own project', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let dir: string
  let alpha: string
  let beta: string
  let alphaFrame: Frame

  const kinds = async (projectId: string): Promise<string[]> => (await tabsOf(page, projectId)).map((t) => t.kind)
  const count = async (projectId: string, kind: string): Promise<number> => (await kinds(projectId)).filter((k) => k === kind).length

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    dir = await tempDir(`pomade-${APP}-`)
    await fs.cp(HELLO_DIR, dir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: APP, name: APP, capabilities: ['project.read', 'files.read', 'tabs.open'] })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: dir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    // The app's tab lives in Alpha; Beta is in front.
    await page.getByTestId(`project-${alpha}`).click()
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
    await openHelloFromMenu(page, APP)
    const tab = (await tabsOf(page, alpha)).find((t) => t.kind === 'app')
    expect(tab, 'an app tab in alpha').toBeDefined()
    alphaFrame = await connectedFrame(page.getByTestId(`app-pane-${tab!.id}`).locator('iframe'))
    await setActiveProject(page, beta)
    await expect.poll(() => activeProjectOf(page)).toBe(beta)
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  test('tabs.openFile without a project opens in the tab\'s project; the project in front stays in front', async () => {
    const betaBefore = await kinds(beta)
    expect(await callIn(alphaFrame, 'tabs.openFile', { path: 'Projects/alpha/notes.txt' })).toEqual({ ok: true, value: {} })
    await expect.poll(() => count(alpha, 'doc')).toBe(1)
    expect(await kinds(beta)).toEqual(betaBefore)
    expect(await activeProjectOf(page)).toBe(beta)
  })

  test('tabs.openApp without a project does the same', async () => {
    const betaBefore = await kinds(beta)
    expect(await callIn(alphaFrame, 'tabs.openApp', { route: 'elsewhere' })).toEqual({ ok: true, value: {} })
    await expect.poll(() => tabsOf(page, alpha).then((t) => t.some((x) => x.kind === 'app' && x.route === 'elsewhere'))).toBe(true)
    expect(await kinds(beta)).toEqual(betaBefore)
    expect(await activeProjectOf(page)).toBe(beta)
  })

  test('project.getActive still reports the project in front', async () => {
    const result = await callIn(alphaFrame, 'project.getActive')
    expect(result.ok && (result.value as { id: string }).id).toBe(beta)
  })

  test('a call that names a project acts there and brings it forward', async () => {
    expect(await callIn(alphaFrame, 'tabs.openFile', { path: 'Projects/beta/README.md', projectId: beta })).toEqual({ ok: true, value: {} })
    await expect.poll(() => count(beta, 'doc')).toBe(1)
    expect(await count(alpha, 'doc')).toBe(1)
    expect(await callIn(alphaFrame, 'tabs.openFile', { path: 'Projects/alpha/README.md', projectId: alpha })).toEqual({ ok: true, value: {} })
    await expect.poll(() => count(alpha, 'doc')).toBe(2)
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
  })

  test('a panel frame\'s call without a project acts in the active project', async () => {
    await setActiveProject(page, beta)
    await page.getByTestId(`strip-app-${APP}-panel`).click()
    const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${APP}-panel`))
    expect(await callIn(panel, 'tabs.openFile', { path: 'Projects/beta/data.csv' })).toEqual({ ok: true, value: {} })
    await expect.poll(() => count(beta, 'doc')).toBe(2)
    expect(await count(alpha, 'doc')).toBe(2)
    expect(await activeProjectOf(page)).toBe(beta)
  })
})
