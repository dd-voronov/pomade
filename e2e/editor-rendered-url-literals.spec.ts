// modules: editor
// Pomade T-336 — plain URLs survive a Rendered save. A document full of GFM autolink literals
// (bare `https://…`, `www.…`, e-mail addresses — in prose, a list and a table) opens in Rendered,
// shows each literal as a link, and an edit on one other line saves back with ONLY that line
// changed: no literal becomes `<https://…>` or `[www.…](http://www.…)`.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchAppPage } from './fixtures/app'
import { docTab, waitCaretRegistered } from './fixtures/stores'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

const LINES = [
  '# Links',
  '',
  'Home is https://example.com and docs live at www.example.com/docs?page=2#intro.',
  '',
  'Write to user@example.com, or see (https://example.org/a_b).',
  '',
  '- https://example.com/one',
  '- www.example.net',
  '',
  '| site                | mail             |',
  '| ------------------- | ---------------- |',
  '| https://example.com | user@example.com |',
  '',
  'Edit here',
  ''
]
const SOURCE = LINES.join('\n')
const EXPECTED = SOURCE.replace('Edit here\n', 'Edit here, done\n')

let fixture: Fixture
let app: ElectronApplication
let page: Page

const vis = (sel: string): ReturnType<Page['locator']> => page.locator(`${sel}:visible`)

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const root = fixture.workspaceRoot
  await fs.writeFile(join(root, 'Projects/alpha/links.md'), SOURCE)
  await fs.mkdir(join(root, '.pomade/state'), { recursive: true })
  await fs.writeFile(
    join(root, '.pomade/state/proj-alpha.json'),
    JSON.stringify({ openTabs: [docTab('doc-links', 'links.md')], activeTabId: 'doc-links' }, null, 2)
  )
  ;({ app, page } = await launchAppPage({ workspaceRoot: root, userDataDir: fixture.userDataDir }))
  await page.getByTestId('project-proj-alpha').click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('plain URLs render as links and a save elsewhere leaves them byte-for-byte', async () => {
  await page.getByTestId('tab-doc-links').click()
  await expect(vis('[data-testid="editor-pane"]')).toHaveAttribute('data-mode', 'rendered')
  const prose = vis('[data-testid="rendered-editor"] .ProseMirror')

  // Each literal is a real link in Rendered.
  await expect(prose.locator('a[href="https://example.com"]')).toHaveCount(2)
  await expect(prose.locator('a[href="http://www.example.com/docs?page=2#intro"]')).toHaveText(
    'www.example.com/docs?page=2#intro'
  )
  await expect(prose.locator('a[href="mailto:user@example.com"]')).toHaveCount(2)
  await expect(prose.locator('a[href="http://www.example.net"]')).toHaveText('www.example.net')

  await prose.getByText('Edit here', { exact: true }).click()
  await waitCaretRegistered(page)
  await page.keyboard.press('End')
  await page.keyboard.type(', done')
  await expect(vis('[data-testid="editor-dirty"]')).toBeVisible()
  await page.keyboard.press(`${MOD}+s`)

  const target = join(fixture.workspaceRoot, 'Projects/alpha/links.md')
  await expect.poll(async () => fs.readFile(target, 'utf8')).toBe(EXPECTED)
})
