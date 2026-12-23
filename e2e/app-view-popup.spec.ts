// modules: core
// T-414 e2e — an app's own view in a popup (docs/HOST-API.md §4 `popups`). A copy of the hello fixture
// draws a crewmate's session where Pomade says the view's inside is; the popup layer over it has a hole
// there. Checked with real element boxes: what the app drew, the hole and the frame Pomade drew around
// it meet to the pixel — beside a card, with rolled-up lines, after a drag of the divider and a window
// resize, expanded, and as the main popup. Then: pointer, wheel and keys reach the frame inside the view
// and nowhere else; the keyboard; new texts for the same key; "Open in project"; coming back with the
// card. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { activeProjectOf, activeTabOf, callIn, connectedFrame, eventsOf, HELLO_DIR, openHelloFromMenu, tabsOf } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const VIEW_DIR = resolve(__dirname, 'fixtures/apps/session-view')
const APP_ID = 'crewish'
const SCREEN = `${APP_ID}/crew/alpha`
const CARD = { kind: 'card', key: 'QUIZ-14' }
const KEY = 'session-14'

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

interface State {
  main: { kind: string; key?: string } | null
  beside: { kind: string; key?: string; title?: string; path?: string }[]
  open: number
  swapped: boolean
  expanded: string | null
  views: { key: string; rect: Rect }[]
}

