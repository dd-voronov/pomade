// modules: editor
// T-344 e2e — Find's next / previous step scrolls the document to the current match, in every view:
// Live and Raw (CodeMirror's search panel), Rendered and Table (Pomade's find panel). The document is
// far taller than the pane; the matches sit at the top (two, both visible at once) and far below the
// fold. Each step — the first match, next, previous, and the wrap both ways — must leave the current
// match on screen: inside its scroller's visible rect with a margin, and not covered by the find
// panel, a sticky table header or anything else. A step between two matches that are both already
// visible must not scroll.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { docTab } from './fixtures/stores'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

// The rows / paragraphs that hold the word; every other one is filler. 3 and 4 are on screen when
// the document opens; 120, 122 and 230 are far below the fold, 120 and 122 close enough to show
// together.
const HITS = [3, 4, 120, 122, 230]
const ROWS = 240
const line = (n: number): string => `Para ${n} ${HITS.includes(n) ? 'has the needle in it' : 'is filler text'}.`
const MD = Array.from({ length: ROWS }, (_, i) => line(i + 1)).join('\n\n') + '\n'
const CSV =
  'name,note\n' + Array.from({ length: ROWS }, (_, i) => `Para ${i + 1},${HITS.includes(i + 1) ? 'needle' : 'filler'}`).join('\n') + '\n'

/** The smallest margin, in px, between the current match and its scroller's visible edges. */
const MARGIN = 16

interface Placement {
  /** "Para N" of the block (paragraph, CodeMirror line, table row) holding the current match. */
  para: string
  /** The match is inside the scroller's rect with MARGIN to spare and is the topmost element at its center. */
  onScreen: boolean
  scrollTop: number
}

/** Where the current match (the visible element matching `sel`) sits in its scroller. */
async function placement(page: Page, sel: string): Promise<Placement | null> {
  return page.evaluate(
    ({ sel, margin }) => {
      const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.getClientRects().length > 0)
      if (!el) return null
      let sp: HTMLElement | null = el.parentElement
      while (sp) {
        const oy = getComputedStyle(sp).overflowY
        if ((oy === 'auto' || oy === 'scroll') && sp.scrollHeight > sp.clientHeight) break
        sp = sp.parentElement
      }
      if (!sp) return null
      const er = el.getBoundingClientRect()
      const cr = sp.getBoundingClientRect()
      const inside = er.top >= cr.top + margin && er.bottom <= cr.bottom - margin
      const hit = document.elementFromPoint(er.left + er.width / 2, er.top + er.height / 2)
      const block = el.closest('p, .cm-line, tr')
      return {
        para: /Para \d+/.exec(block?.textContent ?? '')?.[0] ?? '',
        onScreen: inside && !!hit && (el === hit || el.contains(hit) || hit.contains(el)),
        scrollTop: sp.scrollTop
      }
    },
    { sel, margin: MARGIN }
  )
}

interface View {
  mode: 'live' | 'raw' | 'rendered' | 'table'
  file: string
  /** The element painting the current match. */
  current: string
  /** Open find with the query typed in, and land on the first match. */
  start: (page: Page) => Promise<void>
  next: (page: Page, how: 'key' | 'button') => Promise<void>
  prev: (page: Page, how: 'key' | 'button') => Promise<void>
}

const SHOTS = shotsDir(__filename)
const vis = (page: Page, sel: string): Locator => page.locator(`${sel}:visible`)
const cmField = (page: Page): Locator => vis(page, '.cm-search input[main-field]')
// Each pane keeps its own find panel; only the active pane's shows.
const findInput = (page: Page): Locator => vis(page, '[data-testid="find-input"]')

