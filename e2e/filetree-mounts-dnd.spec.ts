// modules: filetree
// Pomade e2e — drag-and-drop with outside-workspace mounts. A drop inside an outside mount onto an
// existing name opens the collision dialog (as it does in the workspace); a drop between two outside
// mounts moves the file; a drag across the workspace boundary is refused as Paste refuses it — the
// folder never lights up as a drop target and nothing moves.
//
// Runs against the fixture workspace with the alpha project active and two outside folders (under
// HOME, so they sit outside the OS-temp workspace) mounted below it. Specs chain state within this
// file — append, never insert mid-file.

import { test, expect, type ElectronApplication, type Page, type Locator } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { tempDir } from './fixtures/temp'

let fixture: Fixture
let app: ElectronApplication
let page: Page
let root: string
let outA: string
let outB: string

const node = (path: string): Locator => page.getByTestId(`tree-node-${path}`)
const rootHeader = (path: string): Locator => page.locator(`[data-root-path="${path}"]`)
const exists = (abs: string): Promise<boolean> =>
  fs
    .access(abs)
    .then(() => true)
    .catch(() => false)

async function mount(path: string): Promise<void> {
  await page.getByTestId('tree-section-kebab').click()
  await page.getByTestId('menu-mount-folder').click()
  await page.getByTestId('tree-mount-input').fill(path)
  await page.getByTestId('tree-mount-submit').click()
  await expect(rootHeader(path)).toBeVisible()
}

/** Starts dragging `source` and hovers it over `target`. Returns whether the target accepted the
 *  drag (its dragover handler called preventDefault — the browser's "drop allowed"). One
 *  DataTransfer rides the whole gesture; Playwright mouse gestures don't raise native HTML5 DnD. */
async function dragOver(source: Locator, target: Locator): Promise<{ accepted: boolean; drop: () => Promise<void> }> {
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await source.dispatchEvent('dragstart', { dataTransfer: dt })
  const accepted = await target.evaluate((el, data) => {
    const ev = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })
    el.dispatchEvent(ev)
    return ev.defaultPrevented
  }, dt)
  return {
    accepted,
    drop: async () => {
      await target.dispatchEvent('drop', { dataTransfer: dt })
      // A refused drop never reaches the row's handler, so the drag ends on the source, as a
      // browser ends it; an accepted one already cleared the drag state in onDrop.
      if (!accepted) await source.dispatchEvent('dragend', { dataTransfer: dt })
    }
  }
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  root = fixture.workspaceRoot

  outA = await tempDir('pomade-t303-a-', homedir())
  await fs.mkdir(join(outA, 'a'), { recursive: true })
  await fs.mkdir(join(outA, 'b'), { recursive: true })
  await fs.writeFile(join(outA, 'a', 'x.md'), 'SRC\n')
  await fs.writeFile(join(outA, 'b', 'x.md'), 'DEST\n')
  await fs.writeFile(join(outA, 'a', 'y.md'), 'Y\n')
  outB = await tempDir('pomade-t303-b-', homedir())
  await fs.mkdir(join(outB, 'c'), { recursive: true })

  await fs.writeFile(join(root, 'Projects/alpha/inside.md'), 'IN\n')
  await fs.mkdir(join(root, 'Projects/alpha/in-dir'), { recursive: true })

  app = await launchApp({ workspaceRoot: root, userDataDir: fixture.userDataDir })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('filetree-root')).toBeVisible()
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  await expect(node('Projects/alpha/inside.md')).toBeVisible()
  await mount(outA)
  await mount(outB)
  await node(`${outA}/a`).click()
  await node(`${outA}/b`).click()
  await node(`${outB}/c`).click()
  await expect(node(`${outA}/a/x.md`)).toBeVisible()
  await expect(node(`${outA}/b/x.md`)).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
  if (outA) await fs.rm(outA, { recursive: true, force: true })
  if (outB) await fs.rm(outB, { recursive: true, force: true })
})

test('a drop onto an existing name inside an outside mount opens the collision dialog', async () => {
  const drag = await dragOver(node(`${outA}/a/x.md`), node(`${outA}/b`))
  expect(drag.accepted).toBe(true)
  await drag.drop()
  await expect(page.getByTestId('tree-collision')).toBeVisible()
  await expect(page.getByTestId('collision-overwrite')).toBeVisible()

  await page.getByTestId('collision-rename').click()
  await expect(page.getByTestId('tree-collision')).toHaveCount(0)
  await expect(node(`${outA}/b/x copy.md`)).toBeVisible({ timeout: 15_000 })
  expect(await fs.readFile(join(outA, 'b', 'x copy.md'), 'utf8')).toBe('SRC\n')
  expect(await fs.readFile(join(outA, 'b', 'x.md'), 'utf8')).toBe('DEST\n')
  expect(await exists(join(outA, 'a', 'x.md'))).toBe(false)
})

test('a drop from one outside mount into another moves the file', async () => {
  const drag = await dragOver(node(`${outA}/a/y.md`), node(`${outB}/c`))
  expect(drag.accepted).toBe(true)
  await drag.drop()
  await expect(node(`${outB}/c/y.md`)).toBeVisible({ timeout: 15_000 })
  expect(await fs.readFile(join(outB, 'c', 'y.md'), 'utf8')).toBe('Y\n')
  expect(await exists(join(outA, 'a', 'y.md'))).toBe(false)
})

test('a workspace file dragged over an outside folder or root is refused and stays put', async () => {
  for (const target of [node(`${outA}/b`), rootHeader(outA)]) {
    const drag = await dragOver(node('Projects/alpha/inside.md'), target)
    expect(drag.accepted).toBe(false)
    await expect(target).not.toHaveClass(/rowDrop/)
    await drag.drop()
  }
  expect(await exists(join(root, 'Projects/alpha/inside.md'))).toBe(true)
  expect(await exists(join(outA, 'b', 'inside.md'))).toBe(false)
  expect(await exists(join(outA, 'inside.md'))).toBe(false)
  await expect(page.getByTestId('toast')).toHaveCount(0)
})

test('an outside file dragged over a workspace folder or the project root is refused and stays put', async () => {
  for (const target of [node('Projects/alpha/in-dir'), page.getByTestId('filetree-root')]) {
    const drag = await dragOver(node(`${outA}/b/x.md`), target)
    expect(drag.accepted).toBe(false)
    await expect(target).not.toHaveClass(/rowDrop/)
    await drag.drop()
  }
  expect(await exists(join(outA, 'b', 'x.md'))).toBe(true)
  expect(await exists(join(root, 'Projects/alpha/in-dir/x.md'))).toBe(false)
  expect(await exists(join(root, 'Projects/alpha/x.md'))).toBe(false)
  await expect(page.getByTestId('toast')).toHaveCount(0)
})
