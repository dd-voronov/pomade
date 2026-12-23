// modules: core, projects, tabs
// T-409 e2e — an app opens another app's page (docs/HOST-API.md §4 `apps`, `apps.open`). Two copies of the
// hello fixture: `live-now` asks, `crew-app` is opened (a stand-in of Crew, with a group row). A click in
// one opens the other's screen for a group — the very frame the group's row and the app's own
// `screen.open` show — and its tab at a route: the tab, keyed tab or kept frame the app's own calls would
// open, navigated the same way, with the keyboard where the app's own call leaves it. Every refusal — a
// hidden frame, a missing or broken app, an undeclared screen or tab kind, an unknown project, a missing
// capability, a socket client — leaves the view exactly as it was.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import {
  activeProjectOf,
  activeTabOf,
  afterFiveFrames,
  callIn,
  connectedFrame,
  eventsOf,
  HELLO_DIR,
  markOf,
  openHelloFromMenu,
  routeOf,
  setActiveProject,
  tabsOf,
  type TabInfo
} from './fixtures/hello-app'
import { present } from './fixtures/assert'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const LIVE = 'live-now'
const CREW = 'crew-app'
const BROKEN = 'broken-app'
// Group ids as Pomade makes them (nanoid): one starts with "_".
const GROUP = '_pomGroup1'
const OTHER_GROUP = 'jobsGroup2'
const WORKSPACE = '__workspace__'
const OK = { ok: true, value: {} }