const codeMirror = (mode: 'live' | 'raw'): View => ({
  mode,
  file: `scroll-${mode}.md`,
  current: `[data-testid="${mode}-editor"] .cm-searchMatch-selected`,
  // CodeMirror's panel selects nothing while typing; Enter lands on the first match after the caret.
  start: async (page) => {
    await cmField(page).pressSequentially('needle')
    await cmField(page).press('Enter')
  },
  next: (page, how) => (how === 'key' ? cmField(page).press('Enter') : vis(page, '.cm-search button[name="next"]').click()),
  prev: (page, how) =>
    how === 'key' ? cmField(page).press('Shift+Enter') : vis(page, '.cm-search button[name="prev"]').click()
})

const findPanel = (mode: 'rendered' | 'table', file: string, current: string): View => ({
  mode,
  file,
  current,
  // Pomade's panel lands on the first match after the caret while typing.
  start: (page) => findInput(page).pressSequentially('needle'),
  next: (page, how) => (how === 'key' ? findInput(page).press('Enter') : vis(page, '[data-testid="find-next"]').click()),
  prev: (page, how) => (how === 'key' ? findInput(page).press('Shift+Enter') : vis(page, '[data-testid="find-prev"]').click())
})

const VIEWS: View[] = [
  codeMirror('live'),
  codeMirror('raw'),
  findPanel('rendered', 'scroll-rendered.md', '[data-testid="rendered-editor"] .pomade-find-current'),
  findPanel('table', 'scroll-table.csv', '[data-testid="csv-table"] [data-find-current]')
]

test.describe('T-344 find scrolls the document to the current match', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    const root = fixture.workspaceRoot
    for (const v of VIEWS) await fs.writeFile(join(root, 'Projects/alpha', v.file), v.mode === 'table' ? CSV : MD)
    await fs.mkdir(join(root, '.pomade/state'), { recursive: true })
    await fs.writeFile(
      join(root, '.pomade/state/proj-alpha.json'),
      JSON.stringify(
        {
          openTabs: VIEWS.map((v) => docTab(`doc-${v.mode}`, v.file, v.mode === 'table' ? 'rendered' : v.mode)),
          activeTabId: 'doc-live'
        },
        null,
        2
      )
    )
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId('project-proj-alpha').click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  const triggerFind = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('menu-editor-find')?.click())

  for (const v of VIEWS) {
    test(`${v.mode}: each step shows the current match, both directions and across the wrap`, async () => {
      await page.getByTestId(`tab-doc-${v.mode}`).click()
      await expect(vis(page, '[data-testid="editor-pane"]')).toHaveAttribute(
        'data-mode',
        v.mode === 'table' ? 'rendered' : v.mode
      )
      const where = (): Promise<Placement | null> => placement(page, v.current)
      /** The current match is in "Para `n`" and fully on screen. */
      const expectShown = async (n: number): Promise<void> => {
        await expect.poll(where).toMatchObject({ para: `Para ${n}`, onScreen: true })
      }

      /** Step with `step`, land on "Para `n`", and leave the scroll position where it was. */
      const expectStays = async (step: () => Promise<void>, n: number): Promise<void> => {
        const before = (await where())?.scrollTop
        await step()
        await expectShown(n)
        expect((await where())?.scrollTop).toBe(before)
      }

      await triggerFind()
      await v.start(page)
      await expectShown(3)
      // Para 4 is already on screen: the step does not scroll.
      await expectStays(() => v.next(page, 'key'), 4)
      await v.next(page, 'button')
      await expectShown(120)
      await saveShot(SHOTS, page, `${v.mode}-down-to-120`)
      // Para 122 shows together with Para 120, mid-document.
      await expectStays(() => v.next(page, 'key'), 122)
      await v.next(page, 'button')
      await expectShown(230)
      // Wrap from the last match to the first, and back.
      await v.next(page, 'key')
      await expectShown(3)
      await v.prev(page, 'key')
      await expectShown(230)
      await saveShot(SHOTS, page, `${v.mode}-wrap-up-to-230`)
      await v.prev(page, 'button')
      await expectShown(122)
      await expectStays(() => v.prev(page, 'key'), 120)
    })
  }
})
