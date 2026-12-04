// modules: filetree, tabs, projects
// Pomade T-360 e2e — go-to-path reads a RELATIVE path against the active project's root first, then
// the workspace root; a `..` path resolves from the project root; the box clears on a project
// switch. Absolute / `~` paths and the out-of-scope routing are covered by goto-out-of-scope.spec.ts.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { expectQuiet } from './fixtures/timing'

let fixture: Fixture
let app: ElectronApplication
let page: Page

async function write(path: string, content: string): Promise<void> {
  await fs.mkdir(join(path, '..'), { recursive: true })
  await fs.writeFile(path, content, 'utf8')
}

function switchTo(projectId: string): Promise<void> {
  return page.evaluate(
    (p) => window.__pomadeStores.useWorkspaceStore.getState().setActiveProject(p),
    projectId
  )
}

function docPaths(projectId: string): Promise<string[]> {
  return page.evaluate((pid) => {
    const tabs = window.__pomadeStores.useTabsStore.getState().tabsByProject[pid] ?? []
    return tabs.filter((t) => t.kind === 'doc').map((t) => t.path ?? '')
  }, projectId)
}

async function submitGoto(pathText: string): Promise<void> {
  const input = page.getByTestId('tree-goto')
  await expect(input).toBeVisible()
  await input.fill(pathText)
  await input.press('Enter')
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  await write(join(fixture.workspaceRoot, 'Projects/alpha/sub/folder/inner.md'), '# Inner\n')
  await write(join(fixture.workspaceRoot, 'Projects/alpha/sub/deep.md'), '# Deep\n')
  // Only the workspace-relative reading finds this one.
  await write(join(fixture.workspaceRoot, 'shared/only-at-root.md'), '# At root\n')
  app = await launchApp(fixture)
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await switchTo(fixture.projects.alpha)
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test.describe('T-360 — go-to-path: project-relative paths, reset on a project switch', () => {
  test('a project-relative folder reveals in the tree', async () => {
    await submitGoto('sub/folder')
    await expect(page.getByTestId('tree-node-Projects/alpha/sub/folder')).toHaveAttribute(
      'data-selected',
      'true'
    )
    await expect(page.getByTestId('tree-goto')).toHaveValue('')
    await expect(page.getByTestId('tree-goto-error')).toHaveCount(0)
  })

  test('the workspace-relative form of the same folder reveals it too', async () => {
    await submitGoto('Projects/alpha/sub/folder/inner.md')
    await expect(page.getByTestId('tree-node-Projects/alpha/sub/folder/inner.md')).toHaveAttribute(
      'data-selected',
      'true'
    )
    await expect(page.locator('[data-doc-path="Projects/alpha/sub/folder/inner.md"]:visible')).toBeVisible()
  })

  test('a project-relative file opens as a tab keyed on its workspace-relative path', async () => {
    await submitGoto('sub/deep.md')
    await expect(page.getByTestId('tree-node-Projects/alpha/sub/deep.md')).toHaveAttribute(
      'data-selected',
      'true'
    )
    await expect(page.locator('[data-doc-path="Projects/alpha/sub/deep.md"]:visible')).toBeVisible()
    expect(await docPaths(fixture.projects.alpha)).toContain('Projects/alpha/sub/deep.md')
  })

  test('a relative path found only under the workspace root still opens', async () => {
    await submitGoto('shared/only-at-root.md')
    await expect(page.locator('[data-doc-path="shared/only-at-root.md"]:visible')).toBeVisible()
    await expect(page.getByTestId('tree-goto-error')).toHaveCount(0)
  })

  test('a `..` path resolves from the project root first', async () => {
    // `../beta/README.md` from Projects/alpha is Projects/beta/README.md; from the workspace root
    // it would leave the workspace.
    await submitGoto('../beta/README.md')
    await expect(page.locator('[data-doc-path="Projects/beta/README.md"]:visible')).toBeVisible()
    await expect(page.getByTestId('tree-goto')).toHaveValue('')
  })

  test('a relative path that exists in neither place shows Not found', async () => {
    const tabsBefore = (await docPaths(fixture.projects.alpha)).length
    await submitGoto('sub/nope.md')
    await expect(page.getByTestId('tree-goto-error')).toHaveText('Not found')
    await expect(page.getByTestId('tree-goto-hint')).toHaveCount(0)
    await expectQuiet(async () => {
      expect(await docPaths(fixture.projects.alpha)).toHaveLength(tabsBefore)
    }, 200)
  })

  test('switching the active project clears the box text and the error', async () => {
    // The previous test left `sub/nope.md` + `Not found` in Alpha's box.
    await expect(page.getByTestId('tree-goto')).toHaveValue('sub/nope.md')
    await expect(page.getByTestId('tree-goto-error')).toBeVisible()

    await switchTo(fixture.projects.beta)

    await expect(page.getByTestId('tree-goto')).toHaveValue('')
    await expect(page.getByTestId('tree-goto-error')).toHaveCount(0)
  })
})
