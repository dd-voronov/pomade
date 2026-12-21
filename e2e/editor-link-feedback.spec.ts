// modules: editor, terminal
// Pomade T-335 e2e — one link rule in every view: a plain click opens the link popover in Live and
// Rendered (the caret still lands), Cmd+click opens in Raw, Live and Rendered, and the lookup is the
// same for every link kind. A markdown link's relative path falls back like a bare path (doc folder
// → project root → workspace root); a folder reveals in Files from Cmd+click and from the popover's
// Open, never a tab; a missing local target shows "No file at <path>" at the click (and underlines
// muted and dashed under Cmd); a path with `*` reveals the folder before its first `*`.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { expectQuiet } from './fixtures/timing'

let fixture: Fixture
let app: ElectronApplication
let page: Page

const MODES = ['raw', 'live', 'rendered'] as const
type Mode = (typeof MODES)[number]
const NOTES = 'Projects/alpha/notes'
const docPath = (m: Mode): string => `${NOTES}/feedback-${m}.md`
const host = (m: Mode): string => (m === 'rendered' ? 'rendered-editor' : `${m}-editor`)

// One hub per mode, each with its own targets, so no test sees a tab or a tree selection another
// one made. The hub lives in notes/, so the doc folder, the project root and the workspace root
// are three different bases.
const body = (m: Mode): string =>
  [
    '# Feedback',
    '',
    `Project link: [proj ${m}](docs/proj-${m}.md) from the project root.`,
    '',
    `Workspace link: [ws ${m}](Projects/beta/ws-${m}.md) from the workspace root.`,
    '',
    `Folder link: [folder ${m}](fold-${m}/) is a folder.`,
    '',
    `Missing link: [gone ${m}](gone/no-such-${m}.md) leads nowhere.`,
    '',
    `Wiki gone: [[nothing-here-${m}]] names no file.`,
    '',
    `Wiki found: [[wiki-${m}]] names a file.`,
    '',
    `Bare found: fold-${m}/deep/bare-${m}.md is a file.`,
    '',
    `Bare gone: gone/missing-${m}.md is not.`,
    '',
    `Glob file: glob-${m}/*/bare.md names a folder.`,
    '',
    `Glob gone: nope-${m}/*/x.md has no folder.`,
    '',
    `Site: https://example.com/${m} opens.`,
    '',
    'Prose: wonderful words only.',
    '',
    `Stem: stemword-${m} names a file by a bare word.`,
    '',
    `- [ ] Task item: fold-${m}/deep/bare-${m}.md and \`fold-${m}/deep/bare-${m}.md\` in code.`,
    ''
  ].join('\n')

async function write(rel: string, content: string): Promise<void> {
  const abs = join(fixture.workspaceRoot, rel)
  await fs.mkdir(join(abs, '..'), { recursive: true })
  await fs.writeFile(abs, content, 'utf8')
}

interface TabSnapshot {
  id: string
  path?: string
}
function tabs(): Promise<TabSnapshot[]> {
  return page.evaluate((pid) => {
    const list = window.__pomadeStores.useTabsStore.getState().tabsByProject[pid] ?? []
    return list.map((t) => ({ id: t.id, path: t.path }))
  }, fixture.projects.alpha)
}
function activePath(): Promise<string | undefined> {
  return page.evaluate((pid) => {
    const s = window.__pomadeStores.useTabsStore.getState()
    const id = s.activeTabByProject[pid]
    return (s.tabsByProject[pid] ?? []).find((t) => t.id === id)?.path
  }, fixture.projects.alpha)
}
function openedUrls(): Promise<string[]> {
  return app.evaluate(() => (globalThis.__pomadeOpenedUrls ?? []) as string[])
}
const treeNode = (path: string): ReturnType<Page['locator']> => page.locator(`[data-testid="tree-node-${path}"]`)

async function openHub(m: Mode): Promise<void> {
  await page.getByTestId(`tab-hub-${m}`).click()
  await expect(page.locator(`[data-testid="${host(m)}"]:visible`).first()).toBeVisible()
}

