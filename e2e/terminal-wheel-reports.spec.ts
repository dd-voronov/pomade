// modules: terminal, agents
// Pomade T-351 e2e — a program with mouse reporting on gets MOUSE_WHEEL_REPORT_FACTOR (4) times the
// wheel reports xterm itself sends; a regular terminal's scroll is xterm's own.
//
// The agent tab runs a stand-in TUI that does what Claude Code does — alternate screen, `?1000h`
// + SGR `?1006h` — and counts the wheel reports it receives. Each gesture is a stream of real wheel
// input (Playwright's mouse) over the pane, measured twice: with the factor overridden to 1
// (`__pomadeWheelReportFactor`, which hands the wheel back to xterm's own one-report path) and at
// the shipped factor. Three streams: a slow trackpad (small pixel deltas, xterm's 0.3 factor), a
// fast trackpad (deltas big enough that only scaling the line count would hit xterm's one report
// per event) and a mouse wheel (100 px notches: one report per event before, four after).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { readBuffer, tabsOf, waitForPrompt, writePty } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** The stand-in TUI: alternate screen and SGR mouse reporting on, raw input; prints the running
 *  count after every wheel report (`<64;` up, `<65;` down) and a mark for every `Z` written to it,
 *  so a spec knows every report sent before the `Z` has been counted. */
const WHEEL_TUI = `#!/bin/zsh
builtin printf '\\033[?1049h\\033[?1000h\\033[?1006h'
stty raw -echo
builtin printf 'WHEEL_READY\\r\\n'
up=0; down=0; marks=0; seq=''
while read -r -k 1 -u 0 c; do
  if [[ "$c" == Z && -z "$seq" ]]; then
    (( marks++ ))
    builtin printf 'MARK %d down=%d up=%d\\r\\n' $marks $down $up
    continue
  fi
  seq+="$c"
  if [[ "$c" == [Mm] ]]; then
    case "$seq" in
      *'<64;'*) (( up++ )) ;;
      *'<65;'*) (( down++ )) ;;
    esac
    seq=''
  fi
done
`

let fixture: Fixture
let app: ElectronApplication
let page: Page

/** Turn the wheel `count` times by `deltaY` px over the center of a tab's xterm screen (real
 *  input events, as a trackpad or a mouse delivers them). */
async function wheel(tabId: string, deltaY: number, count: number): Promise<void> {
  const box = await page.getByTestId(`terminal-${tabId}`).locator('.xterm-screen').boundingBox()
  if (!box) throw new Error('no xterm screen')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < count; i++) await page.mouse.wheel(0, deltaY)
}

let marks = 0

/** The TUI's down-report count once everything sent so far has reached it. */
async function downCount(termId: string): Promise<number> {
  marks += 1
  await writePty(page, termId, 'Z')
  const re = new RegExp(`MARK ${marks} down=(\\d+)`)
  let found: RegExpMatchArray | null = null
  await expect.poll(async () => (found = re.exec(await readBuffer(page, termId)))).not.toBeNull()
  return Number(found![1])
}

/** Reports one gesture sends: `count` events of `deltaY`. */
async function reportsFor(tabId: string, termId: string, deltaY: number, count: number): Promise<number> {
  const before = await downCount(termId)
  await wheel(tabId, deltaY, count)
  return (await downCount(termId)) - before
}

function setFactor(factor: number | undefined): Promise<void> {
  return page.evaluate((f) => {
    if (f === undefined) delete window.__pomadeWheelReportFactor
    else window.__pomadeWheelReportFactor = f
  }, factor)
}

async function newTab(testid: string): Promise<{ tabId: string; termId: string }> {
  const pid = fixture.projects.alpha
  const before = new Set((await tabsOf(page, pid)).map((t) => t.id))
  await expect(async () => {
    if (!(await page.getByTestId('tab-add-menu').isVisible().catch(() => false))) {
      await page.getByTestId('tab-add').click()
    }
    await expect(page.getByTestId(testid)).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 20_000 })
  await page.getByTestId(testid).click()
  let added: { id: string; termId?: string } | undefined
  await expect
    .poll(async () => (added = (await tabsOf(page, pid)).find((t) => !before.has(t.id) && t.termId)))
    .toBeDefined()
  return { tabId: added!.id, termId: added!.termId! }
}

test.describe('T-351 wheel reports', () => {
  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    await seedFakeAgent(fixture, { script: WHEEL_TUI })
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('an agent TUI with mouse reporting gets 4× the wheel reports of every stream', async () => {
    const { tabId, termId } = await newTab('tab-add-agent-claude-test')
    await expect(page.getByTestId(`terminal-${tabId}`).locator('.xterm-rows')).toContainText('WHEEL_READY')

    const streams = [
      { name: 'slow trackpad', deltaY: 4, count: 150 },
      { name: 'fast trackpad', deltaY: 30, count: 40 },
      { name: 'mouse wheel', deltaY: 100, count: 10 }
    ]
    for (const s of streams) {
      await setFactor(1)
      const before = await reportsFor(tabId, termId, s.deltaY, s.count)
      await setFactor(undefined)
      const after = await reportsFor(tabId, termId, s.deltaY, s.count)
      test.info().annotations.push({ type: 'reports', description: `${s.name}: ${before} → ${after}` })
      expect(before, s.name).toBeGreaterThan(0)
      // Up to one partial line carries into each measurement, so a trackpad stream lands within
      // four reports of 4× (one carried line, scaled).
      expect(Math.abs(after - 4 * before), `${s.name}: ${before} → ${after}`).toBeLessThanOrEqual(4)
    }
    // A mouse-wheel notch is one report from xterm and exactly four from Pomade.
    await setFactor(1)
    expect(await reportsFor(tabId, termId, 100, 10)).toBe(10)
    await setFactor(undefined)
    expect(await reportsFor(tabId, termId, 100, 10)).toBe(40)
  })

  test('a regular terminal scrolls its own scrollback exactly as xterm does', async () => {
    const { tabId, termId } = await newTab('tab-add-terminal')
    await waitForPrompt(page, termId)
    await writePty(page, termId, 'seq 1 400\r')
    const rows = page.getByTestId(`terminal-${tabId}`).locator('.xterm-rows')
    // The output's own last line — the typed command holds "400" too, and the screen before the
    // output is not the bottom the scrolls come back to.
    await expect(rows.locator('> div').filter({ hasText: /^400$/ })).toHaveCount(1)
    const topRow = (): Promise<string> => rows.locator('> div').first().innerText()
    const bottomTop = await topRow()

    const scrolledTop = async (): Promise<string> => {
      await wheel(tabId, -4, 60)
      let top = ''
      await expect.poll(async () => (top = await topRow())).not.toBe(bottomTop)
      // Settle: two frames with the same top row.
      await expect.poll(async () => {
        const a = await topRow()
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
        return a === (await topRow()) ? a : null
      }).not.toBeNull()
      top = await topRow()
      await wheel(tabId, 4, 60)
      await expect.poll(topRow).toBe(bottomTop)
      return top
    }
    await setFactor(1)
    const own = await scrolledTop()
    await setFactor(undefined)
    expect(await scrolledTop()).toBe(own)
  })
})
