// modules: core, projects
// T-405 e2e — an app's group row (docs/HOST-API.md §1 `groupRow`, §4 `groupRow`). A copy of the hello
// fixture declares a `groupRow` that opens its `crew` screen (a stand-in of Crew's Group Leader). Pomade
// draws the row first in every top-level group — never in a sub-group — in bold accent text with a line
// under it; the app sets its number (`groupRow.setCount`); a click opens the app's screen keyed by the
// group's id, and the row carries an accent border while that screen is in front. The group's menu hides
// or shows the row, which moves the projects up by the space the row takes and changes nothing else.
// A folded group shows the rows' numbers in the red bubble — a hidden row's too — and the rest as a small
// "+N" at its corner; alone, the rest is a grey pill. Groups added, renamed and removed update live.
// T-440 — with Settings ▸ General ▸ "Group Leader line always visible" on, a folded group keeps the row
// under its header: the header counts only what is not on screen, a drag over the row is over its group,
// and the setting survives a restart. Off (default), folding hides the row.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { hoverClick } from './fixtures/interactions'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'
import { present } from './fixtures/assert'
import { tempDir } from './fixtures/temp'

const SHOTS = shotsDir(__filename)

// Group ids as Pomade makes them (nanoid): one starts with "_", which a screen key now allows.
const POM = '_pomGroup1'
const JOBS = 'jobsGroup2'
const TOOLS = 'toolsGroup3'
const GAMMA = 'proj-gamma'

