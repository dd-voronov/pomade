// modules: terminal, tabs, core
// T-447 e2e — programs in an attached terminal hear about the theme from the keeper that holds it, once each,
// whether a tab shows the terminal or not; Pomade's tab adds no answer of its own. The keeper is pomade-kit's
// library for the app `attach-theme`, and the spec is that app's backend: it hears each theme from Pomade and
// tells the keeper (`followTerminalTheme`, `setTheme`). The program is the one of terminal-theme-reports.spec.ts (fixtures/theme-listener.mjs).
// Everything the keeper starts is killed in teardown.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { followTerminalTheme, type KeeperClient } from 'pomade-kit/node'
import type { TerminalTheme } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'
import { terminalThemeOf } from 'pomade-kit/terminal-theme'

import { themeDef, themeTokens, type ThemeId } from '../src/shared/themes'
import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { startTestKeeper, type TestKeeper } from './fixtures/keeper'
import { setTheme } from './fixtures/settings'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tabsOf } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const HELLO_DIR = resolve(__dirname, 'fixtures/apps/hello')
const LISTENER = resolve(__dirname, 'fixtures/theme-listener.mjs')
const APP = 'attach-theme'
const SESSION = 'agent'

let fixture: Fixture
let app: ElectronApplication | null = null
let page: Page
let appsRoot: string
let keeper: TestKeeper
let owner: KeeperClient
let host: HostClient
let alpha: string

const terminalTheme = (id: ThemeId): TerminalTheme => present(terminalThemeOf({ base: themeDef(id).base, tokens: themeTokens(id) }), `the terminal colours of ${id}`)

/** The themes the keeper took, by their background. */
const told: string[] = []

/** Pomade changes its theme, and the app has told its keeper. */
async function turnTo(id: ThemeId): Promise<void> {
  const before = told.length
  await setTheme(page, id)
  await expect.poll(() => told.slice(before)).toEqual([terminalTheme(id).colours[1]])
}

/** All answers to one round of questions, in order. */
function answers(id: ThemeId): string[] {
  const { base, colours } = terminalTheme(id)
  const colour = (hex: string): string => `rgb:${[1, 3, 5].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')}`
  return [`^]10;${colour(colours[0])}^\\`, `^]11;${colour(colours[1])}^\\`, base === 'dark' ? DARK : LIGHT, '^[?2031;1$y', '^[?1;2c']
}
const DARK = '^[?997;1n'
const LIGHT = '^[?997;2n'

async function openTab(): Promise<string> {
  await host.tabs.openAttached({ session: { app: APP, session: SESSION }, projectId: alpha })
  let id: string | undefined
  await expect.poll(async () => (id = (await tabsOf(page, alpha)).find((t) => t.kind === 'attached')?.id)).toBeDefined()
  await expect(page.getByTestId(`attached-status-${id}`)).toHaveText('Running')
  return id!
}

/** All the program has heard, as the tab shows it. */
async function heard(tab: string): Promise<string[]> {
  const text = await page.evaluate((id) => window.__pomadeAttachedBuffer?.[id]?.() ?? '', tab)
  return [...text.matchAll(/^agent hears (.*)\.$/gm)].map((m) => m[1]!)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  appsRoot = await tempDir('pomade-attach-theme-')
  const dir = join(appsRoot, APP)
  await fs.cp(HELLO_DIR, dir, { recursive: true })
  const manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  delete manifest.shortcuts
  const patch = { id: APP, name: 'Attach theme', capabilities: ['tabs.open'], events: { subscribe: ['theme.changed'] }, backend: { entry: 'backend/main.mjs', mode: 'with-pomade' } }
  await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, ...patch }))
  await fs.mkdir(join(dir, 'backend'), { recursive: true })
  await fs.writeFile(join(dir, 'backend/main.mjs'), 'setInterval(() => {}, 60000)\n')

  // The program starts, asks and is answered before Pomade runs.
  keeper = await startTestKeeper(fixture.userDataDir, APP)
  owner = await keeper.owner()
  await owner.setTheme(terminalTheme('diamond-light'))
  await owner.spawn({ id: SESSION, title: 'Agent', argv: [process.execPath, LISTENER, SESSION], cwd: fixture.workspaceRoot, cols: 100, rows: 30 })

  app = await launchApp(fixture, { POMADE_DEV_APPS: dir })
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await waitForSocket(fixture.userDataDir, APP)
  host = await clientAs(fixture.userDataDir, APP, 'backend')
  await followTerminalTheme(host, (now) => void owner.setTheme(now).then((took) => took && told.push(now.colours[1])))
  await page.getByTestId(`project-${alpha}`).click()
})

test.afterAll(async () => {
  host?.close()
  await app?.close()
  keeper?.stop()
  await fixture?.cleanup()
  if (appsRoot) await fs.rm(appsRoot, { recursive: true, force: true })
})

test('a program in an attached terminal is answered once, and told once when light turns dark', async () => {
  const tab = await openTab()
  const expected = answers('diamond-light')
  await expect.poll(() => heard(tab)).toEqual(expected)

  await turnTo('graphite')
  expected.push(DARK)
  await expect.poll(() => heard(tab)).toEqual(expected)
  // Asked with the tab open: the tab's own terminal sees the questions too.
  owner.input(SESSION, 'a')
  expected.push(...answers('graphite'))
  await expect.poll(() => heard(tab)).toEqual(expected)

  // Nobody shows the terminal: told all the same.
  await page.getByTestId(`close-${tab}`).click()
  await expect.poll(async () => (await owner.list())[0]?.clients).toBe(0)
  await turnTo('paper')
  expected.push(LIGHT)

  // The tab draws the earlier questions again; nobody answers them again.
  const again = await openTab()
  await expect.poll(() => heard(again)).toEqual(expected)
  await turnTo('espresso')
  expected.push(DARK)
  await expect.poll(() => heard(again)).toEqual(expected)
})