test.describe('T-409 an app opens another app\'s page', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string
  /** The asking app's tab, in alpha. */
  let live: Frame
  let liveTab: string
  /** The opened app's screen for `GROUP`. */
  let crew: Frame
  const dirs: string[] = []

  /** A copy of the hello fixture under another id. */
  async function helloAs(id: string, name: string, extra: Record<string, unknown>): Promise<string> {
    const dir = await tempDir(`pomade-${id}-`)
    dirs.push(dir)
    await fs.cp(HELLO_DIR, dir, { recursive: true })
    const file = join(dir, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
    await fs.writeFile(file, JSON.stringify({ ...manifest, id, name, shortcuts: [], ...extra }))
    return dir
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: Record<string, unknown>[] }
    await fs.writeFile(
      configPath,
      JSON.stringify({
        groups: [
          { id: GROUP, name: 'Pomade', order: 0 },
          { id: OTHER_GROUP, name: 'Job search', order: 1 }
        ],
        projects: [
          { ...config.projects[0], groupId: GROUP },
          { ...config.projects[1], groupId: OTHER_GROUP }
        ]
      })
    )
    const capabilities = ['project.read', 'files.read', 'tabs.open']
    // A command gives the app an identity on the socket.
    const commands = [{ name: 'live-now-test', entry: 'cli.mjs', title: 'Test command' }]
    const liveDir = await helloAs(LIVE, 'Live now', { capabilities, commands })
    await fs.writeFile(join(liveDir, 'cli.mjs'), '')
    const crewDir = await helloAs(CREW, 'Crew', { capabilities, groupRow: { title: 'First mate', screen: 'crew' } })
    // A dev link whose build has no entry file: installed, but Pomade cannot host it.
    const brokenDir = await helloAs(BROKEN, 'Broken', { entry: 'gone.html' })
    await fs.writeFile(join(fixture.userDataDir, 'app-links.json'), JSON.stringify({ links: [{ id: BROKEN, target: brokenDir }] }))
    // The plain fixture is the app without `tabs.open`.
    app = await launchApp(fixture, { POMADE_DEV_APPS: [liveDir, crewDir, HELLO_DIR].join(';') })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await openHelloFromMenu(page, LIVE)
    live = await connectedFrame(page.getByTestId(`app-frame-${LIVE}`))
    liveTab = present(await activeTabOf(page, alpha), 'the asking app\'s tab')
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true })
  })

  const screenHost = () => page.getByTestId('screen-host')
  const screenIframe = (id: string) => page.locator(`[data-testid="screen-slot"][data-screen-id="${id}"]`).getByTestId(`screen-frame-${CREW}`)
  const crewScreen = (key: string) => `${CREW}/crew/${key}`
  const screenIds = () => page.locator('[data-testid="screen-slot"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-screen-id')))
  const open = (frame: Frame, target: string, appPage: unknown) => callIn(frame, 'apps.open', { app: target, page: appPage })
  const crewTabs = async (projectId: string): Promise<TabInfo[]> => (await tabsOf(page, projectId)).filter((t) => t.appId === CREW)
  const paneFrame = (tabId: string) => connectedFrame(page.getByTestId(`app-pane-${tabId}`).locator('iframe'))
  /** What has the keyboard in Pomade's own document: the frame's test id and the tab whose pane holds it. */
  const pomadeFocus = () =>
    page.evaluate(() => {
      const el = document.activeElement
      return { testId: el?.getAttribute('data-testid') ?? '', pane: el?.closest('[data-testid^="app-pane-"]')?.getAttribute('data-testid') ?? '' }
    })

  /** The asking app's tab is in front, in alpha. */
  async function liveInFront(): Promise<void> {
    await setActiveProject(page, alpha)
    await page.evaluate(
      ({ project, tab }) => window.__pomadeStores.useTabsStore.getState().setActive(project, tab),
      { project: alpha, tab: liveTab }
    )
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect(page.getByTestId(`app-pane-${liveTab}`)).toBeVisible()
  }

  /** Everything a refused call may not move. */
  async function view(): Promise<unknown> {
    const projects = [alpha, beta, WORKSPACE]
    return {
      project: await activeProjectOf(page),
      active: await Promise.all(projects.map((p) => activeTabOf(page, p))),
      tabs: await Promise.all(projects.map((p) => tabsOf(page, p))),
      shown: await screenHost().getAttribute('data-shown'),
      screens: await screenIds(),
      focus: await pomadeFocus()
    }
  }

  /** The view once the keyboard has settled: a screen just left can answer late that it has it, and Pomade takes
   *  it back at its next look. */
  async function settledView(): Promise<unknown> {
    let settled: unknown
    await expect(async () => {
      settled = await view()
      await expectQuiet(async () => expect(await view()).toEqual(settled), 300, 50)
    }).toPass()
    return settled
  }

  /** A button in the asking app's tab that opens another app's page, clicked as the user clicks it. */
  async function clickToOpen(target: string, appPage: unknown): Promise<unknown> {
    await live.evaluate(
      ([t, p]) => {
        document.getElementById('open-other')?.remove()
        const b = document.createElement('button')
        b.id = 'open-other'
        b.textContent = 'Open in the other app'
        b.addEventListener('click', () => {
          void window.__hello.call('apps.open', { app: t, page: p }).then((r) => (b.dataset.answer = JSON.stringify(r)))
        })
        document.body.prepend(b)
      },
      [target, appPage] as const
    )
    await afterFiveFrames(page)
    await page.getByTestId(`app-pane-${liveTab}`).locator('iframe').contentFrame().locator('#open-other').click()
    const answer = () => live.evaluate(() => document.getElementById('open-other')?.dataset.answer ?? '')
    await expect.poll(answer).not.toBe('')
    const r = JSON.parse(await answer()) as { ok: boolean; value?: unknown; error?: unknown }
    return r.ok ? { ok: true, value: r.value } : { ok: false, error: r.error }
  }

  test('a click opens the other app\'s screen for a group, with the keyboard in it', async () => {
    await saveShot(SHOTS, page, '01-before.png')
    expect(await clickToOpen(CREW, { screen: { screen: 'crew', key: GROUP } })).toEqual(OK)
    await expect(screenHost()).toHaveAttribute('data-shown', crewScreen(GROUP))
    await expect(screenIframe(crewScreen(GROUP))).toBeVisible()
    await expect(page.getByTestId('tabstrip')).toBeHidden()
    crew = await connectedFrame(screenIframe(crewScreen(GROUP)))
    expect(await crew.evaluate(() => window.__hello.welcome)).toMatchObject({
      appId: CREW,
      surface: 'screen',
      screen: 'crew',
      key: GROUP,
      route: '',
      project: { id: WORKSPACE }
    })
    await expect.poll(async () => (await pomadeFocus()).testId).toBe(`screen-frame-${CREW}`)
    await expect.poll(() => crew.evaluate(() => document.activeElement?.id ?? '')).toBe('message')
    // The group's own row is the one in front, as after a click on it.
    await expect(page.locator('[data-project-row][data-active="true"]')).toHaveCount(0)
    await saveShot(SHOTS, page, '02-other-apps-screen.png')
  })

  test('the frame is the one the group row and the app\'s own call show: kept, navigated only by a route', async () => {
    const mark = await markOf(crew)
    await page.keyboard.type('Ship it')
    await liveInFront()
    expect(await open(live, CREW, { screen: { key: GROUP } })).toEqual(OK)
    await expect(screenIframe(crewScreen(GROUP))).toBeVisible()
    expect(await markOf(crew)).toBe(mark)
    expect(await crew.evaluate(() => (document.getElementById('message') as HTMLInputElement).value)).toBe('Ship it')
    expect(await eventsOf(crew, 'route.changed')).toEqual([])

    await liveInFront()
    expect(await open(live, CREW, { screen: { screen: 'crew', key: GROUP, route: 'card/3' } })).toEqual(OK)
    await expect.poll(() => routeOf(crew)).toBe('card/3')
    expect(await eventsOf(crew, 'route.changed')).toEqual([{ route: 'card/3' }])

    await liveInFront()
    await page.getByTestId(`group-row-${GROUP}-${CREW}`).click()
    await expect(screenHost()).toHaveAttribute('data-shown', crewScreen(GROUP))
    expect(await callIn(crew, 'screen.open', { screen: 'crew', key: GROUP })).toEqual(OK)
    expect(await markOf(crew)).toBe(mark)
    expect(await screenIds()).toEqual([crewScreen(GROUP)])

    // Another group is another frame.
    await liveInFront()
    expect(await open(live, CREW, { screen: { key: OTHER_GROUP } })).toEqual(OK)
    await expect(screenHost()).toHaveAttribute('data-shown', crewScreen(OTHER_GROUP))
    expect(await screenIds()).toEqual([crewScreen(GROUP), crewScreen(OTHER_GROUP)])
  })

  test('a click opens the other app\'s tab at a route; the next route navigates that tab', async () => {
    await liveInFront()
    expect(await clickToOpen(CREW, { tab: { route: 'roadmap/T-001' } })).toEqual(OK)
    await expect.poll(async () => (await crewTabs(alpha)).map((t) => [t.route, t.title])).toEqual([['roadmap/T-001', 'Crew']])
    const tab = (await crewTabs(alpha))[0]
    expect(await activeTabOf(page, alpha)).toBe(tab.id)
    expect(await activeProjectOf(page)).toBe(alpha)
    const frame = await paneFrame(tab.id)
    expect(await frame.evaluate(() => window.__hello.welcome)).toMatchObject({ appId: CREW, surface: 'tab', route: 'roadmap/T-001', project: { id: alpha } })
    await saveShot(SHOTS, page, '03-other-apps-tab.png')

    const mark = await markOf(frame)
    await liveInFront()
    expect(await open(live, CREW, { tab: { route: 'roadmap/T-002' } })).toEqual(OK)
    await expect.poll(() => routeOf(frame)).toBe('roadmap/T-002')
    expect(await markOf(frame)).toBe(mark)
    expect(await crewTabs(alpha)).toHaveLength(1)

    // A strip icon's route is that icon's tab, as for the app's own call.
    await liveInFront()
    expect(await open(live, CREW, { tab: { route: 'board' } })).toEqual(OK)
    await expect.poll(async () => (await crewTabs(alpha)).map((t) => t.icon ?? null).sort()).toEqual(['both', null])
    // The asking app's own tabs are untouched.
    expect((await tabsOf(page, alpha)).filter((t) => t.appId === LIVE).map((t) => t.id)).toEqual([liveTab])
  })

  test('a keyed tab in another project: that project comes in front; opened again it is the same frame', async () => {
    const keyed = { key: 'output:r1', kind: 'output', route: 'output/r1', projectId: beta }
    await liveInFront()
    expect(await open(live, CREW, { tab: keyed })).toEqual(OK)
    await expect.poll(() => activeProjectOf(page)).toBe(beta)
    await expect.poll(async () => (await crewTabs(beta)).map((t) => [t.route, t.title])).toEqual([['output/r1', 'Output']])
    const tab = (await crewTabs(beta))[0]
    const frame = await paneFrame(tab.id)
    expect(await frame.evaluate(() => window.__hello.welcome)).toMatchObject({ key: 'output:r1', kind: 'output', route: 'output/r1' })
    const mark = await markOf(frame)

    await liveInFront()
    expect(await open(live, CREW, { tab: { ...keyed, route: 'output/r1/end', title: 'Deploy · output' } })).toEqual(OK)
    await expect.poll(() => routeOf(frame)).toBe('output/r1/end')
    expect(await markOf(frame)).toBe(mark)
    // The app's own call reaches the same tab.
    expect(await callIn(frame, 'tabs.openApp', { key: 'output:r1', route: 'output/r1' })).toEqual(OK)
    await expect.poll(() => routeOf(frame)).toBe('output/r1')
    expect((await crewTabs(beta)).map((t) => [t.id, t.title])).toEqual([[tab.id, 'Deploy · output']])
  })

  test('the keyboard is where the app\'s own call leaves it', async () => {
    /** From the asking app's focused button, open the keyed tab `key`; where the keyboard is once it is in front. */
    const focusAfter = async (key: string, method: string, params: unknown) => {
      await liveInFront()
      await page.getByTestId(`app-pane-${liveTab}`).locator('iframe').contentFrame().locator('#copy').focus()
      expect(await callIn(live, method, params)).toEqual(OK)
      const idOf = () =>
        page.evaluate(
          ([p, k]) => window.__pomadeStores.useTabsStore.getState().tabsFor(p).find((t) => (t as { key?: string }).key === k)?.id ?? '',
          [alpha, key] as const
        )
      await expect.poll(idOf).not.toBe('')
      const tabId = await idOf()
      await expect.poll(() => activeTabOf(page, alpha)).toBe(tabId)
      await paneFrame(tabId)
      await afterFiveFrames(page)
      const { pane } = await pomadeFocus()
      return { inOpenedTab: pane === `app-pane-${tabId}`, inAskingTab: pane === `app-pane-${liveTab}` }
    }
    const own = await focusAfter('focus-own', 'tabs.openApp', { key: 'focus-own' })
    const other = await focusAfter('focus-other', 'apps.open', { app: CREW, page: { tab: { key: 'focus-other' } } })
    expect(other).toEqual(own)
  })

  test('from the overlay: it closes behind the screen, which has the keyboard', async () => {
    await liveInFront()
    expect(await callIn(live, 'overlay.open', { route: 'quick-add' })).toEqual(OK)
    const overlay = await connectedFrame(page.getByTestId(`overlay-frame-${LIVE}`))
    // Not awaited in the frame: the overlay goes away with the call.
    await overlay.evaluate(
      ([target, key]) => void window.__hello.call('apps.open', { app: target, page: { screen: { key } } }),
      [CREW, GROUP] as const
    )
    await expect(screenHost()).toHaveAttribute('data-shown', crewScreen(GROUP))
    await expect(page.getByTestId('app-overlay')).toHaveCount(0)
    await expect.poll(async () => (await pomadeFocus()).testId).toBe(`screen-frame-${CREW}`)
  })

  test('from a screen: a tab without a project opens in the Workspace project, as the app\'s own call does', async () => {
    // The opened app's screen asks back.
    expect(await open(crew, LIVE, { tab: { route: 'sessions' } })).toEqual(OK)
    await expect.poll(() => activeProjectOf(page)).toBe(WORKSPACE)
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect.poll(async () => (await tabsOf(page, WORKSPACE)).filter((t) => t.appId === LIVE).map((t) => t.route)).toEqual(['sessions'])
  })

  test('from the panel: a tab without a project opens in the project in front', async () => {
    await setActiveProject(page, beta)
    await page.getByTestId(`strip-app-${LIVE}-panel`).click()
    const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${LIVE}-panel`))
    const before = (await crewTabs(beta)).length
    expect(await open(panel, CREW, { tab: { route: 'from-panel' } })).toEqual(OK)
    await expect.poll(async () => (await crewTabs(beta)).length).toBe(before + 1)
    expect(await activeProjectOf(page)).toBe(beta)
  })

  test('the app\'s own id opens its own page', async () => {
    await liveInFront()
    expect(await open(live, LIVE, { tab: { route: 'roadmap/T-009' } })).toEqual(OK)
    await expect.poll(() => routeOf(live)).toBe('roadmap/T-009')
    expect(await open(live, LIVE, { screen: { key: GROUP } })).toEqual(OK)
    await expect(screenHost()).toHaveAttribute('data-shown', `${LIVE}/crew/${GROUP}`)
    await expect.poll(async () => (await pomadeFocus()).testId).toBe(`screen-frame-${LIVE}`)
  })

  test('every refusal is readable, opens nothing and leaves the view as it was', async () => {
    await liveInFront()
    const before = await settledView()
    const refusals: [string, unknown, string, string][] = [
      ['nope-app', { screen: { key: GROUP } }, 'app-absent', 'The app "nope-app" is not installed'],
      ['nope-app', { tab: { projectId: beta } }, 'app-absent', 'The app "nope-app" is not installed'],
      [BROKEN, { screen: { key: GROUP } }, 'app-absent', 'The app "broken-app" is not available: The entry file "gone.html" is missing'],
      [BROKEN, { tab: { projectId: beta } }, 'app-absent', 'The app "broken-app" is not available: The entry file "gone.html" is missing'],
      [CREW, { screen: { screen: 'nope', key: GROUP } }, 'not-found', 'The app "crew-app": No screen "nope" in the manifest\'s "screens"'],
      [CREW, { tab: { key: 'a', kind: 'nope', projectId: beta } }, 'invalid-params', 'The app "crew-app": No tab kind "nope" in the manifest\'s "tabKinds"'],
      [CREW, { tab: { route: 'x', projectId: 'no-such-project' } }, 'not-found', 'No project "no-such-project"'],
      [CREW, { tab: {}, screen: {} }, 'invalid-params', '"page": a page must have exactly one of "tab" and "screen"'],
      [CREW, { screen: { key: '' } }, 'invalid-params', '"page": "screen": "key" must match ^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,127}$']
    ]
    for (const [target, appPage, code, message] of refusals) {
      expect(await open(live, target, appPage), message).toEqual({ ok: false, error: { code, message } })
    }
    await expectQuiet(async () => expect(await view()).toEqual(before), 400)
  })

  test('a hidden frame is refused, for a tab and a screen alike', async () => {
    // Behind the other app's screen, then behind another project.
    await liveInFront()
    expect(await open(live, CREW, { screen: { key: GROUP } })).toEqual(OK)
    await expect(screenIframe(crewScreen(GROUP))).toBeVisible()
    const refusedWhileHidden = async () => {
      const before = await settledView()
      for (const appPage of [{ screen: { key: OTHER_GROUP } }, { tab: { route: 'hidden', projectId: beta } }, { tab: { route: 'hidden' } }]) {
        expect(await open(live, CREW, appPage)).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
      }
      await expectQuiet(async () => expect(await view()).toEqual(before), 400)
    }
    await refusedWhileHidden()
    await setActiveProject(page, beta)
    await refusedWhileHidden()
  })

  test('an app without tabs.open, and a socket client, are refused', async () => {
    await setActiveProject(page, beta)
    await openHelloFromMenu(page)
    const plain = await connectedFrame(page.getByTestId('app-frame-hello'))
    const before = await settledView()
    for (const appPage of [{ screen: { key: GROUP } }, { tab: {} }]) {
      expect(await open(plain, CREW, appPage)).toMatchObject({ ok: false, error: { code: 'capability-denied' } })
    }
    await waitForSocket(fixture.userDataDir, LIVE)
    const command = await clientAs(fixture.userDataDir, LIVE, 'command')
    await expect(command.apps.open(CREW, { screen: { key: GROUP } })).rejects.toMatchObject({ code: 'capability-denied' })
    await expect(command.apps.open(CREW, { tab: {} })).rejects.toMatchObject({ code: 'capability-denied' })
    command.close()
    await expectQuiet(async () => expect(await view()).toEqual(before), 400)
  })
})
