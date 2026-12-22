// modules: git, editor, tabs
// S-061 e2e — typing into a comparison tab's live side on a busy renderer. The side is the doc
// tab's buffer (doc channel): each keystroke writes it, and the doc tab's own editor follows. When
// React ran the doc editor's effects after the next keystroke had written, the editor reported
// the older text back as an edit; the comparison took it, and a typed character was removed and
// put back behind the caret ("MINE " came out "MNE I"). The renderer's CPU is throttled so that
// React yields between a render and its effects, as a loaded machine makes it; each character is
// typed in its own task. Both doc editors that follow the buffer are covered: the live markdown
// view (README.md) and the raw one (notes.txt).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

let fixture: Fixture
let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  app = await launchApp(fixture)
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

const pane = (): ReturnType<Page['locator']> => page.locator('[data-testid="compare-pane"]:visible')
const TYPED = 'the quick brown fox jumps over the lazy dog '

/** Open `left` ↔ `right` (the live side, no doc tab open yet) and type TYPED at its start on a
 *  renderer slowed 20×, one character per task. */
async function typeIntoLiveSide(id: string, left: string, right: string): Promise<void> {
  await page.evaluate(
    ({ id, projectId, left, right }) => {
      window.__pomadeStores.useTabsStore.getState().openTab({
        id,
        projectId,
        kind: 'compare',
        title: `${left} ↔ ${right}`,
        left: { kind: 'disk', path: `Projects/alpha/${left}` },
        right: { kind: 'file', path: `Projects/alpha/${right}` }
      } as never)
    },
    { id, projectId: fixture.projects.alpha, left, right }
  )
  await expect(pane()).toHaveAttribute('data-mode', 'file-file')
  await pane().locator('.cm-merge-b .cm-line').first().click()
  await page.keyboard.press('Meta+ArrowUp')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 })
  try {
    await pane()
      .locator('.cm-merge-b .cm-content')
      .evaluate(async (_el, typed) => {
        for (const ch of typed) {
          document.execCommand('insertText', false, ch)
          await new Promise((next) => {
            const c = new MessageChannel()
            c.port1.onmessage = next
            c.port2.postMessage(0)
          })
        }
      }, TYPED)
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await cdp.detach()
  }
}

/** The live side's text once the doc tab has taken every keystroke. */
async function settledText(): Promise<string> {
  await expect(pane().getByTestId('compare-label-right')).toHaveAttribute('data-dirty', 'true')
  return pane()
    .locator('.cm-merge-b .cm-content')
    .evaluate((el) => [...el.querySelectorAll(':scope > .cm-line')].map((l) => l.textContent ?? '').join('\n'))
}

test('the live markdown view: every character lands where it was typed', async () => {
  await typeIntoLiveSide('cmp-busy-md', 'notes.txt', 'README.md')
  await expect.poll(settledText).toBe(`${TYPED}# Alpha\n\nAlpha project.\n`)
})

test('the raw view: every character lands where it was typed', async () => {
  await typeIntoLiveSide('cmp-busy-txt', 'README.md', 'notes.txt')
  await expect.poll(settledText).toBe(`${TYPED}alpha notes\n`)
})
