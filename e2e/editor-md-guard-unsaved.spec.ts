// modules: editor
// Pomade T-293 — the rendered-mode parse gate (E-023) checks the text the editor is about to
// render: the buffer, unsaved edits included — not the version on disk.
//
// The gate runs when a tab opens in Rendered — with a recovered unsaved draft (E-035) the buffer
// differs from the disk — and on an explicit Raw → Rendered click, where the text is whatever the
// Raw editor holds. Real markdown that Milkdown cannot parse does not exist (commonmark + gfm parse
// any UTF-8 text), so the spec makes one text unparseable: a page patch makes micromark's
// preprocessor — the first step of every markdown parse, the gate's and the live editor's alike —
// throw on a text holding the POISON marker.
//   - disk parses, the recovered draft does not → the pane stays Raw, showing the draft;
//   - disk does not parse, the recovered draft does → the pane opens Rendered;
//   - a Raw → Rendered click on unparseable text stays Raw with a note at the mode button; on
//     parseable text it switches at once.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp, firstAppWindow } from './fixtures/app'
import { expectQuiet } from './fixtures/timing'

const PID = 'proj-alpha'
const POISON = 'T293POISON'

const BREAK_DISK = '# Clean on disk\n\nA fine paragraph.\n'
const BREAK_DRAFT = `# Clean on disk\n\nA fine paragraph. ${POISON}\n`
const FIX_DISK = `# Broken on disk\n\nA paragraph. ${POISON}\n`
const FIX_DRAFT = '# Fixed in the buffer\n\nA paragraph, repaired.\n'
const CLICK_BAD = `# Broken note\n\nA paragraph. ${POISON}\n`
const CLICK_OK = '# Clean note\n\nA paragraph you can edit.\n'
const NOTE = "Can't show this file rendered"

let fixture: Fixture
let app: ElectronApplication
let page: Page

function docTab(id: string, name: string, mode: 'raw' | 'rendered' = 'rendered'): Record<string, unknown> {
  return {
    id,
    projectId: PID,
    kind: 'doc',
    title: name,
    path: `Projects/alpha/${name}`,
    mode,
    dirty: false,
    richView: 'rendered'
  }
}

const pane = (tabId: string): ReturnType<Page['locator']> =>
  page.locator(`[data-testid="pane-${tabId}"] [data-testid="editor-pane"]`)
const toggle = (tabId: string): ReturnType<Page['locator']> =>
  page.locator(`[data-testid="pane-${tabId}"] [data-testid="mode-toggle"]`)
