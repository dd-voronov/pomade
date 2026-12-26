// modules: core, terminal, tabs
// T-436 e2e — the user's quick actions on the icon strip: which show, in what order and what they say; what a
// click on each of Pomade's own kinds does in the project in front, with the side panel left as it is; what it
// says when it cannot; the right-click menu; a strip that outgrows the window.
// The test user's .zshrc takes a while in a terminal: a command must not be lost to a shell still starting.
// Real shells → heavy project. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import type { QuickAction, QuickActionDoes } from '../src/shared/types'
import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { HELLO_DIR, openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, tabsOf, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const WORKSPACE = '__workspace__'

const act = (id: string, name: string, does: QuickActionDoes, more: Partial<QuickAction> = {}): QuickAction => ({ id, name, does, ...more })

test.describe('T-436 — quick actions on the icon strip', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let zdotdir: string
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    await seedFakeAgent(fixture)
    zdotdir = await tempDir('pomade-zdot-')
    await fs.writeFile(join(zdotdir, '.zshrc'), '[[ -t 0 ]] && { echo starting; sleep 2 }\n')
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR, ZDOTDIR: zdotdir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('strip-app-hello-panel')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    await fs.rm(zdotdir, { recursive: true, force: true })
  })

  const set = (actions: QuickAction[]): Promise<void> =>
    page.evaluate((a) => window.__pomadeStores.useAppSettingsStore.getState().setQuickActions(a), actions)
  const button = (id: string) => page.getByTestId(`quick-action-${id}`)
  const line = () => page.getByTestId('quick-actions-line')
  const shown = (): Promise<string[]> =>
    page.locator('[data-testid="icon-strip"] button[data-testid^="quick-action-"]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
  const activeTab = async (projectId = alpha): Promise<TabSnap | undefined> => {
    const id = await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().activeTabByProject[p], projectId)
    return (await tabsOf(page, projectId)).find((t) => t.id === id)
  }
  const toast = (text: string) => page.getByTestId('toast').filter({ hasText: text })
  /** A click that only says `text`: no tab opens. */
  const expectRefused = async (id: string, text: string, projectId = alpha): Promise<void> => {
    const before = await tabsOf(page, projectId)
    await button(id).click()
    await expect(toast(text)).toHaveCount(1)
    expect((await tabsOf(page, projectId)).map((t) => t.id)).toEqual(before.map((t) => t.id))
    await toast(text).click()
    await expect(toast(text)).toHaveCount(0)
  }

  test('no action to show, no line; else the finished ones shown here, in the stored order', async () => {
    await expect(page.getByTestId('strip-app-hello-both')).toBeVisible()
    await expect(line()).toHaveCount(0)
    await saveShot(SHOTS, page, 'strip-none.png')

    await set([
      act('web', 'Docs', { kind: 'web', url: 'https://example.com' }),
      act('unfinished', 'Later', { kind: 'command', command: '' }),
      act('beta', 'Only in Beta', { kind: 'terminal' }, { shown: { default: 'hidden', projects: { [beta]: 'shown' } } }),
      act('gone', 'Gone app', { kind: 'app-page', appId: 'no-such', view: 'main' }),
      act('term', 'Terminal', { kind: 'terminal' }, { icon: '🚀' }),
      act('page', 'Hello', { kind: 'app-page', appId: 'hello', view: 'main' })
    ])
    await expect.poll(shown).toEqual(['Docs', 'Terminal', 'Hello'])
    await expect(line()).toHaveCount(1)
    await expect(button('web').locator('svg[data-lib-icon="lib:action-web"]')).toBeVisible()
    await expect(button('term')).toHaveText('🚀')
    await expect(button('page').getByTestId('app-icon-hello')).toBeVisible()
    await setActiveProject(page, beta)
    await expect.poll(shown).toEqual(['Docs', 'Only in Beta', 'Terminal', 'Hello'])

    await set([act('beta', 'Only in Beta', { kind: 'terminal' }, { shown: { default: 'hidden', projects: { [beta]: 'shown' } } })])
    await expect.poll(shown).toEqual(['Only in Beta'])
    await setActiveProject(page, alpha)
    await expect(button('beta')).toHaveCount(0)
    await expect(line()).toHaveCount(0)
  })

  test("a disabled app's action leaves the strip and is back when the app is", async () => {
    await set([act('page', 'Hello', { kind: 'app-page', appId: 'hello', view: 'main' })])
    await expect(button('page')).toBeVisible()
    await page.evaluate(() => window.pomade.apps.setDisabled('hello', true))
    await expect(button('page')).toHaveCount(0)
    await expect(line()).toHaveCount(0)
    await page.evaluate(() => window.pomade.apps.setDisabled('hello', false))
    await expect(button('page')).toBeVisible()
  })

  test('the tooltip names it and says what it does; the keyboard reaches and runs it', async () => {
    await set([act('term', 'Terminal', { kind: 'terminal' }), act('dev', 'Say', { kind: 'command', command: 'echo quick' })])
    await button('dev').hover()
    await expect(page.getByTestId('quick-action-tip-dev')).toHaveText('SayRun a command · echo quick')
    await saveShot(SHOTS, page, 'strip-tooltip.png')
    await page.mouse.move(600, 300)

    await page.getByTestId('strip-app-hello-both').focus()
    await page.keyboard.press('Tab')
    await expect(button('term')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await activeTab())?.title).toBe('zsh 1')
    expect(await activeTab()).toMatchObject({ kind: 'terminal', cwd: 'Projects/alpha' })
  })

  test('a command runs at once in a new terminal, the shell still starting; the side panel stays as it is', async () => {
    const collapsed = (): Promise<boolean> =>
      page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().layout.fileTreeCollapsed)
    await page.getByTestId('strip-git').click()
    // It runs in the project's folder: the file it writes is there.
    await set([act('dev', 'Say', { kind: 'command', command: 'echo ran > ran.txt; echo made $((40 + 2))' })])
    await button('dev').click()
    await expect.poll(async () => (await activeTab())?.title).toBe('Say')
    const tab = (await activeTab())!
    await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('made 42')
    expect(await fs.readFile(join(fixture.workspaceRoot, 'Projects/alpha/ran.txt'), 'utf8')).toBe('ran\n')
    await expect(page.getByTestId('strip-git')).toHaveAttribute('aria-pressed', 'true')
    expect(await collapsed()).toBe(false)

    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setFileTreeCollapsed(true))
    await button('dev').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).filter((t) => t.title === 'Say').length).toBe(2)
    expect(await collapsed()).toBe(true)
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setFileTreeCollapsed(false))
    await page.getByTestId('strip-files').click()

    // The project's folder is gone: the command runs nowhere else.
    const folder = join(fixture.workspaceRoot, 'Projects/beta')
    await setActiveProject(page, beta)
    await fs.rename(folder, `${folder}-aside`)
    await expectRefused('dev', 'The folder of Beta is not there', beta)
    await fs.rename(`${folder}-aside`, folder)

    // The Workspace project's folder is the workspace itself.
    await setActiveProject(page, WORKSPACE)
    await button('dev').click()
    await expect.poll(() => fs.readFile(join(fixture.workspaceRoot, 'ran.txt'), 'utf8').catch(() => ''), { timeout: 20_000 }).toBe('ran\n')
    await setActiveProject(page, alpha)
  })

  test('an agent starts as from the + menu, its command asked for when it is not found; one that is gone is told', async () => {
    await set([
      act('agent', 'Helper', { kind: 'agent', agentId: 'claude-test' }),
      act('gone', 'Old helper', { kind: 'agent', agentId: 'claude-old' })
    ])
    await button('agent').click()
    await expect.poll(async () => (await activeTab())?.agentId, { timeout: 20_000 }).toBe('claude-test')
    const tab = (await activeTab())!
    expect(tab).toMatchObject({ kind: 'agent', title: 'claude-test' })
    await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('AGENT_READY')
    await expectRefused('gone', 'There is no agent “claude-old” any more.')

    const works = (await page.evaluate(() => window.pomade.agents.roster())).find((a) => a.id === 'claude-test')!.command
    await page.evaluate(() => window.pomade.agents.setCommand('claude-test', 'no-such-command-436'))
    await button('agent').click()
    await expect(page.getByTestId('agent-mapping')).toBeVisible({ timeout: 20_000 })
    const count = (await tabsOf(page, alpha)).length
    await page.getByTestId('agent-mapping').locator('input').fill(works)
    await page.getByTestId('agent-command-save').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).length, { timeout: 20_000 }).toBe(count + 1)
    await expect(page.getByTestId('agent-mapping')).toHaveCount(0)
  })

  test("a file opens from the project's folder, and never from outside it", async () => {
    await set([
      act('notes', 'Notes', { kind: 'file', path: 'notes.txt' }),
      act('up', 'Up', { kind: 'file', path: '../beta/README.md' }),
      act('dir', 'Folder', { kind: 'file', path: 'docs' })
    ])
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'))
    await button('notes').click()
    await expect.poll(async () => (await activeTab())?.path).toBe('Projects/alpha/notes.txt')
    const { id } = (await activeTab())!
    // A tab that stays, and one tab however often it is clicked.
    expect(await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().previewTabByProject[p], alpha)).toBeUndefined()
    await button('notes').click()
    expect((await tabsOf(page, alpha)).filter((t) => t.path === 'Projects/alpha/notes.txt').map((t) => t.id)).toEqual([id])
    await expectRefused('up', '“../beta/README.md” is not in the folder of Alpha.')
    await expectRefused('dir', 'There is no file “docs” in Alpha.')
    await setActiveProject(page, beta)
    await expectRefused('notes', 'There is no file “notes.txt” in Beta.', beta)
    await setActiveProject(page, alpha)
  })

  test('a web page opens in a browser tab in Pomade, wherever links open', async () => {
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setWebLinksOpenIn('default-browser'))
    await set([
      act('web', 'Local', { kind: 'web', url: '127.0.0.1:9/quick' }),
      act('words', 'Words', { kind: 'web', url: 'two words' })
    ])
    await button('web').click()
    await expect.poll(async () => (await activeTab())?.url).toBe('http://127.0.0.1:9/quick')
    await expectRefused('words', '“two words” is not a web address.')
  })

  test("an app's page goes to the tab that shows it, else to the main tab used last", async () => {
    await set([
      act('main', 'Hello', { kind: 'app-page', appId: 'hello', view: 'main' }),
      act('needs', 'Needs you', { kind: 'app-page', appId: 'hello', view: 'needs-you' }),
      act('dropped', 'Dropped', { kind: 'app-page', appId: 'hello', view: 'dropped' })
    ])
    const routes = async (): Promise<string[]> => (await tabsOf(page, alpha)).filter((t) => t.kind === 'app').map((t) => t.route ?? '')
    await openHelloFromMenu(page)
    const first = (await activeTab())!.id
    await button('needs').click()
    await expect.poll(routes).toEqual(['needs-you'])
    await openHelloFromMenu(page)
    const second = (await activeTab())!.id
    await button('needs').click()
    await expect.poll(async () => (await activeTab())?.id).toBe(first)
    await button('main').click()
    await expect.poll(async () => (await activeTab())?.id).toBe(second)
    expect(await routes()).toEqual(['needs-you', ''])
    await expectRefused('dropped', 'Hello has no page “dropped” any more.')

    // Where the project has no tab of the app, one opens at the page.
    await setActiveProject(page, beta)
    await button('needs').click()
    await expect.poll(async () => (await activeTab(beta))?.route).toBe('needs-you')
    await setActiveProject(page, alpha)
  })

  test('a right-click offers one thing: Edit in Settings', async () => {
    await set([act('term', 'Terminal', { kind: 'terminal' }), act('dev', 'Say', { kind: 'command', command: 'echo quick' })])
    const before = (await tabsOf(page, alpha)).length
    await button('dev').click({ button: 'right' })
    await expect(page.getByTestId('quick-action-menu').getByRole('menuitem')).toHaveText(['Edit in Settings'])
    await saveShot(SHOTS, page, 'strip-menu.png')
    await page.getByTestId('quick-action-edit').click()
    await expect(page.getByTestId('settings-modal')).toBeVisible()
    expect(await page.evaluate(() => window.__pomadeStores.useSettingsStore.getState().itemId)).toBe('dev')
    await page.getByTestId('modal-close').click()
    expect(await tabsOf(page, alpha)).toHaveLength(before)
    await expect.poll(() => readSettingsJson(fixture.workspaceRoot)).toMatchObject({ quickActions: [{ id: 'term' }, { id: 'dev' }] })
  })

  test('a strip that outgrows the window scrolls as one, its width kept', async () => {
    const icons = ['problem', 'solution', 'note', 'terminal', 'play', 'agent', 'file', 'web', 'checklist', 'calendar']
    const some = icons.map((i) => act(i, i, { kind: 'terminal' }, { icon: `lib:action-${i}` }))
    await set([...some, act('emoji', 'Emoji', { kind: 'terminal' }, { icon: '🍏' }), act('hello', 'Hello page', { kind: 'app-page', appId: 'hello', view: 'main' })])
    await expect(button('hello')).toBeVisible()
    await saveShot(SHOTS, page, 'strip-buttons.png')
    await saveShot(SHOTS, page.getByTestId('icon-strip'), 'strip-buttons-close.png')

    await set(Array.from({ length: 4 }, (_, n) => some.map((a) => ({ ...a, id: `${a.id}-${n}` }))).flat())
    await expect(button('calendar-3')).toBeAttached()
    const strip = page.getByTestId('icon-strip')
    await saveShot(SHOTS, page, 'strip-overfull.png')
    const width = (await strip.boundingBox())!.width
    await button('calendar-3').scrollIntoViewIfNeeded()
    await expect(button('calendar-3')).toBeInViewport({ ratio: 1 })
    // The panels' and the apps' icons went up with them.
    await expect(page.getByTestId('strip-files')).not.toBeInViewport()
    expect((await strip.boundingBox())!.width).toBe(width)
    await saveShot(SHOTS, page, 'strip-overfull-end.png')
  })
})