/** The pixel centre of one rendered character (`marker` + `off`) inside the visible editor host. */
async function charPoint(m: Mode, marker: string, off: number): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(
    ({ hostId, mk, o }) => {
      const hosts = Array.from(document.querySelectorAll(`[data-testid="${hostId}"]`))
      const visible = hosts.find((h) => (h as HTMLElement).offsetParent !== null) ?? hosts[0]
      const content = visible?.querySelector('.cm-content, .ProseMirror') ?? visible
      if (!content) return null
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node) {
        const idx = (node.textContent ?? '').indexOf(mk)
        if (idx >= 0) {
          const range = document.createRange()
          range.setStart(node, idx + o)
          range.setEnd(node, idx + o + 1)
          const r = range.getBoundingClientRect()
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
        }
        node = walker.nextNode()
      }
      return null
    },
    { hostId: host(m), mk: marker, o: off }
  )
  if (!point) throw new Error(`no rendered character for "${marker}" +${off} in ${m}`)
  return point
}

/** Link decorations in the visible host: all of them, or only the missing-target ones. */
function decoCount(m: Mode, missing = false): Promise<number> {
  return page.evaluate(
    ({ hostId, onlyMissing }) => {
      const hosts = Array.from(document.querySelectorAll(`[data-testid="${hostId}"]`))
      const visible = (hosts.find((h) => (h as HTMLElement).offsetParent !== null) ?? hosts[0]) as HTMLElement | undefined
      const sel = onlyMissing ? '.cm-editorLink-missing, .pm-editor-link-missing' : '.cm-editorLink, .pm-editor-link'
      return visible ? visible.querySelectorAll(sel).length : 0
    },
    { hostId: host(m), onlyMissing: missing }
  )
}

/** Cmd+click a character without waiting for a hover underline (a cold click resolves itself). */
async function cmdClick(m: Mode, marker: string, off = 1): Promise<void> {
  const pt = await charPoint(m, marker, off)
  await page.keyboard.down('Meta')
  await page.mouse.move(pt.x, pt.y)
  await page.mouse.click(pt.x, pt.y)
  await page.keyboard.up('Meta')
}

async function plainClick(m: Mode, marker: string, off = 1): Promise<void> {
  const pt = await charPoint(m, marker, off)
  await page.mouse.click(pt.x, pt.y)
}

/** The caret: a collapsed DOM selection inside a text node holding `marker`. */
async function caretIn(marker: string): Promise<boolean> {
  return page.evaluate((mk) => {
    const s = window.getSelection()
    return !!s && s.isCollapsed && (s.anchorNode?.textContent ?? '').includes(mk)
  }, marker)
}

