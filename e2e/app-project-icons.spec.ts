// modules: core, projects
// T-408 e2e — apps get each project's and group's icon (docs/HOST-API.md §4 "project.read"):
// `project.list` gives the icon the Projects panel shows — an emoji as a glyph, a library mark as a
// one-colour SVG picture, a chosen picture as a 128 px square cropped to its middle, none as null —
// and a picture loads inside the app's frame under a strict Content-Security-Policy of its own.
// `project.updated` says `icon` — alone — when a project's icon is chosen, changed or taken away. Driven
// through the raw-protocol hello fixture, copied with a strict CSP. Set POMADE_TEST_SHOTS=<dir> for
// screenshots. LIGHT partition: no terminal panes.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, eventsOf, HELLO_DIR, openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { tempDir } from './fixtures/temp'

const SHOTS = shotsDir(__filename)
/** Three bands across a 400 × 200 picture: red, green, blue. Its middle square is all green; a square off
 *  the middle, or the whole picture squeezed, shows red or blue at its edges. */
const BANDS_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
  '<rect width="100" height="200" fill="#ff0000"/><rect x="100" width="200" height="200" fill="#00ff00"/>' +
  '<rect x="300" width="100" height="200" fill="#0000ff"/></svg>'
const PICTURE = '.pomade/assets/0123456789abcdef.svg'
const CSP = "default-src 'self'; img-src 'self' data:"

type Icon = { kind: 'emoji'; text: string } | { kind: 'picture'; url: string; tint: boolean } | null
interface Listed {
  groups: { id: string; icon: Icon }[]
  projects: { id: string; icon: Icon }[]
}