const note = (): ReturnType<Page['locator']> => page.getByTestId('mode-render-refused')

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const root = fixture.workspaceRoot
  await fs.writeFile(join(root, 'Projects/alpha/break.md'), BREAK_DISK)
  await fs.writeFile(join(root, 'Projects/alpha/fix.md'), FIX_DISK)
  await fs.writeFile(join(root, 'Projects/alpha/click-bad.md'), CLICK_BAD)
  await fs.writeFile(join(root, 'Projects/alpha/click-ok.md'), CLICK_OK)
  await fs.mkdir(join(root, '.pomade/state'), { recursive: true })
  await fs.writeFile(
    join(root, '.pomade/state/proj-alpha.json'),
    JSON.stringify(
      {
        openTabs: [
          docTab('doc-break', 'break.md'),
          docTab('doc-fix', 'fix.md'),
          docTab('doc-click-bad', 'click-bad.md', 'raw'),
          docTab('doc-click-ok', 'click-ok.md', 'raw')
        ],
        activeTabId: 'doc-break'
      },
      null,
      2
    )
  )

  app = await launchApp({ workspaceRoot: root, userDataDir: fixture.userDataDir })
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()

  // The unsaved drafts a crash would have left (E-035), stored through the app itself…
  await page.evaluate(
    async ({ drafts, ws }) => {
      for (const d of drafts) {
        await window.pomade.recovery.put({
          path: d.path,
          tabId: d.tabId,
          title: d.title,
          content: d.content,
          savedAt: Date.now(),
          base: null,
          stretchId: `stretch-${d.tabId}`
        })
      }
      return ws
    },
    {
      ws: root,
      drafts: [
        { path: 'Projects/alpha/break.md', tabId: 'doc-break', title: 'break.md', content: BREAK_DRAFT },
        { path: 'Projects/alpha/fix.md', tabId: 'doc-fix', title: 'fix.md', content: FIX_DRAFT }
      ]
    }
  )
  // …and a markdown parser that fails on a text holding the marker, in force from the first
  // paint of the reloaded window, so every pane mounts under it and finds its draft.
  await app.context().addInitScript((marker) => {
    const exec = RegExp.prototype.exec
    RegExp.prototype.exec = function (this: RegExp, s: string): RegExpExecArray | null {
      if (this.global && this.source.includes('\\0') && typeof s === 'string' && s.includes(marker)) {
        throw new Error('T-293 unparseable text')
      }
      return exec.call(this, s)
    }
  }, POISON)
  await page.reload()
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${PID}`).click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('T-293: a recovered draft that breaks parsing keeps the pane Raw although the disk parses', async () => {
  await page.getByTestId('tab-doc-break').click()
  await expect(page.locator('[data-testid="pane-doc-break"] [data-testid="editor-recovered"]')).toBeVisible()
  // The gate verdict lands asynchronously: hold Raw for the window a Rendered entry would need.
  await expectQuiet(async () => {
    await expect(pane('doc-break')).toHaveAttribute('data-mode', 'raw')
  }, 800)
  await expect(page.locator('[data-testid="pane-doc-break"] [data-testid="rendered-editor"]')).toHaveCount(0)
  await expect(page.locator('[data-testid="pane-doc-break"] [data-testid="raw-editor"]')).toContainText(POISON)
})

test('T-293: a recovered draft that parses opens Rendered although the disk does not', async () => {
  await page.getByTestId('tab-doc-fix').click()
  await expect(page.locator('[data-testid="pane-doc-fix"] [data-testid="editor-recovered"]')).toBeVisible()
  await expect(pane('doc-fix')).toHaveAttribute('data-mode', 'rendered')
  await expect(page.locator('[data-testid="pane-doc-fix"] [data-testid="rendered-editor"]')).toContainText(
    'Fixed in the buffer'
  )
})

test('T-293: a Raw → Rendered click on unparseable text stays Raw and says so at the mode button', async () => {
  await page.getByTestId('tab-doc-click-bad').click()
  await expect(pane('doc-click-bad')).toHaveAttribute('data-mode', 'raw')
  await toggle('doc-click-bad').click()
  await expect(note()).toHaveText(NOTE)
  // The note sits at the mode button: just under it, overlapping it horizontally.
  const btn = await toggle('doc-click-bad').boundingBox()
  const tip = await note().boundingBox()
  expect(btn && tip).toBeTruthy()
  expect(tip!.y).toBeGreaterThanOrEqual(btn!.y + btn!.height - 1)
  expect(tip!.y).toBeLessThan(btn!.y + btn!.height + 24)
  expect(tip!.x).toBeLessThan(btn!.x + btn!.width)
  expect(tip!.x + tip!.width).toBeGreaterThan(btn!.x)
  // The click does not bounce through Rendered: Raw holds for the window an entry would need.
  await expectQuiet(async () => {
    await expect(pane('doc-click-bad')).toHaveAttribute('data-mode', 'raw')
  }, 500)
  await expect(page.locator('[data-testid="pane-doc-click-bad"] [data-testid="rendered-editor"]')).toHaveCount(0)
  await expect(toggle('doc-click-bad')).toHaveText('Raw')
  // The next click anywhere takes the note away.
  await page.locator('[data-testid="pane-doc-click-bad"] [data-testid="raw-editor"] .cm-content').click()
  await expect(note()).toHaveCount(0)
})

test('T-293: a Raw → Rendered click checks the unsaved text and switches at once when it parses', async () => {
  const id = 'doc-click-ok'
  await page.getByTestId(`tab-${id}`).click()
  await expect(pane(id)).toHaveAttribute('data-mode', 'raw')
  await toggle(id).click()
  await expect(pane(id)).toHaveAttribute('data-mode', 'rendered')
  await expect(page.locator(`[data-testid="pane-${id}"] [data-testid="rendered-editor"]`)).toContainText('Clean note')
  await expect(note()).toHaveCount(0)

  // Back to Raw, break the text without saving: the next click judges the buffer, not the disk.
  await toggle(id).click()
  await expect(pane(id)).toHaveAttribute('data-mode', 'raw')
  await page.locator(`[data-testid="pane-${id}"] [data-testid="raw-editor"] .cm-content`).click()
  await page.keyboard.press('End')
  await page.keyboard.type(` ${POISON}`)
  await expect(page.locator(`[data-testid="pane-${id}"] [data-testid="editor-dirty"]`)).toBeVisible()
  await toggle(id).click()
  await expect(note()).toHaveText(NOTE)
  await expectQuiet(async () => {
    await expect(pane(id)).toHaveAttribute('data-mode', 'raw')
  }, 500)
})
