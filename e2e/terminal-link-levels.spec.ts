// modules: terminal, projects
// T-400 e2e — Cmd+click in a terminal on a file name found in several places lists them nearest first:
// the active project, its group (the top-level group with its sub-groups), then the workspace. alpha is
// in Tools, beta in Tools › Sub, quiz in Apps; `plan.md` sits in each and loose in Notes/. The name
// misses every probe base (cwd, project root, workspace root), so it reaches the name index and the
// picker. The Host API and Editor sides are name-search-levels.spec.ts.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, writeWhenReady } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const QUIZ = 'proj-quiz'
const PLAN_ALPHA = 'Projects/alpha/docs/plan.md'
const PLAN_BETA = 'Projects/beta/notes/plan.md'
const PLAN_LOOSE = 'Notes/plan.md'
const PLAN_QUIZ = 'Projects/quiz/docs/plan.md'

async function write(ws: string, rel: string, content = `# ${rel}\n`): Promise<void> {
  await fs.mkdir(join(ws, rel, '..'), { recursive: true })
  await fs.writeFile(join(ws, rel), content, 'utf8')
}

test.describe('T-400 terminal link picker, nearest first', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  /** A terminal in `projectId`, its shell ready. */
  const terminalIn = async (projectId: string): Promise<string> => {
    await page.getByTestId(`project-${projectId}`).click()
    await page.getByTestId('tab-add').click()
    await page.getByTestId('tab-add-terminal').click()
    const el = page.locator('[data-term-id]:visible').first()
    await expect(el).toBeVisible()
    const id = (await el.getAttribute('data-term-id')) ?? ''
    await writeWhenReady(page, id, "printf 'LEVELS_READY\\n'\r")
    await expect.poll(() => readBuffer(page, id), { timeout: 10_000 }).toContain('LEVELS_READY')
    return id
  }
  const pickerPaths = (): Promise<string[]> =>
    page
      .getByTestId('terminal-link-picker')
      .locator('[data-testid^="terminal-link-candidate-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-path') ?? ''))
  const activate = (termId: string, token: string): Promise<void> =>
    page.evaluate(({ tid, tk }) => window.__pomadeTermLinks[tid](tk), { tid: termId, tk: token })

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    const ws = fixture.workspaceRoot
    for (const rel of [PLAN_ALPHA, PLAN_BETA, PLAN_LOOSE, PLAN_QUIZ]) await write(ws, rel)
    const { alpha, beta } = fixture.projects
    await write(
      ws,
      '.pomade/workspace.json',
      JSON.stringify({
        groups: [
          { id: 'g-tools', name: 'Tools', order: 0 },
          { id: 'g-sub', name: 'Sub', parentId: 'g-tools', order: 0 },
          { id: 'g-apps', name: 'Apps', order: 1 }
        ],
        projects: [
          { id: alpha, name: 'Alpha', rootPath: 'Projects/alpha', groupId: 'g-tools', visibleAgents: ['*'], order: 0 },
          { id: beta, name: 'Beta', rootPath: 'Projects/beta', groupId: 'g-sub', visibleAgents: ['*'], order: 0 },
          { id: QUIZ, name: 'Quiz', rootPath: 'Projects/quiz', groupId: 'g-apps', visibleAgents: ['*'], order: 0 }
        ]
      })
    )
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('from alpha: alpha, then beta (its group), then the workspace', async () => {
    const term = await terminalIn(fixture.projects.alpha)
    await activate(term, 'plan.md')
    await expect(page.getByTestId('terminal-link-picker')).toBeVisible({ timeout: 10_000 })
    await expect.poll(pickerPaths).toEqual([PLAN_ALPHA, PLAN_BETA, PLAN_LOOSE, PLAN_QUIZ])
    await saveShot(SHOTS, page, '01-terminal-picker-from-alpha')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('terminal-link-picker')).toHaveCount(0)
  })

  test('from beta, in a sub-group: beta, then alpha, then the workspace', async () => {
    const term = await terminalIn(fixture.projects.beta)
    await activate(term, 'plan.md')
    await expect(page.getByTestId('terminal-link-picker')).toBeVisible({ timeout: 10_000 })
    await expect.poll(pickerPaths).toEqual([PLAN_BETA, PLAN_ALPHA, PLAN_LOOSE, PLAN_QUIZ])
    await page.keyboard.press('Escape')
  })

  test('from quiz, in another group: quiz, then the workspace in walk order', async () => {
    const term = await terminalIn(QUIZ)
    await activate(term, 'plan.md')
    await expect(page.getByTestId('terminal-link-picker')).toBeVisible({ timeout: 10_000 })
    await expect.poll(async () => (await pickerPaths())[0]).toBe(PLAN_QUIZ)
    await page.keyboard.press('Escape')
  })
})