test.describe('T-405 an app group row', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appDir: string
  let app: ElectronApplication
  let page: Page
  let tab: Frame

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    appDir = await tempDir('pomade-hello-group-row-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(join(appDir, 'manifest.json'), JSON.stringify({ ...manifest, groupRow: { title: 'Group Leader', screen: 'crew' } }))
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: Record<string, unknown>[] }
    await fs.writeFile(
      configPath,
      JSON.stringify({
        groups: [
          { id: POM, name: 'Pomade', order: 0 },
          { id: TOOLS, name: 'Tools', parentId: POM, order: 0 },
          { id: JOBS, name: 'Job search', order: 1 }
        ],
        projects: [
          { ...config.projects[0], groupId: POM },
          { ...config.projects[1], groupId: JOBS },
          { id: GAMMA, name: 'Gamma', rootPath: 'Apps/gamma', groupId: TOOLS, visibleAgents: ['*'], order: 0 }
        ]
      })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await openHelloFromMenu(page)
    tab = await connectedFrame(page.getByTestId('app-frame-hello'))
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  const row = (groupId: string) => page.getByTestId(`group-row-${groupId}-hello`)
  const rows = (groupId: string) => page.getByTestId(`group-rows-${groupId}`)
  const projectsPanel = () => page.getByRole('navigation', { name: 'Projects', exact: true })
  const box = async (testId: string) => present(await page.getByTestId(testId).boundingBox(), testId)
  const style = (testId: string, props: string[]) =>
    page.getByTestId(testId).evaluate((el, ps) => {
      const cs = getComputedStyle(el)
      return Object.fromEntries(ps.map((p) => [p, cs.getPropertyValue(p)]))
    }, props)
  const token = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
  const rgb = (hex: string) => page.evaluate((h) => {
    const el = document.createElement('i')
    el.style.color = h
    document.body.append(el)
    const c = getComputedStyle(el).color
    el.remove()
    return c
  }, hex)

  async function setFolded(groupId: string, folded: boolean): Promise<void> {
    await page.evaluate(
      ({ id, want }) => {
        const ui = window.__pomadeStores.useWorkspaceUiStore.getState()
        if (ui.isCollapsed(id) !== want) ui.toggleGroupCollapsed(id)
      },
      { id: groupId, want: folded }
    )
  }

  async function toggleRowFromMenu(groupId: string, label: string): Promise<void> {
    await hoverClick(page.getByTestId(`group-header-${groupId}`), page.getByTestId(`group-menu-${groupId}`))
    const item = page.getByTestId(`group-row-toggle-${groupId}-hello`)
    await expect(item).toContainText(label)
    await item.click()
  }

  async function setRowsStay(on: boolean): Promise<void> {
    await page.getByTestId('projects-panel-settings').click()
    await page.getByTestId('setting-group-rows-always-visible').setChecked(on)
    await page.getByTestId('modal-close').click()
  }

  const savedSetting = async (): Promise<unknown> =>
    (JSON.parse(await fs.readFile(join(fixture.workspaceRoot, '.pomade/settings.json'), 'utf8')) as Record<string, unknown>)
      .groupRowsAlwaysVisible

  async function savedGroups(): Promise<{ id: string; hiddenAppRows?: string[] }[]> {
    const text = await fs.readFile(join(fixture.workspaceRoot, '.pomade/workspace.json'), 'utf8')
    return (JSON.parse(text) as { groups: { id: string; hiddenAppRows?: string[] }[] }).groups
  }

  test('the row is first in every top-level group, never in a sub-group: bold accent text, a line under it', async () => {
    await expect(row(POM)).toBeVisible()
    await expect(row(JOBS)).toBeVisible()
    await expect(row(POM)).toHaveText('Group Leader')
    await expect(page.getByTestId(`group-header-${TOOLS}`)).toBeVisible()
    await expect(page.getByTestId(`group-rows-${TOOLS}`)).toHaveCount(0)
    // First in its group: right under the header, above the group's projects and sub-groups.
    const header = await box(`group-header-${POM}`)
    const rowBox = await box(`group-row-${POM}-hello`)
    const alphaBox = await box(`project-${fixture.projects.alpha}`)
    // T-427 — a header without a colour: the row starts 8px above the header's bottom edge.
    expect(rowBox.y).toBe(header.y + header.height - 8)
    expect(rowBox.y + rowBox.height).toBeLessThan(alphaBox.y)
    // As wide as the group's list: its edges where a project row's are, less indented than the projects.
    expect(rowBox.x + rowBox.width).toBe(alphaBox.x + alphaBox.width)
    expect(rowBox.x).toBe(alphaBox.x - 14)
    expect(await style(`group-row-${POM}-hello`, ['font-weight', 'color', 'box-shadow'])).toEqual({
      'font-weight': '700',
      color: await rgb(await token('--badge-fg')),
      'box-shadow': 'none'
    })
    expect(await style(`group-rows-${POM}`, ['border-bottom-width', 'border-bottom-style', 'border-bottom-color'])).toEqual({
      'border-bottom-width': '1px',
      'border-bottom-style': 'solid',
      'border-bottom-color': await rgb(await token('--border-strong'))
    })
    await saveShot(SHOTS, projectsPanel(), '01-rows.png')
  })

  test('groupRow.setCount puts the number on the row; a sub-group or no group is refused', async () => {
    expect(await callIn(tab, 'groupRow.setCount', { groupId: POM, count: 3 })).toEqual({ ok: true, value: {} })
    await expect(page.getByTestId(`group-row-count-${POM}-hello`)).toHaveText('3')
    await expect(page.getByTestId(`group-row-count-${JOBS}-hello`)).toHaveCount(0)
    expect(await callIn(tab, 'groupRow.setCount', { groupId: TOOLS, count: 1 })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(tab, 'groupRow.setCount', { groupId: 'nope', count: 1 })).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await callIn(tab, 'groupRow.setCount', { groupId: POM, count: -1 })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    await expect(page.getByTestId(`group-row-count-${POM}-hello`)).toHaveText('3')
  })

  test('a click opens the app screen keyed by the group; the row has an accent border while it is in front', async () => {
    const before = await box(`group-row-${POM}-hello`)
    await row(POM).click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', `hello/crew/${POM}`)
    await expect(row(POM)).toHaveAttribute('data-active', 'true')
    await expect(row(JOBS)).toHaveAttribute('data-active', 'false')
    await expect(page.locator('[data-project-row][data-active="true"]')).toHaveCount(0)
    const screen = await connectedFrame(
      page.locator(`[data-testid="screen-slot"][data-screen-id="hello/crew/${POM}"]`).getByTestId('screen-frame-hello')
    )
    expect(await screen.evaluate(() => window.__hello.welcome)).toMatchObject({ surface: 'screen', screen: 'crew', key: POM })
    const accent = await rgb(await token('--accent'))
    // The fill eases in (the row's background transition): wait for where it settles.
    const raised = await rgb(await token('--panel-raised'))
    await expect.poll(async () => (await style(`group-row-${POM}-hello`, ['background-color']))['background-color']).toBe(raised)
    expect((await style(`group-row-${POM}-hello`, ['box-shadow']))['box-shadow']).toContain(`${accent} 0px 0px 0px 2px inset`)
    // The border is inset: the row keeps its box.
    expect(await box(`group-row-${POM}-hello`)).toEqual(before)
    await saveShot(SHOTS, projectsPanel(), '02-active.png')

    // T-427 — the row's top edge lies over the header: a click there opens the screen, never folds the group.
    await row(JOBS).click({ position: { x: 80, y: 1 } })
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', `hello/crew/${JOBS}`)
    await expect(row(POM)).toHaveAttribute('data-active', 'false')
    await expect(row(JOBS)).toHaveAttribute('data-active', 'true')

    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', '')
    await expect(row(JOBS)).toHaveAttribute('data-active', 'false')
  })

  test("the group's menu hides the row: the projects move up by the space it takes, nothing else changes", async () => {
    const header = await box(`group-header-${POM}`)
    const rowsBox = await box(`group-rows-${POM}`)
    const alpha = await box(`project-${fixture.projects.alpha}`)
    const jobsRows = await box(`group-rows-${JOBS}`)

    await toggleRowFromMenu(POM, 'Hide group leader')
    await expect(rows(POM)).toHaveCount(0)
    await expect.poll(async () => (await savedGroups()).find((g) => g.id === POM)?.hiddenAppRows).toEqual(['hello'])
    // Its height and 5px margin, less the 10px it sits closer to the header than a list does (T-427).
    const moved = rowsBox.height + 5 - 10
    expect(await box(`group-header-${POM}`)).toEqual(header)
    expect(await box(`project-${fixture.projects.alpha}`)).toEqual({ ...alpha, y: alpha.y - moved })
    expect(await box(`group-rows-${JOBS}`)).toEqual({ ...jobsRows, y: jobsRows.y - moved })
    // The other group keeps its row; a hidden row still takes its number.
    await expect(row(JOBS)).toBeVisible()
    expect(await callIn(tab, 'groupRow.setCount', { groupId: POM, count: 4 })).toEqual({ ok: true, value: {} })
    await saveShot(SHOTS, projectsPanel(), '03-hidden.png')

    await toggleRowFromMenu(POM, 'Show group leader')
    await expect(row(POM)).toBeVisible()
    await expect.poll(async () => (await savedGroups()).find((g) => g.id === POM)?.hiddenAppRows).toBeUndefined()
    expect(await box(`group-rows-${POM}`)).toEqual(rowsBox)
    expect(await box(`project-${fixture.projects.alpha}`)).toEqual(alpha)
    await expect(page.getByTestId(`group-row-count-${POM}-hello`)).toHaveText('4')
    // A sub-group's menu offers no row.
    await hoverClick(page.getByTestId(`group-header-${TOOLS}`), page.getByTestId(`group-menu-${TOOLS}`))
    await expect(page.getByTestId(`group-highlight-${TOOLS}`)).toBeVisible()
    await expect(page.getByTestId(`group-row-toggle-${TOOLS}-hello`)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(`group-highlight-${TOOLS}`)).toHaveCount(0)
  })

  test('a folded group: the rows in the red bubble, the rest as +N at its corner — a hidden row still counts', async () => {
    // Two unread tabs in the group's projects (one in its sub-group), as "Mark unread" leaves them.
    await page.evaluate(
      ({ a, g }) => {
        const tabs = window.__pomadeStores.useTabsStore.getState()
        for (const [pid, path] of [[a, 'Projects/alpha/notes.txt'], [g, 'Apps/gamma/README.md']]) {
          const id = `${pid}-unread`
          tabs.openTab({ id, projectId: pid, kind: 'doc', title: path.split('/').pop(), path, mode: 'raw', dirty: false })
          tabs.updateTab(pid, id, { attention: true })
        }
      },
      { a: fixture.projects.alpha, g: GAMMA }
    )
    await page.mouse.move(1, 1)
    await setFolded(POM, true)
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveText('4')
    await expect(page.getByTestId(`group-attention-${POM}`)).toHaveText('+2')
    // "+N" sits at the bubble's upper right corner: right of it, its top 6px above the bubble's.
    const bubble = await box(`group-row-attention-${POM}`)
    const rest = await box(`group-attention-${POM}`)
    expect(rest.x).toBeGreaterThan(bubble.x + bubble.width)
    expect(rest.x - (bubble.x + bubble.width)).toBeLessThan(2)
    expect(rest.y).toBe(bubble.y - 6)
    expect(await style(`group-attention-${POM}`, ['font-size', 'font-weight', 'color'])).toEqual({
      'font-size': '10px',
      'font-weight': '600',
      color: await rgb(await token('--text-muted'))
    })
    await saveShot(SHOTS, projectsPanel(), '04-folded.png')

    // Hidden, the row's number still counts in the bubble.
    await setFolded(POM, false)
    await toggleRowFromMenu(POM, 'Hide group leader')
    await page.mouse.move(1, 1)
    await setFolded(POM, true)
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveText('4')
    await expect(page.getByTestId(`group-attention-${POM}`)).toHaveText('+2')
    await saveShot(SHOTS, projectsPanel(), '05-folded-hidden.png')

    // No row number: the rest alone is a quiet grey pill.
    expect(await callIn(tab, 'groupRow.setCount', { groupId: POM, count: 0 })).toEqual({ ok: true, value: {} })
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveCount(0)
    await expect(page.getByTestId(`group-attention-${POM}`)).toHaveText('2')
    expect(await style(`group-attention-${POM}`, ['background-color', 'color'])).toEqual({
      'background-color': await rgb(await token('--active-bg')),
      color: await rgb(await token('--text-muted'))
    })
    await saveShot(SHOTS, projectsPanel(), '06-folded-rest-only.png')
    await setFolded(POM, false)
    await toggleRowFromMenu(POM, 'Show group leader')
    await expect(row(POM)).toBeVisible()
  })

  test('groups added, renamed, moved and removed update live', async () => {
    const added = 'addedGroup4'
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().addGroup({ id, name: 'Added', order: 2 }), added)
    await expect(row(added)).toBeVisible()
    expect(await callIn(tab, 'groupRow.setCount', { groupId: added, count: 2 })).toEqual({ ok: true, value: {} })
    await expect(page.getByTestId(`group-row-count-${added}-hello`)).toHaveText('2')
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().updateGroup(id, { name: 'Renamed' }), added)
    await expect(page.getByTestId(`group-name-${added}`)).toHaveText('Renamed')
    await expect(page.getByTestId(`group-row-count-${added}-hello`)).toHaveText('2')
    // Moved under another group it is a sub-group: no row, and its number does not come back.
    await page.evaluate(
      ({ id, parent }) => window.__pomadeStores.useWorkspaceStore.getState().updateGroup(id, { parentId: parent }),
      { id: added, parent: JOBS }
    )
    await expect(page.getByTestId(`group-header-${added}`)).toBeVisible()
    await expect(rows(added)).toHaveCount(0)
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().updateGroup(id, { parentId: undefined }), added)
    await expect(row(added)).toBeVisible()
    await expect(page.getByTestId(`group-row-count-${added}-hello`)).toHaveCount(0)
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().deleteGroup(id), added)
    await expect(page.getByTestId(`group-header-${added}`)).toHaveCount(0)
    expect(await callIn(tab, 'groupRow.setCount', { groupId: added, count: 1 })).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })

  test('"Group Leader line always visible" is off by default: folding hides the row. On, it stays under the folded header', async () => {
    const project = page.getByTestId(`project-${fixture.projects.alpha}`)
    const fold = () => page.getByTestId(`group-name-${POM}`).click()
    const expanded = page.getByTestId(`group-collapse-${POM}`)

    await fold()
    await expect(expanded).toHaveAttribute('aria-expanded', 'false')
    await expect(rows(POM)).toHaveCount(0)

    await page.getByTestId('projects-panel-settings').click()
    const setting = page.getByTestId('setting-group-rows-always-visible')
    await expect(setting).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Group Leader line always visible' })).toBeVisible()
    await saveShot(SHOTS, page, '07-setting.png')
    await setting.check()
    await expect.poll(savedSetting).toBe(true)
    await page.getByTestId('modal-close').click()

    // At once: the row is under the folded header, the projects and the sub-group stay hidden.
    await expect(row(POM)).toBeVisible()
    await expect(expanded).toHaveAttribute('aria-expanded', 'false')
    await expect(project).toHaveCount(0)
    await expect(page.getByTestId(`group-header-${TOOLS}`)).toHaveCount(0)
    const header = await box(`group-header-${POM}`)
    const line = await box(`group-row-${POM}-hello`)
    expect(line.y).toBe(header.y + header.height - 8)
    // The next section starts below the line, clear of it.
    const next = await box(`group-header-${JOBS}`)
    const lines = await box(`group-rows-${POM}`)
    expect(next.y).toBeGreaterThanOrEqual(lines.y + lines.height + 5)

    await fold()
    await expect(project).toBeVisible()
    await expect(row(POM)).toBeVisible()
    await fold()
    await expect(project).toHaveCount(0)
    await expect(row(POM)).toBeVisible()

    // A click on the line opens the app's screen, and the group stays folded.
    await row(POM).click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', `hello/crew/${POM}`)
    await expect(row(POM)).toHaveAttribute('data-active', 'true')
    await expect(expanded).toHaveAttribute('aria-expanded', 'false')
    // From the keyboard too: the line under a folded header is a button like any other.
    await row(JOBS).click()
    await row(POM).press('Enter')
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', `hello/crew/${POM}`)

    await setRowsStay(false)
    await expect(rows(POM)).toHaveCount(0)
    await setRowsStay(true)
    await expect(row(POM)).toBeVisible()
  })

  test('folded with its row, the header counts only what is not on screen; a hidden row stays hidden', async () => {
    expect(await callIn(tab, 'groupRow.setCount', { groupId: POM, count: 4 })).toEqual({ ok: true, value: {} })
    await page.mouse.move(1, 1)
    // The row carries its own number; the header has the two unread tabs of the projects alone.
    await expect(page.getByTestId(`group-row-count-${POM}-hello`)).toHaveText('4')
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveCount(0)
    await expect(page.getByTestId(`group-attention-${POM}`)).toHaveText('2')
    await saveShot(SHOTS, projectsPanel(), '08-folded-with-row.png')

    // Hidden for the group, folded and unfolded: no row, and its number is in the header again.
    await toggleRowFromMenu(POM, 'Hide group leader')
    await page.mouse.move(1, 1)
    await expect(rows(POM)).toHaveCount(0)
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveText('4')
    await expect(page.getByTestId(`group-attention-${POM}`)).toHaveText('+2')
    await expect(page.getByTestId(`group-folded-count-${POM}`)).toHaveAttribute('title', '4 on Group Leader, 2 others')
    await setFolded(POM, false)
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toBeVisible()
    await expect(rows(POM)).toHaveCount(0)
    await setFolded(POM, true)
    await toggleRowFromMenu(POM, 'Show group leader')
    await expect(row(POM)).toBeVisible()
    await expect(page.getByTestId(`group-row-attention-${POM}`)).toHaveCount(0)
  })

  test('a project dragged anywhere over the row of a folded group goes into that group', async () => {
    const beta = page.getByTestId(`project-${fixture.projects.beta}`)
    const groupOfBeta = () =>
      page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().projects.find((p) => p.id === id)?.groupId, fixture.projects.beta)
    const data = await page.evaluateHandle(() => new DataTransfer())
    await beta.dispatchEvent('dragstart', { dataTransfer: data })
    const line = await box(`group-rows-${POM}`)
    const fire = (type: string) =>
      page.evaluate(
        ({ t, x, y, d }) => {
          const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: d }
          document.elementFromPoint(x, y)?.dispatchEvent(new DragEvent(t, init))
        },
        // Its last pixel row: nearer the next group's header than its own.
        { t: type, x: line.x + line.width / 2, y: line.y + line.height - 1, d: data }
      )
    await fire('dragover')
    const header = await box(`group-header-${POM}`)
    const indicator = page.getByTestId('projects-panel-drop-indicator')
    await expect(indicator).toHaveAttribute('data-kind', 'into')
    expect(present(await indicator.boundingBox(), 'indicator').y).toBe(header.y)
    await fire('drop')
    await expect.poll(groupOfBeta).toBe(POM)
    await expect(beta).toHaveCount(0)
    await page.evaluate(
      ({ id, groupId }) => window.__pomadeStores.useWorkspaceStore.getState().updateProject(id, { groupId }),
      { id: fixture.projects.beta, groupId: JOBS }
    )
    await expect(beta).toBeVisible()
  })

  test('the setting survives a restart', async () => {
    await app.close()
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await setFolded(POM, true)
    await expect(row(POM)).toBeVisible()
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toHaveCount(0)
    await page.getByTestId('projects-panel-settings').click()
    await expect(page.getByTestId('setting-group-rows-always-visible')).toBeChecked()
    await page.getByTestId('modal-close').click()
    expect(await savedSetting()).toBe(true)

    // Two folded groups in a row, the second with a coloured header.
    await setFolded(JOBS, true)
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().updateGroup(id, { color: 'teal' }), JOBS)
    await expect(row(JOBS)).toBeVisible()
    await page.mouse.move(1, 1)
    await saveShot(SHOTS, projectsPanel(), '09-two-folded.png')
  })
})