test.describe("T-414 an app's own view in a popup", () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tab: Frame
  let screen: Frame
  let appDir: string

  const VIEW = {
    kind: 'view',
    key: KEY,
    title: 'QuizLab · Theme toggle',
    label: 'Session',
    page: { tab: { route: 'session/14', projectId: '', key: KEY, title: 'Theme toggle' } }
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    VIEW.page.tab.projectId = fixture.projects.alpha
    appDir = await tempDir('pomade-view-app-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    await fs.cp(VIEW_DIR, appDir, { recursive: true })
    const html = await fs.readFile(join(appDir, 'index.html'), 'utf8')
    await fs.writeFile(
      join(appDir, 'index.html'),
      html
        .replace('</head>', '<link rel="stylesheet" href="session-view.css" /></head>')
        .replace('<script src="app.js">', '<script src="session-view.js"></script><script src="app.js">')
    )
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: APP_ID, name: 'Crewish', shortcuts: [], capabilities: ['tabs.open', 'project.read'] })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await resize(1440, 900)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await openHelloFromMenu(page, APP_ID)
    tab = await connectedFrame(page.getByTestId(`app-frame-${APP_ID}`))
    await showScreen()
    screen = await connectedFrame(slot().getByTestId(`screen-frame-${APP_ID}`))
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  const slot = () => page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`)
  const layer = () => page.locator(`[data-testid="popup-layer"][data-screen-id="${SCREEN}"]`)
  const pop = () => layer().locator('[data-testid="popup"][data-kind="view"]')
  const rolled = () => layer().getByTestId('popup-rolled')
  const field = (key = KEY) => slot().locator('iframe').contentFrame().locator(`[data-view="${key}"] input`)

  /** Who has the keyboard: the view's field or its log while the app's frame has it, else a part of Pomade.
   *  (A test window is never the system's focused one, so the frame's own `document.hasFocus()` says nothing.) */
  const keyboard = async (): Promise<string> => {
    const inPomade = await page.evaluate(() => (document.activeElement?.tagName === 'IFRAME' ? null : (document.activeElement?.tagName ?? 'none')))
    return inPomade ?? screen.evaluate(() => (document.activeElement?.closest('.sv') ? (document.activeElement.tagName === 'INPUT' ? 'field' : 'log') : 'elsewhere'))
  }

  async function resize(width: number, height: number): Promise<void> {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height])
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
  }
  async function showScreen(): Promise<void> {
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
  }
  const open = async (params: unknown): Promise<State> => {
    const r = await callIn(screen, 'popups.open', params)
    expect(r.ok, JSON.stringify(r)).toBe(true)
    return r.value as State
  }
  const arrange = async (params: unknown): Promise<void> => {
    expect(await callIn(screen, 'popups.arrange', params)).toMatchObject({ ok: true })
  }
  const heard = async (): Promise<State | undefined> => (await eventsOf(screen, 'popups.changed')).at(-1) as State | undefined

  /** The inside of the view's popup as three parties have it, in the window's px: the box Pomade drew
   *  (its edge and header taken off), the element the app drew, and the rectangle the app heard. */
  async function insides(key: string): Promise<{ drawn: Rect; app: Rect | null; heard: Rect | null }> {
    const pomade = await page.evaluate((id) => {
      const root = document.querySelector(`[data-testid="popup-layer"][data-screen-id="${id}"]`)!
      const p = root.querySelector('[data-testid="popup"][data-kind="view"]')!
      const b = p.getBoundingClientRect()
      const h = p.querySelector('[data-testid="popup-header"]')!.getBoundingClientRect()
      const edge = parseFloat(getComputedStyle(p).borderLeftWidth)
      const frame = root.parentElement!.querySelector('iframe')!.getBoundingClientRect()
      return {
        drawn: { left: b.left + edge, top: h.bottom, width: b.width - 2 * edge, height: b.bottom - edge - h.bottom },
        frame: { left: frame.left, top: frame.top }
      }
    }, SCREEN)
    const inFrame = await screen.evaluate((k) => {
      const el = document.querySelector(`[data-view="${k}"]`)
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top, width: b.width, height: b.height }
    }, key)
    const told = (await heard())?.views.find((v) => v.key === key)?.rect ?? null
    const inWindow = (r: Rect | null): Rect | null => r && { ...r, left: r.left + pomade.frame.left, top: r.top + pomade.frame.top }
    return { drawn: pomade.drawn, app: inWindow(inFrame), heard: inWindow(told) }
  }
  /** All three are the same box, exactly. */
  async function expectMeets(key = KEY): Promise<Rect> {
    await expect
      .poll(async () => {
        const i = await insides(key)
        return JSON.stringify(i.app) === JSON.stringify(i.drawn) && JSON.stringify(i.heard) === JSON.stringify(i.drawn) ? 'meets' : JSON.stringify(i)
      })
      .toBe('meets')
    return (await insides(key)).drawn
  }
  /** What the pointer hits at a point of the window: the frame, or a part of the popup layer. */
  const hitAt = (x: number, y: number): Promise<string> =>
    page.evaluate(
      ([px, py]) => {
        const el = document.elementFromPoint(px!, py!)
        return el?.tagName === 'IFRAME' ? 'frame' : (el?.closest('[data-testid]')?.getAttribute('data-testid') ?? '')
      },
      [x, y]
    )

  test('beside its card: the label, the title, and an inside that is the app’s to the pixel', async () => {
    await open({ main: CARD, beside: VIEW })
    await expect(pop()).toHaveCount(1)
    await expect(pop().getByTestId('popup-kind')).toHaveText('Session')
    await expect(pop().getByTestId('popup-title')).toHaveText('QuizLab · Theme toggle')
    await expect(pop().getByTestId('popup-open-in-project')).toHaveText('Open in project')
    await expectMeets()
    await saveShot(SHOTS, page, '01-beside-its-card.png')
  })

  test('pointer, wheel and keys reach the app inside the view; the frame around it stays Pomade’s', async () => {
    const r = await expectMeets()
    const right = r.left + r.width
    const bottom = r.top + r.height
    // Each corner pixel of the inside is the app's, each pixel just outside it is not.
    for (const [x, y] of [[r.left + 0.5, r.top + 0.5], [right - 0.5, r.top + 0.5], [r.left + 0.5, bottom - 0.5], [right - 0.5, bottom - 0.5]] as const) {
      expect(await hitAt(x, y)).toBe('frame')
    }
    const midX = r.left + r.width / 2
    const midY = r.top + r.height / 2
    expect(await hitAt(midX, r.top - 0.5)).toBe('popup-header')
    expect(await hitAt(r.left - 0.5, midY)).toBe('popup-rim')
    expect(await hitAt(right + 0.5, midY)).toBe('popup-rim')
    expect(await hitAt(midX, bottom + 0.5)).toBe('popup-rim')

    // The view took the keyboard as it came; a click in the log and back in the field is the app's.
    await expect.poll(keyboard).toBe('field')
    await page.keyboard.type('Move the toggle')
    await page.mouse.click(midX, midY)
    await expect.poll(keyboard).toBe('log')
    await field().click()
    await page.keyboard.type(' to the top')
    await page.keyboard.press('Enter')
    await expect.poll(() => screen.evaluate(() => (window as unknown as ViewsWindow).__views.sent)).toEqual(['Move the toggle to the top'])

    const scrolled = (): Promise<number> => screen.evaluate((k) => document.querySelector(`[data-view="${k}"] .sv-log`)!.scrollTop, KEY)
    const before = await scrolled()
    await page.mouse.move(midX, midY)
    await page.mouse.wheel(0, -200)
    await expect.poll(scrolled).toBeLessThan(before)
    // A click on the edge reaches neither the app's scrim nor the field's focus.
    await field().click()
    await page.mouse.click(r.left - 0.5, midY)
    await expect.poll(keyboard).toBe('field')
    expect(await screen.evaluate(() => (window as unknown as ViewsWindow).__views.scrims)).toBe(0)
  })

  test('a streaming view shows through: the app draws on, Pomade’s layer stays', async () => {
    await screen.evaluate(
      (k) => {
        const w = window as unknown as ViewsWindow
        for (let i = 0; i < 20; i++) w.__views.line(k, `streamed ${i}`)
      },
      KEY
    )
    await expect(slot().locator('iframe').contentFrame().getByText('streamed 19')).toHaveCount(1)
    await expectMeets()
  })

  test('with rolled-up lines, after a drag of the divider, after a resize, swapped, expanded', async () => {
    await open({ beside: { kind: 'file', path: 'Projects/alpha/README.md' } })
    await expect(rolled()).toHaveCount(1)
    await expect(rolled().first()).toHaveText(/^Session\s*QuizLab · Theme toggle/)
    await expect.poll(async () => (await heard())?.views).toEqual([])
    await saveShot(SHOTS, page, '02-rolled-up.png')
    // Its line opens it, and gives it the keyboard.
    await rolled().first().getByTestId('popup-unroll').click()
    await expect(pop()).toHaveCount(1)
    await expect.poll(keyboard).toBe('field')
    await expect(rolled()).toHaveCount(1)
    const lined = await expectMeets()
    // The gap between the view and the line under it is Pomade's.
    expect(await hitAt(lined.left + 40, lined.top + lined.height + 4)).toBe('popup-rim')
    await saveShot(SHOTS, page, '03-open-over-a-rolled-line.png')

    const divider = present(await layer().getByTestId('popup-divider').boundingBox(), 'the divider')
    const y = divider.y + divider.height / 2
    await page.mouse.move(divider.x + 7, y)
    await page.mouse.down()
    await page.mouse.move(divider.x - 133, y, { steps: 7 })
    await page.mouse.up()
    const dragged = await expectMeets()
    expect(dragged.width).toBeGreaterThan(lined.width + 100)

    await resize(1283, 771)
    const small = await expectMeets()
    expect(small.height).toBeLessThan(dragged.height)
    await resize(1440, 900)
    await expectMeets()

    // Its header dragged across: the frame follows the pointer, closed, and the drop swaps the sides.
    const head = present(await pop().getByTestId('popup-header').boundingBox(), 'the header')
    await page.mouse.move(head.x + 200, head.y + 20)
    await page.mouse.down()
    await page.mouse.move(head.x - 300, head.y + 20, { steps: 8 })
    await expect(layer().getByTestId('popup-beside')).toHaveCSS('opacity', '0.9')
    await saveShot(SHOTS, page, '07-header-dragged.png')
    await page.mouse.up()
    await expect(layer()).toHaveAttribute('data-swapped', 'true')
    const swapped = await expectMeets()
    expect(swapped.left).toBeLessThan(dragged.left)
    await arrange({ swapped: false })

    await pop().getByTestId('popup-expand').click()
    await expect(layer()).toHaveAttribute('data-expanded', 'beside')
    const expanded = await expectMeets()
    expect(expanded.width).toBeGreaterThan(1000)
    await saveShot(SHOTS, page, '04-expanded.png')
    await pop().getByTestId('popup-expand').click()
    await expectMeets()
  })

  test('alone, as the main popup, and at the narrowest', async () => {
    await callIn(screen, 'popups.close')
    await open({ main: VIEW })
    await expect(pop()).toHaveAttribute('data-side', 'main')
    const alone = await expectMeets()
    expect(alone.width).toBe(818)
    await saveShot(SHOTS, page, '05-alone.png')

    // As the main popup with a file beside, then taking the whole area.
    await open({ beside: { kind: 'file', path: 'Projects/alpha/README.md' } })
    const main = await expectMeets()
    await arrange({ expanded: 'main' })
    expect((await expectMeets()).width).toBeGreaterThan(main.width)
    await arrange({ expanded: null })
    await expectMeets()

    // A narrow window: the button gives its words up.
    await resize(900, 700)
    await open({ main: CARD, beside: VIEW })
    await layer().getByTestId('popup-divider').waitFor()
    const narrow = await expectMeets()
    expect(narrow.width).toBeLessThan(378)
    await expect(pop().getByTestId('popup-open-in-project').locator('span')).toBeHidden()
    await saveShot(SHOTS, page, '06-narrow.png')
    await resize(1440, 900)
    await expectMeets()
  })

  test('the same key with other texts is the same popup: it keeps its place, its state and the keyboard', async () => {
    await field().fill('half a message')
    const state = await open({ beside: { kind: 'view', key: KEY, title: 'QuizLab · Theme toggle, done' } })
    expect(state.beside.filter((b) => b.kind === 'view')).toHaveLength(1)
    await expect(pop().getByTestId('popup-title')).toHaveText('QuizLab · Theme toggle, done')
    // No label and no page were given: neither shows.
    await expect(pop().getByTestId('popup-kind')).toHaveCount(0)
    await expect(pop().getByTestId('popup-open-in-project')).toHaveCount(0)
    await expect(field()).toHaveValue('half a message')
    await expect.poll(keyboard).toBe('field')
    await field().fill('')
    await open({ beside: VIEW })
  })

  test('Esc inside the view is the app’s; from the header it closes the view, and the keyboard goes to the frame', async () => {
    await field().click()
    await page.keyboard.press('Escape')
    await expect.poll(() => screen.evaluate(() => (window as unknown as ViewsWindow).__views.escapes)).toBe(1)
    await expect(pop()).toHaveCount(1)
    await pop().getByTestId('popup-title').click()
    await page.keyboard.press('Escape')
    await expect(pop()).toHaveCount(0)
    await expect.poll(async () => (await heard())?.beside.some((b) => b.kind === 'view')).toBe(false)
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  })

  test('kept with its card: put aside and opened again, the view stands where it stood', async () => {
    await open({ beside: VIEW })
    const before = await expectMeets()
    await callIn(screen, 'popups.close')
    await expect(pop()).toHaveCount(0)
    await expect.poll(async () => (await heard())?.views).toEqual([])
    const state = await open({ main: CARD })
    expect(state.beside.find((b) => b.kind === 'view')).toEqual(VIEW)
    expect(await expectMeets()).toEqual(before)
  })

  test('"Open in project" opens the page the app named; the popup is there again on the way back', async () => {
    await pop().getByTestId('popup-open-in-project').click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', '')
    expect(await activeProjectOf(page)).toBe(fixture.projects.alpha)
    const opened = present((await tabsOf(page, fixture.projects.alpha)).find((t) => t.route === 'session/14'), 'the keyed tab')
    expect(opened.title).toBe('Theme toggle')
    await expect.poll(() => activeTabOf(page, fixture.projects.alpha)).toBe(opened.id)

    await page.getByTestId('tabstrip').getByText('Crewish').click()
    await showScreen()
    await expect(pop()).toHaveCount(1)
    await expectMeets()
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')

    // A project that is gone says so, and opens nothing.
    await open({ beside: { ...VIEW, page: { tab: { projectId: 'gone', key: KEY } } } })
    await pop().getByTestId('popup-open-in-project').click()
    await expect(page.getByText('No project "gone"')).toBeVisible()
    await expect(page.getByTestId('screen-host')).not.toHaveAttribute('data-shown', '')
  })
})

interface ViewsWindow {
  __views: { keys: string[]; sent: string[]; escapes: number; scrims: number; line: (key: string, text: string) => void }
}
