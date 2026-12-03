// modules: projects, core
// T-311 e2e — the Projects panel follows the active project (docs/modules/projects/groups-and-projects.md).
// A switch Pomade makes on its own (here: the workspace store's setActiveProject, the call a notice, an
// app or an agent tab call makes) unfolds the collapsed group around the project, scrolls its row into
// view and flashes it; the toast names the switch and its "Back to …" returns without a flash. A click
// on a row never flashes; the collapsed rail flashes the launcher; Settings has no switch for the toast.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)
const FILLERS = 'grp-fillers'
const FOLDED = 'grp-folded'
const FAR = 'proj-far'

async function shotOf(el: Locator | Page, name: string): Promise<void> {
  if (!SHOTS) return
  await saveShot(SHOTS, el, name)
}

interface SwitchSeen {
  /** Every project row that flashed, watched until two frames after the switch landed. */
  flashed: string[]
  /** The switch toasts showing at that moment. */
  toasts: string[]
}

/** Runs `how` towards project `id` in the page and reports what showed: `jump` = a switch Pomade
 *  makes; `click` = the user's click on the row; `back` = a click on the switch toast's Back. */
function flashesDuring(page: Page, how: 'jump' | 'click' | 'back', id: string): Promise<SwitchSeen> {
  return page.evaluate(
    ({ how, id }) =>
      new Promise<SwitchSeen>((resolve) => {
        const seen: string[] = []
        const note = (el: Element): void => {
          const row = el.getAttribute('data-project-row')
          if (row && el.getAttribute('data-reveal-flash') === 'true') seen.push(row)
        }
        const obs = new MutationObserver((records) => {
          for (const r of records) {
            if (r.type === 'attributes') note(r.target as Element)
            for (const n of r.addedNodes) {
              if (n instanceof Element) n.querySelectorAll('[data-reveal-flash]').forEach(note)
            }
          }
        })
        obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-reveal-flash'] })
        const ws = window.__pomadeStores.useWorkspaceStore
        if (how === 'jump') ws.getState().setActiveProject(id)
        else if (how === 'click') document.querySelector<HTMLElement>(`[data-testid="project-${id}"]`)?.click()
        else document.querySelector<HTMLElement>('[data-testid="project-switch-back"]')?.click()
        const done = (): void => {
          obs.disconnect()
          const toasts = [...document.querySelectorAll('[data-testid="project-switch-toast"]')].map((t) => t.textContent ?? '')
          resolve({ flashed: seen, toasts })
        }
        // The flash is set in a passive effect after the switch commits; under load that can be
        // several frames later. Wait for a flash, or a quiet second when none comes.
        let quietUntil = 0
        const settle = (): void => {
          if (ws.getState().activeProjectId !== id) return void requestAnimationFrame(settle)
          if (!quietUntil) quietUntil = performance.now() + 1000
          if (seen.length > 0 || performance.now() >= quietUntil) return void requestAnimationFrame(done)
          requestAnimationFrame(settle)
        }
        settle()
      }),
    { how, id }
  )
}

function activeProject(page: Page): Promise<string> {
  return page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)
}

test.describe('T-311 the Projects panel reveals the project Pomade switched to', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    // Enough filler rows above the folded group that its project sits below the panel's fold.
    const fillers = Array.from({ length: 40 }, (_, i) => ({
      id: `proj-fill-${i}`,
      name: `Filler ${i}`,
      rootPath: 'Projects/beta',
      groupId: FILLERS,
      visibleAgents: ['*'],
      order: i
    }))
    const config = {
      groups: [
        { id: FILLERS, name: 'Fillers', order: 0 },
        { id: FOLDED, name: 'Folded', order: 1 }
      ],
      ungroupedOrder: 2,
      projects: [
        ...fillers,
        { id: FAR, name: 'Far', rootPath: 'Projects/beta', groupId: FOLDED, visibleAgents: ['*'], order: 0 },
        { id: fixture.projects.alpha, name: 'Alpha', rootPath: 'Projects/alpha', visibleAgents: ['*'], order: 0 }
      ]
    }
    await fs.writeFile(join(fixture.workspaceRoot, '.pomade/workspace.json'), JSON.stringify(config, null, 2))
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  async function foldFarGroup(): Promise<void> {
    await page.evaluate((g) => {
      const ui = window.__pomadeStores.useWorkspaceUiStore.getState()
      if (!ui.isCollapsed(g)) ui.toggleGroupCollapsed(g)
    }, FOLDED)
    await expect(page.getByTestId(`group-collapse-${FOLDED}`)).toHaveAttribute('aria-expanded', 'false')
  }

  async function showFromTop(): Promise<void> {
    await page.getByTestId('projects-panel-scroll').evaluate((el) => (el.scrollTop = 0))
  }

  async function clearToasts(): Promise<void> {
    const toast = page.getByTestId('project-switch-toast')
    while ((await toast.count()) > 0) await toast.first().getByRole('button').first().click()
  }

  test('a switch Pomade makes unfolds the group, scrolls the row into view, flashes it and says so', async () => {
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect.poll(() => activeProject(page)).toBe(fixture.projects.alpha)
    await foldFarGroup()
    await showFromTop()

    const seen = await flashesDuring(page, 'jump', FAR)
    expect(seen.flashed).toContain(FAR)
    await expect(page.getByTestId(`group-collapse-${FOLDED}`)).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId(`project-${FAR}`)).toBeInViewport({ ratio: 1 })
    const toast = page.getByTestId('project-switch-toast')
    await expect(toast).toHaveCount(1)
    await expect(toast).toContainText('Switched to Far')
    await expect(toast.getByTestId('project-switch-back')).toHaveText('Back to Alpha')
    await shotOf(page.getByTestId('projects-panel-scroll'), 'row-flash.png')
    await shotOf(toast, 'switch-toast.png')
    // The flash is a moment, not a state.
    await expect(page.getByTestId(`project-${FAR}`)).not.toHaveAttribute('data-reveal-flash', 'true')

    // Back returns as the user's own pick: no flash, no new toast.
    const back = await flashesDuring(page, 'back', fixture.projects.alpha)
    expect(back).toEqual({ flashed: [], toasts: [] })
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toBeInViewport({ ratio: 1 })
  })

  test('a click on a row switches without a flash or a toast', async () => {
    const seen = await flashesDuring(page, 'click', 'proj-fill-0')
    expect(seen).toEqual({ flashed: [], toasts: [] })
  })

  test('Settings has no switch for the toast and no Experimental section', async () => {
    await page.getByTestId('projects-panel-settings').click()
    await expect(page.getByTestId('settings-general')).toBeVisible()
    await expect(page.getByTestId('setting-project-switch-toast')).toHaveCount(0)
    await expect(page.getByTestId('settings-general').getByText('Experimental')).toHaveCount(0)
    await shotOf(page.getByTestId('settings-general'), 'settings-general.png')
    await page.keyboard.press('Escape')
  })

  test('the collapsed rail flashes the launcher', async () => {
    await clearToasts()
    await page.getByTestId('projects-panel-collapse').click()
    await expect(page.getByTestId('projects-panel-rail')).toBeVisible()
    try {
      const seen = await flashesDuring(page, 'jump', FAR)
      expect(seen.flashed).toContain(FAR)
      await shotOf(page.getByTestId('projects-panel-rail'), 'rail.png')
      await expect(page.getByTestId(`rail-project-${FAR}`)).toBeInViewport({ ratio: 1 })
    } finally {
      await page.getByTestId('projects-panel-expand').click()
    }
  })
})
