// modules: terminal, agents, core
// T-445 e2e — programs in a terminal hear about the theme. A stand-in program asks for the colours (OSC 10,
// 11), light or dark (`CSI ? 996 n`) and the reports of a change (mode 2031), and prints what it hears
// (fixtures/theme-listener.mjs). Each question gets one answer, seen or not, and a recording that is
// painted again asks nothing. A shell never gets a report its dead program had asked for.

import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { themeTokens, type ColourToken, type ThemeId } from '../src/shared/themes'
import { launchAppPage } from './fixtures/app'
import { setTheme } from './fixtures/settings'
import { promptCount, readBuffer, tabsOf, waitForPrompt, writePty, writeWhenReady } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const LISTENER = join(__dirname, 'fixtures/theme-listener.mjs')
const run = (name: string): string => `'${process.execPath}' '${LISTENER}' ${name}\r`

let fixture: Fixture
let app: ElectronApplication
let page: Page

/** A token as a program hears it. */
function told(theme: ThemeId, token: ColourToken): string {
  const hex = themeTokens(theme)[token]
  return `rgb:${[1, 3, 5].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')}`
}

/** All answers to one round of questions, in the order they arrive in a terminal with a view. */
const answers = (theme: ThemeId, base: 'light' | 'dark', mode: 'on' | 'off' = 'on'): string[] => [
  `^]10;${told(theme, '--text')}^\\`,
  `^]11;${told(theme, '--panel-raised')}^\\`,
  `^[?997;${base === 'dark' ? 1 : 2}n`,
  `^[?2031;${mode === 'on' ? 1 : 2}$y`
]
const DEVICE = '^[?1;2c'
const DARK = '^[?997;1n'
const LIGHT = '^[?997;2n'

/** All that `name` has heard so far. */
async function heard(term: string, name: string): Promise<string[]> {
  return [...(await readBuffer(page, term)).matchAll(new RegExp(`${name} hears (.*?)\\.\\r`, 'g'))].map((m) => m[1]!)
}

async function pidOf(term: string, name: string): Promise<number> {
  let pid = 0
  await expect
    .poll(async () => (pid = Number(new RegExp(`${name} runs as (\\d+)\\.`).exec(await readBuffer(page, term))?.[1] ?? 0)))
    .toBeGreaterThan(0)
  return pid
}

async function newTerminal(): Promise<string> {
  const pid = fixture.projects.alpha
  const before = (await tabsOf(page, pid)).map((t) => t.termId)
  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-terminal').click()
  let term: string | undefined
  await expect
    .poll(async () => (term = (await tabsOf(page, pid)).find((t) => t.termId && !before.includes(t.termId))?.termId))
    .toBeDefined()
  await waitForPrompt(page, term!)
  return term!
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  ;({ app, page } = await launchAppPage(fixture))
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

/** The terminal of the first program; it runs through the whole file. */
let first: string
/** What it must have heard by now. */
const expected: string[] = []

test('a program hears the colours and the base in use once each, ahead of the device attributes', async () => {
  first = await newTerminal()
  await writePty(page, first, run('one'))
  expected.push(...answers('diamond-light', 'light'), DEVICE)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
})

test('it is told when light turns dark, not when one dark theme follows another, and then hears the new colours', async () => {
  await setTheme(page, 'espresso')
  expected.push(DARK)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
  await setTheme(page, 'graphite')
  await writePty(page, first, 'a')
  expected.push(...answers('graphite', 'dark'), DEVICE)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
})

test('out of sight it is told and answered too', async () => {
  await newTerminal()
  await expect(page.locator(`[data-term-id="${first}"]`)).toBeHidden()
  await setTheme(page, 'chalk')
  await writePty(page, first, 'a')
  expected.push(LIGHT, ...answers('chalk', 'light'), DEVICE)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
})

test('a terminal with no view answers', async () => {
  const term = await page.evaluate(
    async (projectId) => (await window.pomade.pty.create({ cwd: '', tabId: 'no-view', projectId })).termId,
    fixture.projects.alpha
  )
  await writeWhenReady(page, term, run('unseen'))
  await expect.poll(() => heard(term, 'unseen')).toEqual(answers('chalk', 'light'))
  await setTheme(page, 'graphite')
  expected.push(DARK)
  await expect.poll(() => heard(term, 'unseen')).toEqual([...answers('chalk', 'light'), DARK])
  await page.evaluate((t) => window.pomade.pty.kill(t), term)
})

test('a reload of the window ends no subscription, and painting the output again answers no old question', async () => {
  await page.reload()
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  // The new view, brought in front, has painted all of it, its questions included.
  const tab = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.termId === first)!
  await page.getByTestId(`tab-${tab.id}`).click()
  await expect(page.locator(`[data-term-id="${first}"] .xterm-rows`)).toContainText('one hears')
  await setTheme(page, 'paper')
  expected.push(LIGHT)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
})

test('a program that switches the reports off gets none, and on again gets the next', async () => {
  await writePty(page, first, 'o')
  await expect.poll(() => readBuffer(page, first)).toContain('one off')
  await setTheme(page, 'graphite')
  await writePty(page, first, 'a')
  expected.push(...answers('graphite', 'dark', 'off'), DEVICE)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
  await writePty(page, first, 's')
  await expect.poll(() => readBuffer(page, first)).toContain('one on')
  await setTheme(page, 'paper')
  expected.push(LIGHT)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
})

/** `name`, run in `term` with the reports on, is killed; then the theme turns twice. `shellIsBack` waits for
 *  the shell's new prompt. */
async function expectNothingTyped(term: string, name: string, shellIsBack: () => Promise<void>): Promise<void> {
  await writePty(page, term, run(name))
  await expect.poll(async () => (await heard(term, name)).length).toBe(5)
  process.kill(await pidOf(term, name), 'SIGKILL')
  await shellIsBack()
  const before = (await readBuffer(page, term)).length

  // The first program hears both changes: by then the dead one's terminal was served as well.
  await setTheme(page, 'graphite')
  expected.push(DARK)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
  await setTheme(page, 'paper')
  expected.push(LIGHT)
  await expect.poll(() => heard(first, 'one')).toEqual(expected)
  // Typed on the same line, so anything there before it spoils the command.
  await writePty(page, term, 'echo clean-$((20+1))\r')
  await expect.poll(async () => (await readBuffer(page, term)).slice(before)).toContain('clean-21')
  expect((await readBuffer(page, term)).slice(before)).not.toMatch(/997|;[12]n/)
}

test('a program killed with the reports on leaves nothing for the shell', async () => {
  const term = await newTerminal()
  // Its own prompt, and the one after the program.
  await expectNothingTyped(term, 'outer', () => expect.poll(() => promptCount(page, term)).toBe(2))
})

test('nor for a shell run inside the shell, whose prompt says nothing to Pomade', async () => {
  const term = await newTerminal()
  await writePty(page, term, "PS1='inner\\$ ' /bin/bash --norc --noprofile\r")
  // Bash prints the `\$` of the command as `$`.
  const prompts = async (): Promise<number> => (await readBuffer(page, term)).split('inner$ ').length - 1
  const shown = (count: number) => (): Promise<void> => expect.poll(prompts).toBe(count)
  await shown(1)()
  await expectNothingTyped(term, 'inner', shown(2))
})