test.describe('T-408 apps get each project icon', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let helloDir: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    await fs.mkdir(join(fixture.workspaceRoot, '.pomade/assets'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, PICTURE), BANDS_SVG)
    helloDir = await tempDir('pomade-hello-icons-')
    await fs.cp(HELLO_DIR, helloDir, { recursive: true })
    const html = await fs.readFile(join(helloDir, 'index.html'), 'utf8')
    await fs.writeFile(
      join(helloDir, 'index.html'),
      html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: helloDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (helloDir) await fs.rm(helloDir, { recursive: true, force: true })
  })

  async function helloTab(): Promise<Frame> {
    if ((await page.getByTestId('app-frame-hello').count()) === 0) await openHelloFromMenu(page)
    return connectedFrame(page.getByTestId('app-frame-hello'))
  }

  /** Change the workspace as the Projects panel's icon picker does. */
  const store = (patch: { group?: unknown; project?: [string, unknown] }): Promise<void> =>
    page.evaluate((p) => {
      const ws = window.__pomadeStores.useWorkspaceStore.getState()
      if (p.group) ws.addGroup(p.group as never)
      if (p.project) ws.updateProject(p.project[0], p.project[1] as never)
    }, patch)

  async function listed(tab: Frame): Promise<Listed> {
    const r = await callIn(tab, 'project.list')
    expect(r.ok).toBe(true)
    return (r as { value: Listed }).value
  }

  /** The picture as the frame draws it: its size and the colour at three points across its middle row. */
  const drawn = (tab: Frame, url: string): Promise<{ w: number; h: number; at: number[][] }> =>
    tab.evaluate(async (src) => {
      const img = new Image()
      img.src = src
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const px = (x: number): number[] => [...ctx.getImageData(x, 64, 1, 1).data.slice(0, 3)]
      return { w: img.naturalWidth, h: img.naturalHeight, at: [px(4), px(64), px(123)] }
    }, url)

  /** A screenshot of the frame drawing `icons` as an app would (the last, none: its own default), when
   *  POMADE_TEST_SHOTS is set. */
  async function shootIcons(tab: Frame, icons: Icon[]): Promise<void> {
    if (!SHOTS) return
    await tab.evaluate((all) => {
      const row = document.createElement('div')
      row.id = 'icons'
      row.style.cssText = 'display:flex;gap:16px;align-items:center;padding:16px;font-size:32px'
      for (const icon of all) {
        const el = document.createElement('span')
        el.style.cssText = 'width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center;color:#5b5bd6'
        if (icon === null) el.textContent = 'Be'
        else if (icon.kind === 'emoji') el.textContent = icon.text
        else if (!icon.tint) el.style.cssText += `;background:url("${icon.url}") center/cover;border-radius:8px`
        else el.style.cssText += `;background-color:currentColor;mask:url("${icon.url}") center/contain no-repeat`
        row.append(el)
      }
      document.body.prepend(row)
    }, icons)
    await saveShot(SHOTS, page.getByTestId('app-frame-hello'), 'icons-in-frame')
    await tab.evaluate(() => document.getElementById('icons')?.remove())
  }

  test('project.list gives each icon as the Projects panel shows it; a picture loads in the frame', async () => {
    const { alpha, beta } = fixture.projects
    await store({ group: { id: 'g-tools', name: 'Tools', order: 0, icon: 'lib:usecase-music' } })
    await store({ project: [alpha, { icon: '🚀', groupId: 'g-tools' }] })
    await store({ project: [beta, { image: PICTURE }] })
    await setActiveProject(page, alpha)
    const tab = await helloTab()

    const list = await listed(tab)
    expect(list.projects.find((p) => p.id === alpha)?.icon).toEqual({ kind: 'emoji', text: '🚀' })
    const mark = list.groups.find((g) => g.id === 'g-tools')?.icon
    expect(mark).toMatchObject({ kind: 'picture', tint: true, url: expect.stringMatching(/^data:image\/svg\+xml,/) })
    const picture = list.projects.find((p) => p.id === beta)?.icon
    expect(picture).toMatchObject({ kind: 'picture', tint: false, url: expect.stringMatching(/^data:image\/webp;base64,/) })

    // The picture is the panel's square crop: 128 px, the middle of the picture, green edge to edge.
    const square = await drawn(tab, (picture as { url: string }).url)
    expect({ w: square.w, h: square.h }).toEqual({ w: 128, h: 128 })
    const near = (got: number[], want: number[]): boolean => got.every((v, i) => Math.abs(v - want[i]) < 40)
    expect(square.at.every((rgb) => near(rgb, [0, 255, 0]))).toBe(true)
    // The mark loads too, under the frame's own policy.
    expect((await drawn(tab, (mark as { url: string }).url)).w).toBeGreaterThan(0)

    await shootIcons(tab, [list.projects.find((p) => p.id === alpha)!.icon, picture!, mark!, null])
  })

  test('project.updated says icon when an icon is chosen, changed or taken away', async () => {
    const { alpha, beta } = fixture.projects
    const tab = await helloTab()
    expect(await callIn(tab, 'events.subscribe', { name: 'project.updated' })).toEqual({ ok: true, value: {} })
    const iconUpdates = async (): Promise<{ id: string; icon: Icon; changes: string[] }[]> =>
      ((await eventsOf(tab, 'project.updated')) as { project: { id: string; icon: Icon }; changes: string[] }[]).map((e) => ({
        id: e.project.id,
        icon: e.project.icon,
        changes: e.changes
      }))

    await store({ project: [alpha, { icon: '🧪' }] })
    await expect.poll(iconUpdates).toEqual([{ id: alpha, icon: { kind: 'emoji', text: '🧪' }, changes: ['icon'] }])

    // An emoji taken away leaves the picture beneath it; then the picture goes too.
    await store({ project: [alpha, { image: PICTURE }] })
    await store({ project: [alpha, { icon: undefined }] })
    await store({ project: [alpha, { image: undefined, groupId: undefined }] })
    await expect.poll(async () => (await iconUpdates()).length).toBe(4)
    const [, toPicture, ungrouped, toNone] = await iconUpdates()
    expect(toPicture).toMatchObject({ id: alpha, icon: { kind: 'picture', tint: false }, changes: ['icon'] })
    // A regroup and an icon change at once are two events: the icon's alone, for apps on an older kit.
    expect([ungrouped, toNone]).toEqual([
      { id: alpha, icon: null, changes: ['group'] },
      { id: alpha, icon: null, changes: ['icon'] }
    ])

    // A change of anything else carries the icon as it is.
    await store({ project: [beta, { visibleAgents: ['claude'] }] })
    await expect.poll(async () => (await iconUpdates()).length).toBe(5)
    expect((await iconUpdates())[4]).toMatchObject({ id: beta, icon: { kind: 'picture', tint: false }, changes: ['agents'] })
  })
})
