// modules: core, tabs, editor
// T-358 e2e — an editor tab an app opens with `tabs.openFile` takes the keyboard focus
// (docs/HOST-API.md §4 `tabs.open`): a fresh tab with its caret at the start of the document's first
// line — past a frontmatter block — in the raw, live and rendered views alike; an open tab keeps its
// caret. When the call comes from an overlay, the overlay keeps the keyboard while it is open, and its
// close hands the focus to that tab instead of returning it where it was — whether the editor loaded
// before the close or after it. Driven through the raw-protocol conformance fixture
// (e2e/fixtures/apps/hello, copied with `tabs.open`). Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { activeProjectOf, afterFiveFrames, callIn, connectedFrame, HELLO_DIR, openHelloFromMenu, tabsOf } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

declare global {
  interface Window {
    /** Set by the app-tab test: let `selectionchange` through again. */
    __releaseSelectionChange?: () => void
  }
}

const SHOTS = shotsDir(__filename)
const APP = 'hello-focus'
const NOTE = '---\ntitle: Nora\ntags: [plan]\n---\nFirst line.\n\nSecond line.\n'
const TYPED = 'First line.'

test.describe('T-358 a file an app opens takes the keyboard focus', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let dir: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    for (const name of ['note-raw', 'note-live', 'note-rendered']) {
      await fs.writeFile(join(fixture.workspaceRoot, `Projects/alpha/${name}.md`), NOTE, 'utf8')
    }
    dir = await tempDir(`pomade-${APP}-`)
    await fs.cp(HELLO_DIR, dir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: APP, name: APP, capabilities: ['project.read', 'files.read', 'tabs.open'] })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: dir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect.poll(() => activeProjectOf(page)).toBe(fixture.projects.alpha)
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  const onDisk = (rel: string): Promise<string> => fs.readFile(join(fixture.workspaceRoot, rel), 'utf8')

  /** Set how a fresh markdown tab opens: raw, live (Keep formatting) or rendered (Adjust). */
  async function openMarkdownAs(mode: 'raw' | 'live' | 'rendered'): Promise<void> {
    await page.evaluate(async (m) => {
      const s = window.__pomadeStores.useAppSettingsStore.getState()
      await s.setMarkdownDefaultMode(m === 'raw' ? 'raw' : 'rendered')
      await s.setMarkdownFormatting(m === 'rendered' ? 'adjust' : 'keep')
    }, mode)
  }

  /** The overlay frame calls `tabs.openFile`, then `overlay.close` — at once (`settle: false`: the
   *  editor loads after the close), or once the opened editor has loaded under the overlay, which
   *  keeps the keyboard meanwhile. The frame goes away with the close: nothing waits on its answer. */
  async function openFromOverlayAndClose(overlay: Frame, path: string, settle: boolean): Promise<void> {
    await overlay.evaluate(async (p) => {
      const opened = await window.__hello.call('tabs.openFile', { path: p })
      if (!opened.ok) throw new Error(JSON.stringify(opened))
    }, path)
    if (settle) {
      await expect(page.locator('.cm-content:visible, .ProseMirror:visible')).toHaveCount(1)
      await afterFiveFrames(page)
      // The overlay's frame is still the focused element (not `document.hasFocus()`: a test window
      // in the background has no window focus).
      expect(await page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, `overlay-frame-${APP}`)).toBe(true)
    }
    await overlay.evaluate(() => void window.__hello.call('overlay.close'))
    await expect(page.getByTestId('app-overlay')).toHaveCount(0)
  }

  /** Whether the keyboard focus is in an editor (CodeMirror's or ProseMirror's editable). */
  const inEditor = (): Promise<boolean> =>
    page.evaluate(() => !!document.activeElement?.closest('.cm-content, .ProseMirror'))

  /** Type into the focused editor and save. A save truncates the file before it writes it, so a
   *  read can see it empty for a moment: callers poll the file for what they expect. */
  async function typeAndSave(keys: string): Promise<void> {
    await expect.poll(inEditor).toBe(true)
    await page.keyboard.type(keys)
    await page.keyboard.press('Meta+s')
  }

  test('raw view: the overlay opened by its shortcut from an editor closes; typing goes into the opened note, first body line', async () => {
    await openMarkdownAs('raw')
    // Focus sits in README's editor when the shortcut opens the overlay — where the close would return it.
    await page.getByTestId('tree-node-Projects/alpha/README.md').dblclick()
    await page.locator('[data-testid="raw-editor"]:visible .cm-content').click()
    await page.keyboard.press('Meta+Shift+J')
    const overlay = await connectedFrame(page.getByTestId(`overlay-frame-${APP}`))
    await openFromOverlayAndClose(overlay, 'Projects/alpha/note-raw.md', false)
    await saveShot(SHOTS, page, 'raw-opened-from-overlay.png')
    await typeAndSave('Go ')
    await expect.poll(() => onDisk('Projects/alpha/note-raw.md')).toBe(NOTE.replace(TYPED, `Go ${TYPED}`))
    expect(await onDisk('Projects/alpha/README.md')).toBe('# Alpha\n\nAlpha project.\n')
  })

  test('live view: the overlay opened from the side panel keeps the keyboard until it closes, then the opened note takes it — not the panel', async () => {
    await openMarkdownAs('live')
    await page.getByTestId(`strip-app-${APP}-panel`).click()
    const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${APP}-panel`))
    expect(await callIn(panel, 'overlay.open', { route: 'quick-add' })).toMatchObject({ ok: true })
    const overlay = await connectedFrame(page.getByTestId(`overlay-frame-${APP}`))
    await openFromOverlayAndClose(overlay, 'Projects/alpha/note-live.md', true)
    await saveShot(SHOTS, page, 'live-opened-from-overlay.png')
    await typeAndSave('Go ')
    await expect.poll(() => onDisk('Projects/alpha/note-live.md')).toBe(NOTE.replace(TYPED, `Go ${TYPED}`))
  })

  test('rendered view: the same', async () => {
    await openMarkdownAs('rendered')
    const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${APP}-panel`))
    expect(await callIn(panel, 'overlay.open', { route: 'quick-add' })).toMatchObject({ ok: true })
    const overlay = await connectedFrame(page.getByTestId(`overlay-frame-${APP}`))
    await openFromOverlayAndClose(overlay, 'Projects/alpha/note-rendered.md', true)
    await saveShot(SHOTS, page, 'rendered-opened-from-overlay.png')
    await typeAndSave('Go ')
    await expect.poll(() => onDisk('Projects/alpha/note-rendered.md')).toContain(`---\nGo ${TYPED}`)
  })

  test('from an app tab: the opened file takes the focus; brought forward again, it keeps its caret', async () => {
    await openHelloFromMenu(page, APP)
    const tab = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.kind === 'app' && t.appId === APP)
    expect(tab, 'an app tab in alpha').toBeDefined()
    const frame = await connectedFrame(page.getByTestId(`app-pane-${tab!.id}`).locator('iframe'))
    await frame.locator('body').click()
    expect(await callIn(frame, 'tabs.openFile', { path: 'Projects/alpha/notes.txt' })).toEqual({ ok: true, value: {} })
    await expect.poll(inEditor).toBe(true)
    await page.keyboard.type('Z')
    await page.keyboard.press('Meta+s')
    await expect.poll(() => onDisk('Projects/alpha/notes.txt')).toBe('Zalpha notes\n')

    // Back in the app tab, the same call focuses the open tab with its caret where it was.
    await page.getByTestId(`tab-${tab!.id}`).click()
    await frame.locator('body').click()
    // The page's selection has moved out of the editor (onto the tab's title) and the editor has not
    // seen the move yet — a busy renderer delivers `selectionchange` late. Held back until the typing
    // is done, so the focus cannot lean on the editor's own late repair.
    await page.evaluate(() => {
      const hold = (e: Event): void => e.stopImmediatePropagation()
      window.addEventListener('selectionchange', hold, true)
      window.__releaseSelectionChange = () => window.removeEventListener('selectionchange', hold, true)
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.textContent === 'notes.txt' && !n.parentElement?.closest('.cm-editor')) {
          document.getSelection()?.collapse(n, 0)
          return
        }
      }
      throw new Error('no tab title to put the selection on')
    })
    expect(await callIn(frame, 'tabs.openFile', { path: 'Projects/alpha/notes.txt' })).toEqual({ ok: true, value: {} })
    await expect.poll(inEditor).toBe(true)
    await page.keyboard.type('Y')
    await page.evaluate(() => window.__releaseSelectionChange?.())
    await page.keyboard.press('Meta+s')
    await expect.poll(() => onDisk('Projects/alpha/notes.txt')).toBe('ZYalpha notes\n')
  })
})
