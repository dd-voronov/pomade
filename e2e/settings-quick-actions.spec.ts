// modules: core, projects
// E-067 / T-437 e2e — Settings ▸ Quick actions: the empty page, adding each of Pomade's actions, what a
// line says and unfolds to, names that follow the details, details that are refused, the icon picker, the
// places, the order by drag and by keyboard, actions that cannot work now, and the page opened at one
// action. Every change is read back from `.pomade/settings.json` `quickActions`. The tests build on each
// other. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import type { QuickAction } from '../src/shared/types'
import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { HELLO_DIR } from './fixtures/hello-app'
import { readSettingsJson, settingsJsonPath } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-437 Settings ▸ Quick actions', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appsRoot: string
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    appsRoot = await tempDir('pomade-settings-quick-')
    const manifest = JSON.parse(await fs.readFile(join(HELLO_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>
    const own = async (id: string, name: string, tabViews?: unknown): Promise<string> => {
      const dir = join(appsRoot, id)
      await fs.cp(HELLO_DIR, dir, { recursive: true })
      const plain = { shortcuts: undefined, events: undefined, skills: undefined, tabKinds: undefined }
      await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, ...plain, id, name, tabViews }))
      return dir
    }
    const dirs = [
      await own('harbor', 'Harbor', [
        { id: 'problems', title: 'Problems', route: 'board' },
        { id: 'solutions', title: 'Solutions', route: 'needs-you' }
      ]),
      await own('almanac', 'Almanac')
    ]
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as object
    await fs.writeFile(configPath, JSON.stringify({ ...config, groups: [{ id: 'games', name: 'Games', order: 0, icon: '🎲' }] }))
    app = await launchApp(fixture, { POMADE_DEV_APPS: dirs.join(';') })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId('projects-panel-settings').click()
    await page.getByTestId('settings-nav-quickactions').click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appsRoot) await fs.rm(appsRoot, { recursive: true, force: true })
  })

  const id = (name: string) => page.getByTestId(name)
  const modal = () => id('settings-modal')
  const box = async (of: Locator) => present(await of.boundingBox(), String(of))
  const right = async (of: Locator): Promise<number> => {
    const b = await box(of)
    return b.x + b.width
  }

  const stored = async (): Promise<QuickAction[]> =>
    ((await readSettingsJson(fixture.workspaceRoot)).quickActions as QuickAction[] | undefined) ?? []
  /** The stored action at `i`, without its id. */
  const storedAt = async (i: number): Promise<Omit<QuickAction, 'id'> | undefined> => {
    const action = (await stored())[i]
    if (!action) return undefined
    const { id: _id, ...rest } = action
    return rest
  }
  const names = () => modal().locator('[data-quick-action] [aria-expanded][data-testid$="-line"]')

  /** Add one of Pomade's actions; its parts are `part('…')`. */
  async function add(kind: string): Promise<(part: string) => Locator> {
    const before = (await stored()).length
    await id('quick-action-add').click()
    await id(`quick-action-add-${kind}`).click()
    await expect(id('quick-action-menu')).toHaveCount(0)
    await expect.poll(async () => (await stored()).length).toBe(before + 1)
    return partsOf(before)
  }
  async function partsOf(i: number): Promise<(part: string) => Locator> {
    const action = (await stored())[i]
    return (part) => id(`quick-action-${action.id}-${part}`)
  }

  async function dropAt(from: number, target: number, side: 'top' | 'bottom', release = true): Promise<void> {
    const handle = (await partsOf(from))('handle')
    const lines = modal().locator('[data-quick-action]')
    const b = await box(lines.nth(target))
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    const at = { dataTransfer, clientX: b.x + 40, clientY: side === 'top' ? b.y + 4 : b.y + b.height - 4 }
    await handle.dispatchEvent('dragstart', { dataTransfer })
    await lines.nth(target).dispatchEvent('dragover', at)
    if (!release) return
    await lines.nth(target).dispatchEvent('drop', at)
    await handle.dispatchEvent('dragend', { dataTransfer })
  }

  test('the page is right after Apps; without an action one line says what they are', async () => {
    await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button').nth(2)).toHaveText('Quick actions')
    const hint = id('quick-actions-hint')
    await expect(hint).toHaveText('Your own buttons in the icon strip. Each works in the project you are in.')
    expect((await box(hint)).height).toBeLessThan(26)
    await expect(modal().locator('[data-quick-action]')).toHaveCount(0)
    await saveShot(SHOTS, modal(), '01-empty')
  })

  test('the Add menu: Pomade’s six actions, ending where its button ends; arrows move, Escape closes it alone', async () => {
    const button = id('quick-action-add')
    await button.click()
    const menu = id('quick-action-menu')
    await expect(menu.getByRole('menuitem')).toHaveText([
      'New terminal', 'Run a command', 'Start an agent', 'Open a file', 'Open a web page', 'Open an app page'
    ])
    await expect(menu).toContainText('Pomade')
    expect(await right(menu)).toBeCloseTo(await right(button), 0)
    await page.keyboard.press('ArrowDown')
    await expect(id('quick-action-add-terminal')).toBeFocused()
    await saveShot(SHOTS, page, '02-add-menu')
    await page.keyboard.press('ArrowUp')
    await expect(id('quick-action-add-app-page')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(modal()).toBeVisible()
    await expect(button).toBeFocused()
    await expect(modal().locator('[data-quick-action]')).toHaveCount(0)
  })

  test('a terminal is finished as added: unfolded, named and shown everywhere', async () => {
    const terminal = await add('terminal')
    await expect(terminal('line')).toHaveAttribute('aria-expanded', 'true')
    await expect(terminal('line')).toBeFocused()
    await expect(terminal('line')).toHaveText('TerminalNew terminalEverywhere')
    await expect(terminal('problem')).toHaveCount(0)
    expect(await storedAt(0)).toEqual({ name: 'Terminal', does: { kind: 'terminal' } })
    await saveShot(SHOTS, modal(), '03-terminal')
    await terminal('line').click()
    await expect(terminal('body')).toHaveCount(0)
  })

  test('a command: unfinished until written; its name follows until it is changed; Escape puts the text back', async () => {
    const command = await add('command')
    const field = command('command')
    await expect(field).toBeFocused()
    await expect(command('line')).toHaveText('Run a commandWrite a commandEverywhere')
    await field.fill('npm run dev')
    expect(await storedAt(1)).toMatchObject({ does: { command: '' } })
    await field.press('Enter')
    await expect(command('problem')).toHaveCount(0)
    await expect.poll(() => storedAt(1)).toEqual({ name: 'npm run dev', does: { kind: 'command', command: 'npm run dev' } })

    await field.fill('something else')
    await page.keyboard.press('Escape')
    await expect(field).toHaveValue('npm run dev')
    await expect(modal()).toBeVisible()

    await command('name').fill('Dev server')
    await field.click()
    await field.fill('npm run dev -- --host')
    await command('name').click()
    await expect.poll(() => storedAt(1)).toEqual({ name: 'Dev server', does: { kind: 'command', command: 'npm run dev -- --host' } })
    // Every control ends where the word of the line ends.
    for (const part of ['name', 'command', 'icon', 'default', 'remove']) {
      expect(await right(command(part)), part).toBeCloseTo(await right(command('shown')), 0)
    }
    await saveShot(SHOTS, modal(), '04-command')
    await command('line').click()
  })

  test('an agent is chosen from those + offers', async () => {
    const agent = await add('agent')
    await expect(agent('agent')).toBeFocused()
    await expect(agent('problem')).toHaveText('Choose an agent')
    const roster = await page.evaluate(() => window.pomade.agents.roster())
    await expect(agent('agent').locator('option')).toHaveText(['Choose an agent', ...roster.map((a) => a.name)])
    await agent('agent').selectOption(roster[0].id)
    await expect(agent('problem')).toHaveCount(0)
    await expect.poll(() => storedAt(2)).toEqual({ name: roster[0].name, does: { kind: 'agent', agentId: roster[0].id } })
    await saveShot(SHOTS, modal(), '05-agent')
    await agent('line').click()
  })

  test('a file inside the project; a path that leaves it is refused in words and not saved', async () => {
    const file = await add('file')
    await file('path').fill('../secrets.md')
    await page.keyboard.press('Enter')
    await expect(file('path-refused')).toHaveText('This path leaves the project. Name a file inside it.')
    await expect(file('path')).toHaveAttribute('aria-invalid', 'true')
    expect(await storedAt(3)).toMatchObject({ does: { path: '' } })
    await saveShot(SHOTS, modal(), '06-file-refused')
    await file('path').fill('./docs/plan.md')
    await expect(file('path-refused')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(file('path')).toHaveValue('docs/plan.md')
    await expect.poll(() => storedAt(3)).toEqual({ name: 'plan.md', does: { kind: 'file', path: 'docs/plan.md' } })
    await saveShot(SHOTS, modal(), '07-file')
    await file('line').click()
  })

  test('a web page gets https:// when no scheme is typed', async () => {
    const web = await add('web')
    await web('url').fill('example.com/docs')
    await web('name').click()
    await expect(web('url')).toHaveValue('https://example.com/docs')
    await expect.poll(() => storedAt(4)).toEqual({ name: 'example.com', does: { kind: 'web', url: 'https://example.com/docs' } })
    await saveShot(SHOTS, modal(), '08-web')
    await web('line').click()
  })

  test('an app page: the app, then the page; an app with one page needs no choice', async () => {
    const opens = await add('app-page')
    await expect(opens('problem')).toHaveText('Choose an app')
    await expect(opens('page')).toHaveCount(0)
    await saveShot(SHOTS, modal(), '09-unfinished')
    await expect(opens('app').locator('option')).toHaveText(['Choose an app', 'Almanac', 'Harbor'])
    await opens('app').selectOption('almanac')
    await expect(opens('problem')).toHaveCount(0)
    await expect.poll(() => storedAt(5)).toEqual({ name: 'Almanac', does: { kind: 'app-page', appId: 'almanac', view: 'main' } })
    await opens('app').selectOption('harbor')
    await expect(opens('problem')).toHaveText('Choose a page')
    await expect(opens('page').locator('option')).toHaveText(['Choose a page', 'Main tab', 'Problems', 'Solutions'])
    await saveShot(SHOTS, modal(), '10-choose-a-page')
    await opens('page').selectOption('problems')
    await expect(opens('line')).toHaveText('ProblemsOpen an app page · HarborEverywhere')
    await expect.poll(() => storedAt(5)).toEqual({ name: 'Problems', does: { kind: 'app-page', appId: 'harbor', view: 'problems' } })
  })

  test('the icon picker has no images; a pick closes it, Escape closes it alone', async () => {
    const action = await partsOf(5)
    const button = await box(action('icon'))
    const below = await box(action('default'))
    await action('icon').click()
    const popover = id('quick-action-icon-popover')
    await expect(popover.getByRole('tab')).toHaveText(['Icons', 'Emoji'])
    expect(await box(action('icon'))).toEqual(button)
    expect(await box(action('default'))).toEqual(below)
    expect(await right(popover)).toBeCloseTo(button.x + button.width, 0)
    await saveShot(SHOTS, page, '11-icon-picker')
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(modal()).toBeVisible()
    await expect(action('icon')).toBeFocused()

    await action('icon').click()
    await id('quick-action-lib-usecase-knowledge').click()
    await expect(popover).toHaveCount(0)
    await expect(action('line').locator('[data-lib-icon="lib:usecase-knowledge"]')).toBeVisible()
    await expect.poll(() => storedAt(5)).toMatchObject({ icon: 'lib:usecase-knowledge' })
    await action('icon').click()
    await id('quick-action-mode-emoji').click()
    await saveShot(SHOTS, page, '12-icon-picker-emoji')
    await popover.locator('[data-testid^="quick-action-emoji-"][aria-label]').first().click()
    await expect.poll(async () => (await storedAt(5))?.icon).not.toMatch(/^lib:/)
    await action('icon').click()
    await id('quick-action-icon-clear').click()
    await expect(action('line').getByTestId('app-icon-harbor')).toBeVisible()
    await expect.poll(() => storedAt(5)).not.toHaveProperty('icon')
  })

  test('the places: exceptions of Everywhere, or the only ones; the other choice clears them', async () => {
    const action = await partsOf(5)
    const pick = async (...places: string[]): Promise<void> => {
      await action('places-add').click()
      for (const p of places) await id(`place-${p}`).click()
      await expect(id('place-picker')).toHaveCount(0)
    }
    await expect(action('places')).toContainText('Except in')
    await pick('__workspace__')
    await expect(action('shown')).toHaveText('Everywhere but 1 place')
    await expect.poll(() => storedAt(5)).toMatchObject({ shown: { projects: { __workspace__: 'hidden' } } })

    await action('default').selectOption('hidden')
    await expect(action('shown')).toHaveText('No place chosen')
    await expect(action('places')).toContainText('Shown in')
    await expect.poll(async () => (await storedAt(5))?.shown).toEqual({ default: 'hidden' })
    await pick('games', 'games')
    await pick('none', fixture.projects.alpha)
    await expect(action('shown')).toHaveText('2 places')
    await expect(action('places').locator('[data-kind]')).toHaveCount(2)
    await expect.poll(async () => (await storedAt(5))?.shown).toEqual({
      default: 'hidden',
      groups: { games: 'shown' },
      projects: { [fixture.projects.alpha]: 'shown' }
    })
    await saveShot(SHOTS, modal(), '13-places')
    await action('places-add').click()
    await saveShot(SHOTS, page, '14-place-picker')
    await page.keyboard.press('Escape')
    await expect(id('place-picker')).toHaveCount(0)
    await expect(modal()).toBeVisible()

    await action('default').selectOption('shown')
    await expect(action('shown')).toHaveText('Everywhere')
    await expect.poll(() => storedAt(5)).not.toHaveProperty('shown')
    await action('line').click()
    await saveShot(SHOTS, modal(), '15-folded')
  })

  test('the order: ↑ ↓ on a handle keep the focus on it, and a drop goes where its line shows', async () => {
    const order = async (): Promise<string[]> => (await stored()).map((a) => a.does.kind)
    const terminal = await partsOf(0)
    await terminal('handle').focus()
    // Up from the first place does nothing, and the next change does not bring the focus back here.
    await page.keyboard.press('ArrowUp')
    await terminal('line').click()
    for (const [typed, name] of [['Shell', 'Shell'], ['', 'Terminal']]) {
      await terminal('name').fill(typed)
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await storedAt(0))?.name).toBe(name)
      await expect(terminal('name')).toBeFocused()
    }
    await terminal('line').click()
    await terminal('handle').focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(terminal('handle')).toBeFocused()
    await expect(terminal('handle')).toHaveAccessibleName('Move Terminal, 3 of 6')
    await expect.poll(order).toEqual(['command', 'agent', 'terminal', 'file', 'web', 'app-page'])

    // Below the last line, then above the first. A drop where the line stands shows no drop line.
    await dropAt(0, 5, 'bottom')
    await expect.poll(order).toEqual(['agent', 'terminal', 'file', 'web', 'app-page', 'command'])
    // With the mouse, through the browser's own drag.
    await (await partsOf(5))('handle').dragTo((await partsOf(0))('line'), { targetPosition: { x: 60, y: 4 } })
    await expect.poll(order).toEqual(['command', 'agent', 'terminal', 'file', 'web', 'app-page'])
    await dropAt(1, 0, 'bottom', false)
    await expect(id('quick-action-drop-line')).toHaveCount(0)
    await dropAt(1, 3, 'bottom', false)
    const drop = await box(id('quick-action-drop-line'))
    const third = await box(modal().locator('[data-quick-action]').nth(3))
    expect(Math.abs(drop.y + drop.height / 2 - (third.y + third.height))).toBeLessThanOrEqual(1)
    await saveShot(SHOTS, modal(), '16-dragging')
    await (await partsOf(1))('handle').dispatchEvent('dragend', {})
    await expect(id('quick-action-drop-line')).toHaveCount(0)
    await expect(names()).toHaveCount(6)
  })

  test('an action of a disabled app says so, and stays editable and removable', async () => {
    const action = await partsOf(5)
    await page.evaluate(() => window.pomade.apps.setDisabled('harbor', true))
    await expect(action('problem')).toHaveText('Harbor is disabled')
    await action('line').click()
    await expect(action('app')).toHaveValue('harbor')
    await expect(action('page')).toHaveCount(0)
    await saveShot(SHOTS, modal(), '17-app-disabled')
    await action('name').fill('Trouble')
    await page.keyboard.press('Enter')
    await expect.poll(() => storedAt(5)).toEqual({ name: 'Trouble', does: { kind: 'app-page', appId: 'harbor', view: 'problems' } })
    await page.evaluate(() => window.pomade.apps.setDisabled('harbor', false))
    await expect(action('problem')).toHaveCount(0)
    await expect(action('page')).toHaveValue('problems')

    await action('remove').click()
    await expect.poll(async () => (await stored()).length).toBe(5)
    await expect((await partsOf(4))('line')).toBeFocused()
  })

  test('opened at an action, the page shows it unfolded; what is gone is named', async () => {
    await app.close()
    const actions: QuickAction[] = [
      ...Array.from({ length: 18 }, (_, i): QuickAction => ({ id: `t${i}`, name: `Terminal ${i}`, does: { kind: 'terminal' } })),
      { id: 'old-app', name: 'Old board', does: { kind: 'app-page', appId: 'lighthouse', view: 'main' } },
      { id: 'old-agent', name: 'Reviewer', does: { kind: 'agent', agentId: 'reviewer' } },
      {
        id: 'long',
        name: 'A name that is much longer than an icon strip would ever need',
        does: { kind: 'command', command: 'npm run build && npm run test:unit -- --reporter=verbose && npm run e2e' }
      }
    ]
    await fs.writeFile(settingsJsonPath(fixture.workspaceRoot), JSON.stringify({ quickActions: actions }))
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.evaluate(() => window.__pomadeStores.useSettingsStore.getState().openSettings('quickactions', 'old-agent'))
    await expect(id('quick-action-old-agent-body')).toBeInViewport({ ratio: 1 })
    await expect(modal().locator('[data-testid$="-line"][aria-expanded="true"]')).toHaveCount(1)
    await expect(id('quick-action-old-agent-problem')).toHaveText('reviewer is not among the agents')
    await expect(id('quick-action-old-app-problem')).toHaveText('lighthouse is not installed')
    // The words of a long line give way; where it shows stays whole.
    const content = await box(id('settings-content-quickactions'))
    expect(await right(id('quick-action-long-shown'))).toBeLessThan(content.x + content.width)
    await saveShot(SHOTS, modal(), '18-opened-at-an-action')
  })
})
