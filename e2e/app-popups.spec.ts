// modules: core, terminal, editor
// T-402 e2e — popups over an app's screen (docs/HOST-API.md §4 `popups`). A copy of the hello fixture
// with `tabs.open` opens its `crew` screen (a stand-in of Crew's Group Leader, which draws its card where
// Pomade says) and asks for popups: a terminal alone — the very tab of its project, kept running, its
// pane lent and given back; the app's card with a terminal and two files beside it, a stack in a fixed
// order with one open and the others rolled up; the divider and a dragged header, both kept per card;
// a file alone in Pomade's own viewer; "Open in project" landing on the same tab; refusals; a closed
// tab leaving the popups. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, eventsOf, HELLO_DIR, openHelloFromMenu, tabsOf } from './fixtures/hello-app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { present } from './fixtures/assert'

const SHOTS = shotsDir(__filename)
const APP_ID = 'crewish'
const SCREEN = `${APP_ID}/crew/alpha`

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface State {
  main: { kind: string; key?: string; tabId?: string; path?: string } | null
  beside: { kind: string; tabId?: string; path?: string }[]
  open: number
  swapped: boolean
  expanded: string | null
  card: { left: number; top: number; width: number; height: number } | null
}

test.describe('T-402 popups over an app screen', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tab: Frame
  let screen: Frame
  let appDir: string
  let term: string
  let mountId: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'), { recursive: true })
    await fs.writeFile(
      join(fixture.workspaceRoot, 'Projects/alpha/docs/limits.md'),
      '# Limits on the roster page\n\nThe page answers one question: is there room to start more work now?\n\n## What it shows\n\n- How much of the week is used, in percent.\n- When it resets.\n'
    )
    await fs.writeFile(join(fixture.workspaceRoot, 'loose.md'), '# Loose\n\nA file of no project.\n')
    appDir = await tempDir('pomade-crewish-app-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: APP_ID, name: 'Crewish', shortcuts: [], capabilities: ['tabs.open', 'project.read'] })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    // Room for a card and a stack side by side, as on a laptop screen.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1440)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await openHelloFromMenu(page, APP_ID)
    tab = await connectedFrame(page.getByTestId(`app-frame-${APP_ID}`))
    // A terminal of the alpha project: the tab a popup shows.
    expect(await callIn(tab, 'tabs.openTerminal', { cwd: 'Projects/alpha', title: 'Limits on the roster page' })).toMatchObject({ ok: true })
    await expect.poll(async () => (await tabsOf(page, fixture.projects.alpha)).find((t) => t.title === 'Limits on the roster page')?.id ?? '').not.toBe('')
    term = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.title === 'Limits on the roster page')!.id
    await expect(page.getByTestId(`terminal-${term}`)).toBeVisible()
    mountId = present(await page.getByTestId(`terminal-${term}`).getAttribute('data-mount-id'), 'the mount id')
    // Back to the app's tab, which opens the screen.
    await page.getByTestId('tabstrip').getByText('Crewish').click()
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    screen = await connectedFrame(page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`).getByTestId(`screen-frame-${APP_ID}`))
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  const layer = () => page.locator(`[data-testid="popup-layer"][data-screen-id="${SCREEN}"]`)
  const popups = () => layer().getByTestId('popup')
  const rolled = () => layer().getByTestId('popup-rolled')
  const box = async (loc: ReturnType<Page['locator']>, what: string): Promise<Box> => present(await loc.boundingBox(), what)
  const frameBox = () => box(page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`), 'the screen frame')
  const paneBodyIn = (where: string) => page.locator(`${where} [data-pane-body="${term}"]`)
  const open = async (params: unknown): Promise<State> => {
    const r = await callIn(screen, 'popups.open', params)
    expect(r.ok, JSON.stringify(r)).toBe(true)
    return r.value as State
  }
  const heard = async (): Promise<State | undefined> => (await eventsOf(screen, 'popups.changed')).at(-1) as State | undefined
  /** Type a command into the terminal, once it has the keyboard, and wait for the file it writes. */
  async function runInTerminal(file: string): Promise<void> {
    await expect(page.getByTestId(`terminal-${term}`).getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
    await page.keyboard.type(`echo ran > ${file}`)
    await page.keyboard.press('Enter')
    await expect.poll(() => fs.readFile(join(fixture.workspaceRoot, 'Projects/alpha', file), 'utf8').catch(() => '')).toBe('ran\n')
  }

  test('a terminal alone: the very tab, centred 820 wide, kept running; × gives the pane back', async () => {
    const state = await open({ main: { kind: 'terminal', tabId: term } })
    expect(state).toMatchObject({ main: { kind: 'terminal', tabId: term }, beside: [], open: -1, card: null })
    await expect(popups()).toHaveCount(1)
    const pop = popups().first()
    await expect(pop).toHaveAttribute('data-kind', 'terminal')
    await expect(pop.getByTestId('popup-title')).toHaveText('Limits on the roster page')
    // The same xterm, moved into the popup — not a copy.
    await expect(paneBodyIn('[data-testid="popup-body"]')).toHaveCount(1)
    await expect(pop.getByTestId(`terminal-${term}`)).toHaveAttribute('data-mount-id', mountId)
    // Centred in the area the app gave — 24 px in from the frame's left and from its list — 820 wide at most.
    const f = await frameBox()
    const listLeft = await screen.evaluate(() => document.querySelector('.screen-side')!.getBoundingClientRect().left)
    const area = { left: f.x + 24, right: f.x + listLeft - 24 }
    const p = await box(pop, 'the popup')
    expect(p.width).toBe(Math.min(820, area.right - area.left))
    expect(Math.abs(p.x - area.left - (area.right - (p.x + p.width)))).toBeLessThanOrEqual(1)
    // It has the keyboard, and runs.
    await runInTerminal('popup-one.txt')
    await saveShot(SHOTS, page, '01-terminal-popup.png')

    await pop.getByTestId('popup-close').click()
    await expect(popups()).toHaveCount(0)
    await expect.poll(async () => (await heard())?.main ?? null).toBeNull()
    await expect(paneBodyIn(`[data-testid="pane-${term}"]`)).toHaveCount(1)
    await expect(page.getByTestId(`terminal-${term}`)).toHaveAttribute('data-mount-id', mountId)
  })

  test('the card with a terminal and two files beside: a stack in fixed order, one open, the list hidden', async () => {
    let state = await open({ main: { kind: 'card', key: 'AGNT-31' }, beside: { kind: 'file', path: 'Projects/alpha/docs/limits.md' } })
    state = await open({ beside: { kind: 'terminal', tabId: term } })
    state = await open({ beside: { kind: 'file', path: 'Projects/alpha/README.md' } })
    expect(state.beside).toEqual([
      { kind: 'terminal', tabId: term },
      { kind: 'file', path: 'Projects/alpha/docs/limits.md' },
      { kind: 'file', path: 'Projects/alpha/README.md' }
    ])
    expect(state.open).toBe(2)
    await expect(rolled()).toHaveCount(2)
    await expect(rolled().nth(0)).toHaveAttribute('data-kind', 'terminal')
    await expect(rolled().nth(1)).toContainText('limits.md')
    await expect(popups()).toHaveCount(1)
    await expect(popups().first()).toHaveAttribute('data-kind', 'file')
    await expect(popups().first().getByTestId('popup-title')).toHaveText('README.md')
    await expect(popups().first()).toContainText('Alpha project.')
    // The app hid its list once something opened beside the card, and drew the card where Pomade said.
    await expect.poll(() => screen.evaluate(() => (document.querySelector('.screen-side') as HTMLElement).hidden)).toBe(true)
    await expect.poll(async () => (await heard())?.card?.left ?? -1).toBe(24)
    const s = present(await heard(), 'the state')
    const f = await frameBox()
    const card = await box(page.locator(`[data-screen-id="${SCREEN}"] iframe`).contentFrame().locator('#card'), 'the card')
    const beside = await box(layer().getByTestId('popup-beside'), 'the stack')
    const divider = await box(layer().getByTestId('popup-divider'), 'the divider')
    expect(card).toEqual({ x: f.x + s.card!.left, y: f.y + s.card!.top, width: s.card!.width, height: s.card!.height })
    // Card, divider and stack meet exactly; both sides are as tall.
    expect(card.x + card.width).toBe(divider.x)
    expect(divider.x + divider.width).toBe(beside.x)
    expect(card.height).toBe(beside.height)
    expect(card.y).toBe(beside.y)
    // The popup files are no tabs of the project's strip.
    await expect(page.getByTestId('tabstrip').getByText('README.md')).toHaveCount(0)
    await saveShot(SHOTS, page, '02-card-file-open.png')

    // A click on the terminal's line opens it in its place; the files roll up under it, in order.
    await rolled().nth(0).getByTestId('popup-unroll').click()
    await expect(popups().first()).toHaveAttribute('data-kind', 'terminal')
    await expect(rolled()).toHaveCount(2)
    await expect(rolled().nth(0)).toContainText('limits.md')
    await expect(rolled().nth(1)).toContainText('README.md')
    await expect(popups().first().getByTestId(`terminal-${term}`)).toHaveAttribute('data-mount-id', mountId)
    await expect.poll(async () => (await heard())?.open).toBe(0)
    await saveShot(SHOTS, page, '03-card-terminal-files-rolled.png')

    // A rolled line's × closes that one only.
    await rolled().nth(1).getByTestId('popup-rolled-close').click()
    await expect(rolled()).toHaveCount(1)
    await expect.poll(async () => (await heard())?.beside.length).toBe(2)
  })

  test('the divider and a dragged header: both kept per card', async () => {
    const before = await box(layer().getByTestId('popup-beside'), 'the stack')
    const cardBefore = present((await heard())?.card, 'the card').width
    const divider = await box(layer().getByTestId('popup-divider'), 'the divider')
    await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2)
    await page.mouse.down()
    await page.mouse.move(divider.x - 150, divider.y + divider.height / 2, { steps: 8 })
    await page.mouse.up()
    const after = await box(layer().getByTestId('popup-beside'), 'the stack')
    expect(after.width).toBeGreaterThan(before.width + 100)
    await expect.poll(async () => (await heard())?.card?.width).toBe(cardBefore - (after.width - before.width))
    // The app's card follows: it ends where the divider starts.
    const card = page.locator(`[data-screen-id="${SCREEN}"] iframe`).contentFrame().locator('#card')
    const dividerNow = await box(layer().getByTestId('popup-divider'), 'the divider')
    await expect.poll(async () => {
      const b = await card.boundingBox()
      return b ? b.x + b.width : -1
    }).toBe(dividerNow.x)

    // The stack's header dragged left past a quarter of the area: the sides swap.
    const head = layer().getByTestId('popup-beside').getByTestId('popup-header')
    const h = await box(head, 'the header')
    await page.mouse.move(h.x + 120, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(h.x - 500, h.y + h.height / 2, { steps: 10 })
    await page.mouse.up()
    await expect(layer()).toHaveAttribute('data-swapped', 'true')
    await expect.poll(async () => (await heard())?.swapped).toBe(true)
    const stack = await box(layer().getByTestId('popup-beside'), 'the stack')
    const f = await frameBox()
    expect(stack.x).toBe(f.x + 24)
    await expect.poll(async () => (await heard())?.card?.left ?? 0).toBeGreaterThan(stack.x - f.x + stack.width)
    await saveShot(SHOTS, page, '04-swapped.png')

    // Another card has nothing beside it, unswapped; going back brings the stack, the side and the divider.
    let state = await open({ main: { kind: 'card', key: 'AGNT-32' } })
    expect(state).toMatchObject({ beside: [], swapped: false })
    await expect(layer().getByTestId('popup-beside')).toHaveCount(0)
    state = await open({ main: { kind: 'card', key: 'AGNT-31' } })
    expect(state.swapped).toBe(true)
    expect(state.beside).toHaveLength(2)
    expect((await box(layer().getByTestId('popup-beside'), 'the stack')).width).toBe(stack.width)
  })

  test('a file alone in Pomade’s own viewer; Esc closes it', async () => {
    await open({ main: { kind: 'file', path: 'Projects/alpha/docs/limits.md' } })
    await expect(popups()).toHaveCount(1)
    const pop = popups().first()
    await expect(pop).toHaveAttribute('data-kind', 'file')
    await expect(pop.getByTestId('popup-title')).toHaveText('limits.md')
    await expect(pop).toContainText('is there room to start more work now?')
    // The popup's header names the file, its path under it; the viewer's own header gives way.
    await expect(pop.getByTestId('popup-path')).toHaveText('Projects/alpha/docs/limits.md')
    await expect(pop.getByTestId('editor-title')).toHaveCount(0)
    expect((await box(pop, 'the popup')).width).toBeLessThanOrEqual(820)
    await saveShot(SHOTS, page, '05-file-popup.png')
    await pop.getByTestId('popup-header').click()
    await page.keyboard.press('Escape')
    await expect(popups()).toHaveCount(0)
    // Its popup's own tab is gone with it.
    await expect.poll(async () => (await tabsOf(page, fixture.projects.alpha)).some((t) => t.title === 'limits.md')).toBe(false)
  })

  test('"Open in project": the same terminal tab in its project; back on the screen it is in the popup again', async () => {
    await open({ main: { kind: 'card', key: 'AGNT-31' }, beside: { kind: 'terminal', tabId: term } })
    await popups().first().getByTestId('popup-open-in-project').click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', '')
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toHaveAttribute('data-active', 'true')
    await expect(page.getByTestId(`pane-${term}`)).toHaveAttribute('data-visible', 'true')
    await expect(paneBodyIn(`[data-testid="pane-${term}"]`)).toHaveCount(1)
    await expect(page.getByTestId(`terminal-${term}`)).toHaveAttribute('data-mount-id', mountId)
    await expect(page.getByTestId(`terminal-${term}`)).toBeVisible()
    await runInTerminal('in-project.txt')
    await saveShot(SHOTS, page, '06-open-in-project.png')

    await page.getByTestId('tabstrip').getByText('Crewish').click()
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(paneBodyIn('[data-testid="popup-body"]')).toHaveCount(1)
    await expect(popups().first().getByTestId(`terminal-${term}`)).toHaveAttribute('data-mount-id', mountId)
  })

  test('"Open in project" for a file: its tab joins the project that owns it; a loose file goes to the Workspace project', async () => {
    await open({ beside: { kind: 'file', path: 'Projects/alpha/docs/limits.md' } })
    await expect(page.getByTestId('tabstrip').getByText('limits.md')).toHaveCount(0)
    await popups().first().getByTestId('popup-open-in-project').click()
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toHaveAttribute('data-active', 'true')
    await expect(page.getByTestId('tabstrip').getByText('limits.md')).toBeVisible()
    await saveShot(SHOTS, page, '07-file-in-project.png')

    await page.getByTestId('tabstrip').getByText('Crewish').click()
    await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })
    await open({ beside: { kind: 'file', path: 'loose.md' } })
    await popups().first().getByTestId('popup-open-in-project').click()
    await expect(page.getByTestId('project-__workspace__')).toHaveAttribute('data-active', 'true')
    await expect(page.getByTestId('tabstrip').getByText('loose.md')).toBeVisible()
  })

  test('refusals change nothing; a closed tab leaves the popups', async () => {
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await page.getByTestId('tabstrip').getByText('Crewish').click()
    await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })
    const code = async (frame: Frame, method: string, params?: unknown) => (await callIn(frame, method, params)).error?.code
    expect(await code(screen, 'popups.open', { main: { kind: 'terminal', tabId: 'nope' } })).toBe('not-found')
    expect(await code(screen, 'popups.open', { main: { kind: 'file', path: 'Projects/alpha/missing.md' } })).toBe('not-found')
    expect(await code(screen, 'popups.open', { main: { kind: 'file', path: '../out.md' } })).toBe('outside-workspace')
    expect(await code(tab, 'popups.get')).toBe('invalid-params')
    await callIn(screen, 'popups.close')
    expect(await code(screen, 'popups.open', { beside: { kind: 'terminal', tabId: term } })).toBe('invalid-params')
    expect((await callIn(screen, 'popups.get')).value).toMatchObject({ main: null })

    await open({ main: { kind: 'card', key: 'AGNT-31' }, beside: { kind: 'terminal', tabId: term } })
    await page.evaluate(
      ([pid, id]) => window.__pomadeStores.useTabsStore.getState().closeTab(pid, id),
      [fixture.projects.alpha, term] as const
    )
    await expect.poll(async () => (await heard())?.beside.some((b) => b.kind === 'terminal')).toBe(false)
    await expect(layer().getByTestId('popup-beside').locator('[data-kind="terminal"]')).toHaveCount(0)
  })
})
