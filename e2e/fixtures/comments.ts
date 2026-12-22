// Pomade e2e — the gestures of commenting on a document (T-387): a real mouse selection in whichever
// engine shows it, the box, and what the marks cover.

import { join } from 'node:path'

import { expect, type Locator, type Page } from '@playwright/test'

/** The Comments panel reads the sessions of the project's agents, the built-in claude and codex included:
 *  they get empty stores of their own, never the machine's. For the `env` of every launch that opens it. */
export const ownAgentStores = (target: { userDataDir: string }): Record<string, string> => ({
  CLAUDE_CONFIG_DIR: join(target.userDataDir, 'claude-home'),
  CODEX_HOME: join(target.userDataDir, 'codex-home')
})

/** Drag the mouse over `words`, one run of text on one line of `editor`. */
export async function selectWords(page: Page, editor: Locator, words: string): Promise<void> {
  await expect(editor).toContainText(words)
  const spot = await editor.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const at = node.data.indexOf(wanted)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + wanted.length)
      node.parentElement?.scrollIntoView({ block: 'nearest' })
      const r = range.getBoundingClientRect()
      return { left: r.left, right: r.right, y: r.top + r.height / 2 }
    }
    return null
  }, words)
  if (!spot) throw new Error(`selectWords: no single run of text holds ${JSON.stringify(words)}`)
  // Just inside the first and past the last half of a character: the caret lands at the words' edges.
  await page.mouse.move(spot.left + 1, spot.y)
  await page.mouse.down()
  await page.mouse.move((spot.left + spot.right) / 2, spot.y, { steps: 4 })
  await page.mouse.move(spot.right - 1, spot.y, { steps: 4 })
  await page.mouse.up()
}

/** Select `words` and comment on them with the button beside the selection. */
export async function comment(page: Page, editor: Locator, words: string, text: string): Promise<void> {
  await selectWords(page, editor, words)
  await page.getByTestId('comment-selection').click()
  await page.getByTestId('comment-text').fill(text)
  await page.getByTestId('comment-text').press('Enter')
  await expect(page.getByTestId('comment-box')).toHaveCount(0)
}

/** The words under the mark of comment `n`; '' without one. */
export const markText = (editor: Locator, n: number): Promise<string> =>
  editor.locator(`[data-comment-id="${n}"]`).evaluateAll((els) => els.map((el) => el.textContent).join(''))
