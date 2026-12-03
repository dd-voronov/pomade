// modules: filetree
// Pomade T-304 (E-026) e2e — the symlink popover for a link under an OUTSIDE mount: its absolute
// path resolves through the outside door (fs.linkTargetOutside), so the popover shows the target
// — under the mount (opened and revealed like a workspace file), outside every mount, inside the
// workspace, or broken — and a failed resolve shows an error line instead of a stuck "Resolving…".
//
// Runs against the FIXTURE workspace (Workspace project) with one mounted outside folder and one
// unmounted one, both made beside the workspace in the OS temp dir and seeded before launch. Specs chain state
// within this file — append, never insert mid-file.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { tempDir } from './fixtures/temp'

let fixture: Fixture
let app: ElectronApplication
let page: Page
let root: string
let outsideDir: string
/** An outside folder that is never mounted. */
let elsewhereDir: string

const popover = () => page.getByTestId('symlink-popover')

/** Click the link indicator of the outside node `name` and wait for the popover. */
async function openPopover(name: string): Promise<void> {
  await page.getByTestId(`tree-symlink-${join(outsideDir, name)}`).click()
  await expect(popover()).toBeVisible()
}

async function closePopover(): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(popover()).toHaveCount(0)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  root = fixture.workspaceRoot
  await fs.writeFile(join(root, 'inside-target.md'), '# Inside\n')

  // Canonical (realpath) form: the popover shows the realpath of the target, and macOS aliases
  // the OS temp dir (/var → /private/var).
  outsideDir = await fs.realpath(await tempDir('pomade-t304-'))
  await fs.writeFile(join(outsideDir, 'real.md'), '# Real\n')
  await fs.symlink('real.md', join(outsideDir, 'alias.md'))
  await fs.symlink(join(await fs.realpath(root), 'inside-target.md'), join(outsideDir, 'to-inside.md'))
  await fs.symlink('gone.md', join(outsideDir, 'broken.md'))
  elsewhereDir = await fs.realpath(await tempDir('pomade-t304-elsewhere-'))
  await fs.writeFile(join(elsewhereDir, 'far.md'), '# Far\n')
  await fs.symlink(join(elsewhereDir, 'far.md'), join(outsideDir, 'to-far.md'))

  app = await launchApp({ workspaceRoot: root, userDataDir: fixture.userDataDir })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('filetree-root')).toBeVisible()

  await page.getByTestId('tree-section-kebab').click()
  await page.getByTestId('menu-mount-folder').click()
  await page.getByTestId('tree-mount-input').fill(outsideDir)
  await page.getByTestId('tree-mount-submit').click()
  await expect(page.getByTestId(`tree-node-${join(outsideDir, 'alias.md')}`)).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
  if (outsideDir) await fs.rm(outsideDir, { recursive: true, force: true })
  if (elsewhereDir) await fs.rm(elsewhereDir, { recursive: true, force: true })
})

test('a link to a target under the same mount offers Open target and Reveal in tree, no warning', async () => {
  const real = join(outsideDir, 'real.md')
  await openPopover('alias.md')
  await expect(page.getByTestId('symlink-path')).toHaveText(real)
  await expect(page.getByTestId('symlink-note')).toHaveCount(0)
  await expect(page.getByTestId('symlink-copy-full-path')).toBeVisible()

  await page.getByTestId('symlink-reveal-tree').click()
  await expect(popover()).toHaveCount(0)
  await expect(page.getByTestId(`tree-node-${real}`)).toHaveAttribute('data-selected', 'true')

  await openPopover('alias.md')
  await page.getByTestId('symlink-open-target').click()
  await expect(popover()).toHaveCount(0)
  await expect(page.locator(`[data-doc-path="${real}"]:visible`)).toBeVisible()
})

test('a link to a target outside the workspace and every mount keeps the outside note', async () => {
  await openPopover('to-far.md')
  await expect(page.getByTestId('symlink-path')).toHaveText(join(elsewhereDir, 'far.md'))
  await expect(page.getByTestId('symlink-note')).toContainText('Target is outside the workspace')
  await expect(page.getByTestId('symlink-copy-full-path')).toBeVisible()
  await expect(page.getByTestId('symlink-reveal-finder')).toBeVisible()
  await expect(page.getByTestId('symlink-open-target')).toHaveCount(0)
  await closePopover()
})

test('a link under an outside mount to a workspace file shows the workspace-relative target', async () => {
  await openPopover('to-inside.md')
  await expect(page.getByTestId('symlink-path')).toHaveText('inside-target.md')
  await expect(page.getByTestId('symlink-open-target')).toBeVisible()
  await closePopover()
})

test('a broken link under an outside mount shows the broken-link note', async () => {
  await openPopover('broken.md')
  await expect(page.getByTestId('symlink-note')).toHaveAttribute('data-broken', 'true')
  await expect(page.getByTestId('symlink-path')).toHaveText(join(outsideDir, 'gone.md'))
  await closePopover()
})

test('a failed resolve shows an error line, not a stuck "Resolving…"', async () => {
  // Fail the outside door in the main process: the renderer sees the rejected IPC call.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('fs.linkTargetOutside')
    ipcMain.handle('fs.linkTargetOutside', () => {
      throw new Error('Permission denied')
    })
  })
  await openPopover('alias.md')
  await expect(page.getByTestId('symlink-error')).toHaveText('Couldn’t resolve the link: Permission denied')
  await expect(popover()).not.toContainText('Resolving…')
  await closePopover()
})
