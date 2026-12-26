// modules: core, tabs
// T-438 e2e — the quick actions an app offers and its pages with a tab of their own. The app is the hello
// fixture under another manifest, in a temp folder: its side panel, loaded at launch, serves its API and
// answers as the test says. Covers: what Settings offers and asks for; the overlay; a method that runs, what
// it says and what stays when it fails; an action or a choice that is gone; which tab a page goes to. The
// tests build on each other. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'

import type { QuickAction, QuickActionDoes } from '../src/shared/types'
import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { activeTabOf, callIn, connectedFrame, HELLO_DIR, markOf, routeOf, setActiveProject, welcomeProjectOf } from './fixtures/hello-app'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { tabsOf, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

const JOT = { id: 'jot', title: 'Create a note', icon: 'board.svg', action: 'overlay', route: 'quick-add', height: 260 }
const CLEAR = { id: 'clear', title: 'Clear done tasks', action: 'run', method: 'clear' }
const JOB = { id: 'job', title: 'Run a job', action: 'run', method: 'run', detail: { title: 'Job', choices: 'jobs' } }
const JOBS = [
  { value: 'backup', label: 'Nightly backup' },
  { value: 'report', label: 'Weekly report' }
]

test.describe('T-438 — the quick actions and own-tab pages of an app', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appsRoot: string
  let app: ElectronApplication
  let page: Page
  let alpha: string

  /** Write the app's manifest with these quick actions. */
  async function offer(quickActions: unknown[]): Promise<void> {
    const hello = JSON.parse(await fs.readFile(join(HELLO_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>
    const manifest = {
      ...hello,
      id: 'harbor',
      name: 'Harbor',
      events: undefined,
      skills: undefined,
      startOnLaunch: true,
      api: ['clear', 'run', 'jobs'],
      quickActions,
      strip: [{ id: 'panel', title: 'Harbor', icon: 'panel.svg', action: 'panel', route: 'panel' }],
      tabViews: [
        { id: 'list', title: 'List', route: 'list' },
        { id: 'week', title: 'Week', route: 'week', tab: { key: 'week', kind: 'output' } }
      ],
      shortcuts: [{ id: 'week', title: 'Open the week', key: 'Cmd+Shift+Y', action: 'tab', route: 'week' }]
    }
    await fs.writeFile(join(appsRoot, 'harbor/manifest.json'), JSON.stringify(manifest))
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    appsRoot = await tempDir('pomade-app-quick-')
    await fs.cp(HELLO_DIR, join(appsRoot, 'harbor'), { recursive: true })
    await offer([JOT, CLEAR, JOB])
    app = await launchApp(fixture, { POMADE_DEV_APPS: join(appsRoot, 'harbor') })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('strip-app-harbor-panel')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appsRoot) await fs.rm(appsRoot, { recursive: true, force: true })
  })

  const id = (name: string): Locator => page.getByTestId(name)
  const button = (action: string): Locator => id('icon-strip').getByTestId(`quick-action-${action}`)
  const toast = (text: string): Locator => id('toast').filter({ hasText: text })
  const panel = (): Promise<Frame> => connectedFrame(id('panel-frame-app-harbor-panel'))

  /** The panel serves the app's API: `jobs` answers JOBS, the rest waits until the test settles it. */
  async function serve(): Promise<void> {
    const frame = await panel()
    await frame.evaluate((jobs) => {
      const hello = window.__hello
      hello.answer = (method) =>
        method === 'jobs'
          ? jobs
          : new Promise((resolve, reject) => {
              hello.settle = (answer) => (answer instanceof Error ? reject(answer) : resolve(answer))
            })
    }, JOBS)
    expect(await callIn(frame, 'api.serve')).toMatchObject({ ok: true })
  }
  const settle = async (answer: unknown): Promise<void> => (await panel()).evaluate((a) => window.__hello.settle!(a), answer)
  const failWith = async (message: string): Promise<void> => (await panel()).evaluate((m) => window.__hello.settle!(new Error(m)), message)
  const requests = async (method: string): Promise<unknown[]> =>
    (await (await panel()).evaluate(() => window.__hello.requests)).filter((r) => r.method === method)

  const set = (actions: QuickAction[]): Promise<void> =>
    page.evaluate((a) => window.__pomadeStores.useAppSettingsStore.getState().setQuickActions(a), actions)
  const ask = (action: string, detail?: { value: string; label: string }): QuickActionDoes => ({
    kind: 'app-action', appId: 'harbor', action, ...(detail ? { detail } : {})
  })
  const stored = async (): Promise<QuickAction[]> =>
    ((await readSettingsJson(fixture.workspaceRoot)).quickActions as QuickAction[] | undefined) ?? []
  const openSettings = (action?: string): Promise<void> =>
    page.evaluate((a) => window.__pomadeStores.useSettingsStore.getState().openSettings('quickactions', a), action)
  const appTabs = async (): Promise<TabSnap[]> => (await tabsOf(page, alpha)).filter((t) => t.kind === 'app')

  test('Settings offers the app’s actions under its name; one without a detail is ready at once', async () => {
    await openSettings()
    await id('quick-action-add').click()
    const menu = id('quick-action-menu')
    await expect(id('quick-action-offers-harbor:jot')).toHaveText('Harbor')
    expect((await menu.getByRole('menuitem').allTextContents()).slice(-3)).toEqual(['Create a note', 'Clear done tasks', 'Run a job'])
    await expect(id('quick-action-add-harbor:jot').getByTestId('app-icon-harbor')).toHaveAttribute('data-icon-url', /board\.svg$/)
    await expect(id('quick-action-add-harbor:job').getByTestId('app-icon-harbor')).toHaveAttribute('src', /\/icon\.svg$/)
    await saveShot(SHOTS, page, '01-add-menu')
    await id('quick-action-add-harbor:jot').click()
    await expect.poll(async () => (await stored()).map(({ name, does }) => ({ name, does }))).toEqual([{ name: 'Create a note', does: ask('jot') }])
    const line = `quick-action-${(await stored())[0].id}`
    await expect(id(`${line}-line`)).toHaveText('Create a noteHarbor · Create a noteEverywhere')
    await expect(id(`${line}-problem`)).toHaveCount(0)
    await expect(id('icon-strip').getByTestId(line)).toBeVisible()
  })

  test('a detail is asked from the app: while it cannot answer the page says so, then the list comes by itself', async () => {
    await id('quick-action-add').click()
    await id('quick-action-add-harbor:job').click()
    await expect.poll(async () => (await stored()).length).toBe(2)
    const { id: job } = (await stored())[1]
    const part = (name: string): Locator => id(`quick-action-${job}-${name}`)
    await expect(part('detail')).toBeFocused()
    await expect(part('detail-note')).toHaveText('The list cannot be shown now: Harbor is not running.')
    await expect(part('problem')).toHaveText('Job is not chosen')
    await expect(button(job)).toHaveCount(0)
    await saveShot(SHOTS, id('settings-modal'), '02-app-cannot-answer')

    await serve()
    await expect(part('detail-note')).toHaveCount(0, { timeout: 10_000 })
    await expect(part('detail').locator('option')).toHaveText(['Choose…', 'Nightly backup', 'Weekly report'])
    await part('detail').selectOption('backup')
    await expect(part('problem')).toHaveCount(0)
    await expect.poll(async () => (await stored())[1]).toMatchObject({ name: 'Nightly backup', does: ask('job', JOBS[0]) })
    await expect(part('line')).toContainText('Harbor · Run a job · Nightly backup')
    await expect(button(job)).toBeVisible()
    await saveShot(SHOTS, id('settings-modal'), '03-detail-chosen')
    // Folded lines ask for nothing.
    const asked = (await requests('jobs')).length
    await part('line').click()
    await id('modal-close').click()
    await openSettings()
    await expect(part('line')).toBeVisible()
    expect(await requests('jobs')).toHaveLength(asked)
    await id('modal-close').click()
  })

  test('an overlay action opens the form over the tab; a second click keeps it, Esc gives the keyboard back', async () => {
    await set([{ id: 'jot', name: 'Jot', does: ask('jot') }])
    await button('jot').hover()
    await expect(id('quick-action-tip-jot')).toHaveText('JotHarbor · Create a note')
    await id('strip-files').focus()
    await button('jot').click()
    const frame = await connectedFrame(id('app-overlay').locator('iframe'))
    expect([await routeOf(frame), await welcomeProjectOf(frame)]).toEqual(['quick-add', alpha])
    expect(await frame.evaluate(() => window.innerHeight)).toBe(260)
    const input = frame.locator('#quick-add-text')
    await input.fill('milk')
    await saveShot(SHOTS, page, '04-overlay')
    const mark = await markOf(frame)
    await button('jot').click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('milk')
    expect(await markOf(frame)).toBe(mark)
    await page.keyboard.press('Escape')
    await expect(id('app-overlay')).toHaveCount(0)
    await expect(id('strip-files')).toBeFocused()
  })

  test('a method: the button is at work and takes no second click, and then says it is done', async () => {
    await set([
      { id: 'job', name: 'Backup', does: ask('job', JOBS[0]) },
      { id: 'clear', name: 'Tidy up', does: ask('clear') }
    ])
    const place = async (): Promise<unknown> => [
      present(await button('job').boundingBox(), 'the job button'),
      present(await button('clear').boundingBox(), 'the clear button')
    ]
    const before = await place()
    await button('job').click()
    await expect(button('job')).toHaveAttribute('aria-busy', 'true')
    await expect.poll(() => requests('run')).toEqual([
      { from: 'pomade', client: 'pomade', method: 'run', params: { projectId: alpha, detail: 'backup' } }
    ])
    expect(await place()).toEqual(before)
    await saveShot(SHOTS, id('icon-strip'), '05-at-work')
    // By the mouse: Playwright does not click a button that says it is disabled.
    const job = present(await button('job').boundingBox(), 'the job button')
    await page.mouse.click(job.x + job.width / 2, job.y + job.height / 2)
    // The other button works meanwhile; the first one's second click reached nobody.
    await button('clear').click()
    await expect.poll(() => requests('clear')).toHaveLength(1)
    expect(await requests('run')).toHaveLength(1)
    await settle(null)
    await expect(toast('Tidy up — done')).toHaveAttribute('data-kind', 'info')
    await expect(button('clear')).not.toHaveAttribute('aria-busy')
    await expect(button('job')).toHaveAttribute('aria-busy', 'true')
    await saveShot(SHOTS, page, '06-done')
  })

  test('a failure is told in the app’s words and stays until it is dismissed; the next word replaces it', async () => {
    // The panel's reload leaves the first job unanswered.
    await (await panel()).evaluate(() => location.reload())
    await expect(toast('Harbor stopped before it answered.')).toHaveAttribute('data-kind', 'error')
    await expect(button('job')).not.toHaveAttribute('aria-busy')
    await serve()
    await button('job').click()
    await expect.poll(() => requests('run')).toHaveLength(1)
    await failWith('The disk “Archive” is not connected.')
    await expect(toast('The disk “Archive” is not connected.')).toBeVisible()
    await expect(id('toast')).toHaveCount(1)
    await saveShot(SHOTS, page, '07-failed')

    // A later toast that leaves by itself is gone; the failure is still there.
    await button('clear').click()
    await expect.poll(() => requests('clear')).toHaveLength(1)
    await settle({ message: '3 tasks cleared' })
    await expect(toast('3 tasks cleared')).toBeVisible()
    await expect(toast('3 tasks cleared')).toHaveCount(0, { timeout: 10_000 })
    await expect(toast('The disk “Archive”')).toBeVisible()
    await toast('The disk “Archive”').getByRole('button', { name: 'Dismiss' }).click()
    await expect(id('toast')).toHaveCount(0)
  })

  test('a view with a tab of its own: every way there is one tab, and the app’s main tab stays', async () => {
    await set([
      { id: 'week', name: 'Week', does: { kind: 'app-page', appId: 'harbor', view: 'week' } },
      { id: 'list', name: 'List', does: { kind: 'app-page', appId: 'harbor', view: 'list' } }
    ])
    await button('list').click()
    await expect.poll(async () => (await appTabs()).map((t) => t.route)).toEqual(['list'])
    const main = (await appTabs())[0].id
    await button('week').click()
    await expect.poll(async () => (await appTabs()).map((t) => [t.route, t.key])).toEqual([['list', undefined], ['week', 'week']])
    const own = (await appTabs())[1].id
    expect((await appTabs())[1].title).toBe('Output')
    await saveShot(SHOTS, page, '08-own-tab')

    const back = async (): Promise<void> => {
      await expect.poll(() => activeTabOf(page, alpha)).toBe(own)
      expect((await appTabs()).map((t) => [t.id, t.route])).toEqual([[main, 'list'], [own, 'week']])
      await id(`tab-${main}`).click()
    }
    await id(`tab-${main}`).click()
    // The app went elsewhere in it: its page brings it back.
    const frame = await connectedFrame(id(`app-pane-${own}`).locator('iframe'))
    expect(await callIn(frame, 'tabs.setRoute', { route: 'elsewhere' })).toMatchObject({ ok: true })
    await button('week').click()
    await back()
    expect(await routeOf(frame)).toBe('week')
    await page.keyboard.press('Meta+Shift+Y')
    await back()
    const side = await panel()
    for (const params of [{ route: 'week' }, { route: 'week', key: 'week' }]) {
      expect(await callIn(side, 'tabs.openApp', params)).toMatchObject({ ok: true })
      await back()
    }
  })

  test('an action the app no longer offers and a choice it no longer has', async () => {
    await set([
      { id: 'jot', name: 'Jot', does: ask('jot') },
      { id: 'old', name: 'Old job', does: ask('job', { value: 'gone', label: 'Spring cleaning' }) },
      { id: 'renamed', name: 'Backup', does: ask('job', { value: 'backup', label: 'Backup' }) }
    ])
    await expect(button('old')).toBeVisible()
    await openSettings('old')
    await expect(id('quick-action-old-problem')).toHaveText('Spring cleaning is no longer in the list')
    await expect(id('quick-action-old-detail').locator('option:checked')).toHaveText('Spring cleaning')
    await id('quick-action-renamed-line').click()
    await expect.poll(async () => (await stored())[2]).toMatchObject({ name: 'Nightly backup', does: ask('job', JOBS[0]) })

    await offer([CLEAR, JOB])
    await page.evaluate(() => window.pomade.apps.refresh())
    await expect(id('quick-action-jot-problem')).toHaveText('Harbor no longer offers this action')
    await saveShot(SHOTS, id('settings-modal'), '09-gone')
    await expect(button('jot')).toHaveCount(0)
    await expect(button('old')).toBeVisible()

    // A disabled app's lines keep their words; its buttons leave the strip.
    await page.evaluate(() => window.pomade.apps.setDisabled('harbor', true))
    await expect(id('quick-action-old-problem')).toHaveText('Harbor is disabled')
    await expect(id('quick-action-old-line')).toContainText('Harbor · Run a job · Spring cleaning')
    await expect(button('old')).toHaveCount(0)
    await page.evaluate(() => window.pomade.apps.setDisabled('harbor', false))
    await expect(button('old')).toBeVisible()
    await id('modal-close').click()
  })

  test('an action works in the project in front', async () => {
    await set([{ id: 'clear', name: 'Tidy up', does: ask('clear') }])
    await serve()
    await setActiveProject(page, fixture.projects.beta)
    await button('clear').click()
    await expect.poll(async () => (await requests('clear')).at(-1)).toMatchObject({ params: { projectId: fixture.projects.beta } })
    await settle(null)
    await expect(toast('Tidy up — done')).toBeVisible()
  })
})
