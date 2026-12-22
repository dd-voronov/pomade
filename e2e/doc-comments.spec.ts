// modules: editor
// T-387 e2e — comments on a document, without a session: writing one in the Live, Rendered and Raw views
// (the button beside a selection, the right-click menu, Cmd+Shift+M), the marks through edits and view
// switches, the panel in the place of History, and the stored review: a closed tab, a rename, a restart.
// Sending is doc-comments-send.spec.ts.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { comment, markText, ownAgentStores, selectWords } from './fixtures/comments'
import { saveShot, shotsDir } from './fixtures/shots'
import { tabsOf } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ALPHA = 'proj-alpha'
const PLAN = 'Projects/alpha/docs/plan.md'
const RENAMED = 'Projects/alpha/docs/greenhouse.md'
const MOVED = 'Projects/alpha/papers/greenhouse.md'

const TEXT = `---
status: draft
---
# Greenhouse plan

We replace the watering in beds 1 to 8 before the season starts.

## Watering

Every bed gets its own **valve** and a moisture sensor.

If the controller loses power, the valves stay in their last position until somebody closes them by hand.

## Costs

The parts cost about 1,400 euros. Sensors are the largest item.
`

test.describe('T-387 comments on a document', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  const pane = (): Locator => page.locator('[data-testid="editor-pane"]:visible')
  const engine = (mode: 'live' | 'rendered' | 'raw'): Locator => pane().getByTestId(`${mode}-editor`)
  const panel = (): Locator => pane().getByTestId('comments-panel')
  const card = (n: number): Locator => panel().getByTestId(`comment-card-${n}`)
  const toggle = (): Locator => pane().getByTestId('doc-comments-toggle')
  // An atomic write's temp file (`<name>.json.<hex>.tmp`) may come and go: only the reviews count.
  const reviews = async (): Promise<string[]> =>
    (await fs.readdir(join(fixture.userDataDir, 'doc-reviews')).catch(() => [])).filter((f) => f.endsWith('.json'))
  const stored = async (): Promise<{ subject: unknown; comments: { quote: string }[] }[]> =>
    Promise.all((await reviews()).map(async (f) => JSON.parse(await fs.readFile(join(fixture.userDataDir, 'doc-reviews', f), 'utf8'))))

  const open = async (path: string, mode: 'live' | 'rendered' | 'raw'): Promise<void> => {
    await page.evaluate(
      ({ p, f, m }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: m }),
      { p: ALPHA, f: path, m: mode }
    )
    await expect(engine(mode)).toBeVisible()
  }
  const setMode = async (mode: 'live' | 'rendered' | 'raw'): Promise<void> => {
    await page.evaluate(
      ({ p, m }) => {
        const s = window.__pomadeStores.useTabsStore.getState()
        s.setDocMeta(p, s.activeTabByProject[p], { mode: m })
      },
      { p: ALPHA, m: mode }
    )
    await expect(engine(mode)).toBeVisible()
  }
  const ready = async (): Promise<void> => {
    await page.getByTestId(`project-${ALPHA}`).click()
    await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', ALPHA)
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, PLAN), TEXT)
    ;({ app, page } = await launchAppPage(fixture, ownAgentStores(fixture)))
    await ready()
    await open(PLAN, 'live')
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('Live: the button beside a selection opens the box; Enter adds the comment, its mark and its card', async () => {
    await expect(toggle()).toHaveText('Comments')
    await selectWords(page, engine('live'), 'the valves stay in their last position')
    await expect(page.getByTestId('comment-selection')).toBeVisible()
    await saveShot(SHOTS, page, '01-button')
    await page.getByTestId('comment-selection').click()
    await expect(page.getByTestId('comment-text')).toBeFocused()
    await page.keyboard.type('Unsafe: an open valve floods the bed.')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('They must close.')
    await saveShot(SHOTS, page, '02-box')
    await page.keyboard.press('Enter')

    await expect(card(1)).toContainText('the valves stay in their last position')
    await expect(card(1)).toContainText('They must close.')
    await expect(toggle()).toHaveText('Comments 1')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their last position')
    await expect(page.getByTestId('comment-selection')).toHaveCount(0)
    // Nothing is written into the document.
    expect(await fs.readFile(join(fixture.workspaceRoot, PLAN), 'utf8')).toBe(TEXT)
  })

  test('Escape and an empty box add nothing; a press outside keeps the written words', async () => {
    await selectWords(page, engine('live'), 'moisture sensor')
    await page.getByTestId('comment-selection').click()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('comment-box')).toHaveCount(0)

    await selectWords(page, engine('live'), 'moisture sensor')
    await page.getByTestId('comment-selection').click()
    await page.keyboard.type('Which one?')
    await page.getByTestId('comment-box-scrim').click({ position: { x: 5, y: 5 } })
    await expect(page.getByTestId('comment-text')).toHaveValue('Which one?')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('comment-box')).toHaveCount(0)
    await expect(toggle()).toHaveText('Comments 1')
  })

  test('the mark stays on its text while the document is edited, and the quote follows', async () => {
    await engine('live').getByText('We replace the watering').click()
    await page.keyboard.press('Home')
    await page.keyboard.type('Now: ')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their last position')
    // Inside the mark.
    await selectWords(page, engine('live'), 'last')
    await page.keyboard.type('open')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their open position')
    await expect(card(1)).toContainText('the valves stay in their open position')
    await expect.poll(async () => (await stored())[0]?.comments[0].quote).toBe('the valves stay in their open position')
  })

  test('a mark whose text is deleted goes and comes back with the undo; the comment stays', async () => {
    await selectWords(page, engine('live'), 'If the controller loses power, ')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('Backspace')
    await expect.poll(() => markText(engine('live'), 1)).toBe('')
    await expect(card(1)).toContainText('the valves stay in their open position')
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their open position')
  })

  test('Rendered: the marks are there; the right-click menu comments across formatting', async () => {
    await setMode('rendered')
    await expect.poll(() => markText(engine('rendered'), 1)).toBe('the valves stay in their open position')
    await selectWords(page, engine('rendered'), 'Every bed gets its own ')
    await page.keyboard.press('Meta+Shift+ArrowRight')
    const bold = engine('rendered').locator('strong')
    await bold.click({ button: 'right' })
    await page.getByTestId('menu-comment').click()
    await page.getByTestId('comment-text').fill('Which valve?')
    await page.getByTestId('comment-add').click()
    await expect.poll(() => markText(engine('rendered'), 2)).toBe('Every bed gets its own valve and a moisture sensor.')
    await saveShot(SHOTS, page, '03-rendered')
    // Its marks follow an edit too.
    await engine('rendered').getByText('Now: We replace').click()
    await page.keyboard.press('Meta+ArrowLeft')
    await page.keyboard.type('So. ')
    await expect.poll(() => markText(engine('rendered'), 2)).toBe('Every bed gets its own valve and a moisture sensor.')
  })

  test('Raw: the marks are there; Cmd+Shift+M comments on the selection, also in the frontmatter', async () => {
    await setMode('raw')
    await expect.poll(() => markText(engine('raw'), 1)).toBe('the valves stay in their open position')
    await expect.poll(() => markText(engine('raw'), 2)).toBe('Every bed gets its own **valve** and a moisture sensor.')
    await selectWords(page, engine('raw'), 'status: draft')
    await page.keyboard.press('ControlOrMeta+Shift+m')
    await page.getByTestId('comment-text').fill('Still a draft?')
    await page.getByTestId('comment-text').press('Enter')
    await expect.poll(() => markText(engine('raw'), 3)).toBe('status: draft')
    await saveShot(SHOTS, page, '04-raw')
  })

  test('a click on a mark leads to its card, a click on a card to its mark', async () => {
    await setMode('live')
    await toggle().click()
    await expect(panel()).toHaveCount(0)
    await engine('live').locator('[data-comment-id="1"]').first().click()
    await expect(card(1)).toHaveAttribute('data-active', 'true')
    await card(2).click()
    await expect(card(2)).toHaveAttribute('data-active', 'true')
    await expect(card(1)).not.toHaveAttribute('data-active', 'true')
    await expect(engine('live').locator('.pomade-comment-active').first()).toHaveAttribute('data-comment-id', '2')
  })

  test('without a selection Cmd+Shift+M toggles the panel; History and Comments take each other’s place', async () => {
    await engine('live').getByText('Sensors are the largest').click()
    await page.keyboard.press('ControlOrMeta+Shift+m')
    await expect(panel()).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+Shift+m')
    await expect(panel()).toBeVisible()
    await pane().getByTestId('doc-history-toggle').click()
    await expect(pane().getByTestId('doc-history')).toBeVisible()
    await expect(panel()).toHaveCount(0)
    await toggle().click()
    await expect(panel()).toBeVisible()
    await expect(pane().getByTestId('doc-history')).toHaveCount(0)
  })

  test('a comment is edited and deleted before it is sent; the note grows to seven lines', async () => {
    await card(2).hover()
    await panel().getByTestId('comment-edit-2').click()
    await expect(page.getByTestId('comment-text')).toHaveValue('Which valve?')
    await page.getByTestId('comment-text').fill('Name the valve.')
    await page.getByTestId('comment-add').click()
    await expect(card(2)).toContainText('Name the valve.')
    await card(3).hover()
    await panel().getByTestId('comment-delete-3').click()
    await expect(card(3)).toHaveCount(0)
    await expect(toggle()).toHaveText('Comments 2')

    const note = panel().getByTestId('comments-note')
    const height = async (): Promise<number> => (await note.boundingBox())!.height
    const small = await height()
    await note.fill('1\n2\n3\n4\n5\n6\n7')
    const seven = await height()
    expect(seven).toBeGreaterThan(small)
    await note.fill('1\n2\n3\n4\n5\n6\n7\n8\n9')
    expect(await height()).toBe(seven)
    await saveShot(SHOTS, page, '05-long-note')
    await note.fill('Keep it to one page.')
    await expect(panel().getByTestId('comments-session')).toContainText('New session')
    await saveShot(SHOTS, page, '06-new-session')
  })

  test('the review follows a rename of the document and a closed tab', async () => {
    await pane().getByTestId('doc-save').click()
    await expect(pane().getByTestId('doc-save')).toHaveText('Saved')
    const tab = (await tabsOf(page, ALPHA)).find((t) => t.kind === 'doc')!
    await page.getByTestId(`tab-title-${tab.id}`).dblclick()
    await page.getByTestId(`tab-rename-input-${tab.id}`).fill('greenhouse.md')
    await page.getByTestId(`tab-rename-input-${tab.id}`).press('Enter')
    await expect(pane()).toHaveAttribute('data-doc-path', RENAMED)
    await expect(toggle()).toHaveText('Comments 2')
    await expect.poll(async () => (await stored()).map((r) => r.subject)).toEqual([{ kind: 'file', path: RENAMED }])
    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), { p: ALPHA, t: tab.id })
    await open(RENAMED, 'live')
    await expect(toggle()).toHaveText('Comments 2')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their open position')
  })

  test('after a restart the comments, their marks and the note are there', async () => {
    ;({ app, page } = await relaunchApp(app, fixture, ownAgentStores(fixture)))
    await ready()
    await open(RENAMED, 'live')
    await expect(toggle()).toHaveText('Comments 2')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their open position')
    await toggle().click()
    await expect(card(2)).toContainText('Name the valve.')
    await expect(panel().getByTestId('comments-note')).toHaveValue('Keep it to one page.')
  })

  test('the review of a document that is not open follows a move of its folder', async () => {
    const tab = (await tabsOf(page, ALPHA)).find((t) => t.kind === 'doc')!
    await page.evaluate(({ p, t }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), { p: ALPHA, t: tab.id })
    ;({ app, page } = await relaunchApp(app, fixture, ownAgentStores(fixture)))
    await ready()
    await page.evaluate(() => window.pomade.fs.move('Projects/alpha/docs', 'Projects/alpha/papers'))
    expect((await stored()).map((r) => r.subject)).toEqual([{ kind: 'file', path: MOVED }])
    await open(MOVED, 'live')
    await expect(toggle()).toHaveText('Comments 2')
    await expect.poll(() => markText(engine('live'), 1)).toBe('the valves stay in their open position')
    await toggle().click()
  })

  test('a review with nothing left in it leaves no file', async () => {
    for (const n of [1, 2]) {
      await card(n).hover()
      await panel().getByTestId(`comment-delete-${n}`).click()
    }
    await panel().getByTestId('comments-note').fill('')
    await expect.poll(reviews).toEqual([])
    await expect(panel().getByTestId('comments-empty')).toHaveText('Select text in the document to comment on it.')
    await comment(page, engine('live'), 'largest item', 'By how much?')
    await expect(card(1)).toContainText('By how much?')
  })

  test('a CSV table takes no comments', async () => {
    await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'Projects/beta/data.csv', { mode: 'rendered' }), ALPHA)
    await expect(pane()).toHaveAttribute('data-doc-path', 'Projects/beta/data.csv')
    await expect(pane().getByTestId('doc-history-toggle')).toBeVisible()
    await expect(toggle()).toHaveCount(0)
  })
})