const popover = (): ReturnType<Page['locator']> => page.getByTestId('link-popover')
const note = (): ReturnType<Page['locator']> => page.getByTestId('editor-link-missing')

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  // Seeded BEFORE launch so the name index (built eagerly on root-set) sees every file.
  for (const m of MODES) {
    await write(docPath(m), body(m))
    await write(`Projects/alpha/docs/proj-${m}.md`, '# Project-root target\n')
    await write(`Projects/beta/ws-${m}.md`, '# Workspace-root target\n')
    await write(`${NOTES}/fold-${m}/deep/bare-${m}.md`, '# Bare target\n')
    await write(`${NOTES}/glob-${m}/inner/bare.md`, '# Glob target\n')
    await write(`Projects/alpha/wiki-${m}.md`, '# Wiki target\n')
    await write(`${NOTES}/stemword-${m}.md`, '# Stem target\n')
  }
  const state = {
    openTabs: MODES.map((m) => ({
      id: `hub-${m}`,
      projectId: 'proj-alpha',
      kind: 'doc',
      title: `feedback-${m}.md`,
      path: docPath(m),
      mode: m,
      dirty: false
    })),
    activeTabId: 'hub-raw'
  }
  await fs.mkdir(join(fixture.workspaceRoot, '.pomade/state'), { recursive: true })
  await fs.writeFile(join(fixture.workspaceRoot, '.pomade/state/proj-alpha.json'), JSON.stringify(state, null, 2))

  app = await launchApp({ workspaceRoot: fixture.workspaceRoot, userDataDir: fixture.userDataDir })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId('project-proj-alpha').click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test.describe('editor link feedback (T-335)', () => {
  for (const m of MODES) {
    test(`${m}: Cmd+click — markdown links fall back to the project and workspace roots`, async () => {
      await openHub(m)
      await cmdClick(m, `proj ${m}`)
      await expect.poll(activePath, { timeout: 10_000 }).toBe(`Projects/alpha/docs/proj-${m}.md`)
      await openHub(m)
      await cmdClick(m, `ws ${m}`)
      await expect.poll(activePath, { timeout: 10_000 }).toBe(`Projects/beta/ws-${m}.md`)
    })

    test(`${m}: Cmd+click — a missing target shows the note at the click, never a tab`, async () => {
      await openHub(m)
      const before = (await tabs()).length
      await cmdClick(m, `missing-${m}.md`)
      await expect(note()).toHaveText(`No file at gone/missing-${m}.md`)
      // Sits under the clicked line, near the click.
      const pt = await charPoint(m, `missing-${m}.md`, 1)
      const box = await note().boundingBox()
      expect(box).not.toBeNull()
      expect(box!.y).toBeGreaterThan(pt.y)
      expect(box!.y).toBeLessThan(pt.y + 40)
      expect(Math.abs(box!.x + box!.width / 2 - pt.x)).toBeLessThan(box!.width / 2 + 1)
      // The next key dismisses it.
      await page.keyboard.press('Shift')
      await expect(note()).toHaveCount(0)
      expect((await tabs())).toHaveLength(before)
      expect(await activePath()).toBe(docPath(m))

      await cmdClick(m, `gone ${m}`)
      await expect(note()).toHaveText(`No file at gone/no-such-${m}.md`)
      await page.mouse.click(5, 5) // the next click dismisses it
      await expect(note()).toHaveCount(0)
      await cmdClick(m, `nothing-here-${m}`, 2)
      await expect(note()).toHaveText(`No file at nothing-here-${m}`)
      await page.keyboard.press('Shift')
      expect((await tabs())).toHaveLength(before)
    })

    test(`${m}: Cmd+hover — a missing local target underlines muted and dashed; prose never`, async () => {
      await openHub(m)
      const pt = await charPoint(m, `missing-${m}.md`, 1)
      await page.keyboard.down('Meta')
      await page.mouse.move(pt.x, pt.y)
      await expect.poll(() => decoCount(m, true), { timeout: 10_000 }).toBe(1)
      await page.keyboard.up('Meta')
      // A found bare path underlines solid (Rendered too).
      const found = await charPoint(m, `bare-${m}.md`, 1)
      await page.keyboard.down('Meta')
      await page.mouse.move(found.x, found.y)
      await expect.poll(() => decoCount(m), { timeout: 10_000 }).toBeGreaterThan(0)
      expect(await decoCount(m, true)).toBe(0)
      await page.keyboard.up('Meta')
      const prose = await charPoint(m, 'wonderful', 1)
      await page.keyboard.down('Meta')
      await page.mouse.move(prose.x, prose.y)
      await expectQuiet(async () => expect(await decoCount(m)).toBe(0), 350)
      await page.keyboard.up('Meta')
    })

    test(`${m}: Cmd+click — a folder and a glob reveal in Files, never a tab`, async () => {
      await openHub(m)
      const before = (await tabs()).length
      await cmdClick(m, `folder ${m}`)
      await expect(treeNode(`${NOTES}/fold-${m}`)).toHaveAttribute('data-selected', 'true', { timeout: 10_000 })
      await openHub(m)
      await cmdClick(m, `glob-${m}/`)
      await expect(treeNode(`${NOTES}/glob-${m}`)).toHaveAttribute('data-selected', 'true', { timeout: 10_000 })
      expect((await tabs())).toHaveLength(before)
      await openHub(m)
      await cmdClick(m, `nope-${m}/`)
      await expect(note()).toHaveText(`No folder at nope-${m}/`)
      await page.keyboard.press('Shift')
    })
  }

  for (const m of MODES) {
    test(`${m}: Cmd+hover underlines a bare path inside a task item, plain and in backticks`, async () => {
      await openHub(m)
      const pt = await charPoint(m, 'Task item', 1)
      await page.keyboard.down('Meta')
      await page.mouse.move(pt.x, pt.y)
      await expect.poll(() => decoCount(m), { timeout: 10_000 }).toBe(2)
      await page.keyboard.up('Meta')
    })
  }

  for (const m of ['live', 'rendered'] as const) {
    test(`${m}: a plain click on a bare path inside a task item opens the popover`, async () => {
      await openHub(m)
      await plainClick(m, `Task item: fold-${m}`, 14)
      await expect(popover()).toBeVisible()
      await expect(page.getByTestId('link-popover-url')).toHaveValue(`fold-${m}/deep/bare-${m}.md`)
      await page.keyboard.press('Escape')
    })
  }

  test('raw: a plain click places the caret and never opens the popover', async () => {
    await openHub('raw')
    await plainClick('raw', 'proj raw', 2)
    expect(await caretIn('proj raw')).toBe(true)
    await expectQuiet(async () => await expect(popover()).toHaveCount(0), 350)
  })

  for (const m of ['live', 'rendered'] as const) {
    test(`${m}: a plain click on every link kind places the caret and opens the popover`, async () => {
      await openHub(m)
      const cases: [string, string][] = [
        [`proj ${m}`, `docs/proj-${m}.md`],
        [`wiki-${m}`, `wiki-${m}`],
        [`bare-${m}.md`, `fold-${m}/deep/bare-${m}.md`],
        [`missing-${m}.md`, `gone/missing-${m}.md`],
        [`example.com/${m}`, `https://example.com/${m}`]
      ]
      for (const [marker, target] of cases) {
        await plainClick(m, marker, 2)
        await expect(popover(), marker).toBeVisible()
        await expect(page.getByTestId('link-popover-url')).toHaveValue(target)
        expect(await caretIn(marker), marker).toBe(true)
        await page.keyboard.press('Escape')
        await expect(popover()).toHaveCount(0)
      }
      // Prose is never a link.
      await plainClick(m, 'wonderful', 2)
      await expectQuiet(async () => await expect(popover()).toHaveCount(0), 350)
    })

    test(`${m}: a bare word that names a file opens no popover on a plain click; Cmd+click opens it`, async () => {
      await openHub(m)
      await plainClick(m, `stemword-${m}`, 2)
      expect(await caretIn(`stemword-${m}`)).toBe(true)
      await expectQuiet(async () => await expect(popover()).toHaveCount(0), 350)
      await cmdClick(m, `stemword-${m}`, 2)
      await expect.poll(activePath, { timeout: 10_000 }).toBe(`${NOTES}/stemword-${m}.md`)
    })

    test(`${m}: the popover's Open opens a fallback target, reveals a folder, notes a missing file`, async () => {
      await openHub(m)
      await plainClick(m, `ws ${m}`, 1)
      await page.getByTestId('link-popover-open').click()
      await expect.poll(activePath, { timeout: 10_000 }).toBe(`Projects/beta/ws-${m}.md`)

      await openHub(m)
      const before = (await tabs()).length
      await plainClick(m, `folder ${m}`, 1)
      await page.getByTestId('link-popover-open').click()
      await expect(treeNode(`${NOTES}/fold-${m}`)).toHaveAttribute('data-selected', 'true', { timeout: 10_000 })
      expect((await tabs())).toHaveLength(before)

      await openHub(m)
      await plainClick(m, `gone ${m}`, 1)
      await page.getByTestId('link-popover-open').click()
      await expect(note()).toHaveText(`No file at gone/no-such-${m}.md`)
      expect((await tabs())).toHaveLength(before)
      expect(await activePath()).toBe(docPath(m))
      await page.keyboard.press('Shift')
      await expect(note()).toHaveCount(0)

      // Web links go to the (stubbed) default browser here: no page from the internet.
      await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setWebLinksOpenIn('default-browser'))
      await plainClick(m, `example.com/${m}`, 2)
      await page.getByTestId('link-popover-open').click()
      await expect.poll(openedUrls, { timeout: 10_000 }).toContain(`https://example.com/${m}`)
    })

    test(`${m}: a click on a link right after a range selection still opens the popover`, async () => {
      await openHub(m)
      // A word selected by double click: the next single click collapses it AND opens the popover
      // (the editor's own state still holds the old range when the click arrives).
      const word = await charPoint(m, 'wonderful', 2)
      await page.mouse.dblclick(word.x, word.y)
      // A click far from the double click counts as a fresh single click.
      await plainClick(m, `wiki-${m}`, 2)
      await expect(popover()).toBeVisible()
      await expect(page.getByTestId('link-popover-url')).toHaveValue(`wiki-${m}`)
      await page.keyboard.press('Escape')
    })

    test(`${m}: back-to-back clicks on different links each open their popover`, async () => {
      await openHub(m)
      const seq: [string, string][] = [
        [`bare-${m}.md`, `fold-${m}/deep/bare-${m}.md`],
        [`wiki-${m}`, `wiki-${m}`],
        [`example.com/${m}`, `https://example.com/${m}`],
        [`proj ${m}`, `docs/proj-${m}.md`],
        [`missing-${m}.md`, `gone/missing-${m}.md`],
        [`wiki-${m}`, `wiki-${m}`]
      ]
      for (const [marker, target] of seq) {
        await plainClick(m, marker, 3)
        await expect(page.getByTestId('link-popover-url'), marker).toHaveValue(target)
        await page.keyboard.press('Escape')
        await expect(popover()).toHaveCount(0)
      }
    })

    test(`${m}: typing after a click on a link edits the text and closes the popover`, async () => {
      await openHub(m)
      await plainClick(m, `bare-${m}.md`, 0)
      await expect(popover()).toBeVisible()
      await page.keyboard.type('Z')
      await expect(popover()).toHaveCount(0)
      const content = page.locator(`[data-testid="${host(m)}"]:visible`).first()
      // The caret landed at the clicked character's nearer edge — either side of the `b`.
      await expect(content).toContainText(new RegExp(`Bare found: fold-${m}/deep/(Zb|bZ)are-${m}\\.md is a file\\.`))
      await page.keyboard.press('Backspace')
      await expect(content).toContainText(`Bare found: fold-${m}/deep/bare-${m}.md is a file.`)
    })
  }

  test('live: the popover edits a plain path in place as one undo step; rendered shows it read-only', async () => {
    await openHub('live')
    await plainClick('live', 'missing-live.md', 2)
    const input = page.getByTestId('link-popover-url')
    await expect(input).toBeEditable()
    await input.fill('gone/renamed-live.md')
    await input.press('Enter')
    await expect(popover()).toHaveCount(0)
    await expect(page.locator('[data-testid="live-editor"]:visible .cm-content')).toContainText('Bare gone: gone/renamed-live.md is not.')
    await page.keyboard.press('Meta+z')
    await expect(page.locator('[data-testid="live-editor"]:visible .cm-content')).toContainText('Bare gone: gone/missing-live.md is not.')

    await openHub('rendered')
    await plainClick('rendered', 'proj rendered', 2)
    await expect(page.getByTestId('link-popover-url')).not.toBeEditable()
    await page.keyboard.press('Escape')
  })
})
