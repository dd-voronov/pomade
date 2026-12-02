// modules: core
// T-332 e2e — a command's notice belongs to the project of the terminal tab it runs in
// (docs/HOST-API.md §2 "Commands", PLATFORM rule 9). A command names its tab in its socket `hello`
// (`client.tabId`, `client.projectId` — from `POMADE_TAB_ID` / `POMADE_PROJECT_ID`) and in a notice
// it queues while Pomade is closed (`tabId`, `projectId`). The spec speaks the socket protocol
// directly, as a command would: the project that holds the tab now wins; a tab Pomade does not
// hold falls back to the named project; no tab, a backend, or a tab that is not a terminal — the
// Workspace project. With T-337, where a click on such a notice's toast lands: the front project's
// notice runs its terminal action there; the Workspace's shows the Notices panel, no switch. Real
// terminal tabs (zsh) → heavy project.

import { promises as fs } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { CHANNEL, NOTICE_QUEUE_DIR, queuedNoticeFileName } from 'pomade-kit/protocol'

import { firstAppWindow, launchApp } from './fixtures/app'
import { activeProjectOf, tabsOf } from './fixtures/hello-app'
import { appKeyOf, socketPathOf, waitForSocket } from './fixtures/socket-client'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP_DIR = resolve(__dirname, 'fixtures/apps/backend')
const APP_ID = 'e028-test'

interface Identity {
  appId: string
  role: 'command' | 'backend'
  tabId?: string
  projectId?: string
}

/** Connect as `who` (its tab in the hello, if any), post one notice, and close. */
async function postAs(userDataDir: string, who: Identity, params: Record<string, unknown>): Promise<unknown> {
  const key = await appKeyOf(userDataDir, who.appId)
  const { tabId, projectId, ...identity } = who
  const client = { ...identity, key, ...(tabId !== undefined ? { tabId } : {}), ...(projectId !== undefined ? { projectId } : {}) }
  return new Promise((done, fail) => {
    const s = createConnection(socketPathOf(userDataDir))
    let buf = ''
    s.setEncoding('utf8')
    s.on('data', (chunk: string) => {
      buf += chunk
      for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
        const msg = JSON.parse(buf.slice(0, nl)) as { type: string }
        buf = buf.slice(nl + 1)
        if (msg.type === 'welcome') s.write(`${JSON.stringify({ channel: CHANNEL, type: 'call', id: 'n1', method: 'notices.post', params })}\n`)
        else if (msg.type === 'result' || msg.type === 'reject') {
          s.destroy()
          done(msg)
        }
      }
    })
    s.on('error', fail)
    s.on('connect', () => s.write(`${JSON.stringify({ channel: CHANNEL, type: 'hello', hostApi: 0, client })}\n`))
  })
}

/** Queue a notice as a command would while Pomade is closed, with its tab. */
async function queueAs(userDataDir: string, notice: Record<string, unknown>): Promise<void> {
  const dir = join(userDataDir, NOTICE_QUEUE_DIR)
  await fs.mkdir(dir, { recursive: true })
  const name = queuedNoticeFileName(new Date(), 'T-332')
  await fs.writeFile(join(dir, `.${name}`), JSON.stringify({ postedAt: new Date().toISOString(), ...notice }))
  await fs.rename(join(dir, `.${name}`), join(dir, name))
}

test.describe('T-332 a command posts its terminal tab project’s notice', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alphaTerminal: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture, { POMADE_DEV_APPS: APP_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    await showProject(fixture.projects.alpha)
    await page.getByTestId('tab-add').click()
    await page.getByTestId('tab-add-terminal').click()
    await expect.poll(async () => (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'terminal')).toHaveLength(1)
    alphaTerminal = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.kind === 'terminal')!.id
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  async function showProject(id: string): Promise<void> {
    await page.getByTestId(`project-${id}`).click()
    await expect.poll(() => activeProjectOf(page)).toBe(id)
  }

  async function clearToasts(): Promise<void> {
    const dismiss = page.getByTestId('notice-toast-dismiss')
    while ((await dismiss.count()) > 0) await dismiss.first().click()
  }

  /** The project name on the toast of `title`. */
  function toastProject(title: string): Locator {
    return page.getByTestId('notice-toast').filter({ hasText: title }).getByTestId('notice-toast-project')
  }

  test("an app's command in alpha's terminal tab posts alpha's notice — its toast and its row name Alpha", async () => {
    await showProject(fixture.projects.beta)
    const r = await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', tabId: alphaTerminal, projectId: fixture.projects.alpha }, { title: 'Report ready' })
    expect(r).toMatchObject({ type: 'result', ok: true })
    await expect(toastProject('Report ready')).toHaveText('Alpha')
    await clearToasts()
    await page.getByTestId('strip-notices').click()
    await expect(page.getByTestId('notice-row').filter({ hasText: 'Report ready' }).getByTestId('notice-row-project')).toHaveText('Alpha')
  })

  test("a platform command in alpha's terminal tab posts alpha's notice too", async () => {
    await postAs(fixture.userDataDir, { appId: 'pomade', role: 'command', tabId: alphaTerminal, projectId: fixture.projects.alpha }, { title: 'Push failed', source: 'pomade-git' })
    await expect(toastProject('Push failed')).toHaveText('Alpha')
    await clearToasts()
  })

  test('the same command from outside a Pomade terminal tab, or as a backend, posts a Workspace notice', async () => {
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command' }, { title: 'From Terminal.app' })
    await expect(toastProject('From Terminal.app')).toHaveText('Workspace')
    // Only Pomade's pty names a tab, and a backend's env never carries one: a backend's tab is ignored.
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'backend', tabId: alphaTerminal, projectId: fixture.projects.alpha }, { title: 'From a backend' })
    await expect(toastProject('From a backend')).toHaveText('Workspace')
    // A project without a tab is no terminal tab.
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', projectId: fixture.projects.alpha }, { title: 'Project only' })
    await expect(toastProject('Project only')).toHaveText('Workspace')
    await clearToasts()
  })

  test('a tab that is not a terminal is ignored → Workspace; a tab Pomade does not hold falls back to its project, if it exists', async () => {
    await showProject(fixture.projects.alpha)
    await page.getByTestId('tree-node-Projects/alpha/README.md').click()
    await expect.poll(async () => (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'doc')).toHaveLength(1)
    const doc = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.kind === 'doc')!.id
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', tabId: doc, projectId: fixture.projects.alpha }, { title: 'From a doc tab' })
    await expect(toastProject('From a doc tab')).toHaveText('Workspace')
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', tabId: 'closed-tab', projectId: fixture.projects.beta }, { title: 'Tab closed since' })
    await expect(toastProject('Tab closed since')).toHaveText('Beta')
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', tabId: 'closed-tab', projectId: 'removed-project' }, { title: 'Project removed since' })
    await expect(toastProject('Project removed since')).toHaveText('Workspace')
    await clearToasts()
  })

  test('a tab dragged to beta posts beta’s notice, whatever project it was opened in', async () => {
    await page.evaluate(
      ({ from, tab, to }) => window.__pomadeStores.useTabsStore.getState().moveTabToProject(from, tab, to),
      { from: fixture.projects.alpha, tab: alphaTerminal, to: fixture.projects.beta }
    )
    await expect.poll(async () => (await tabsOf(page, fixture.projects.beta)).some((t) => t.id === alphaTerminal)).toBe(true)
    await postAs(fixture.userDataDir, { appId: APP_ID, role: 'command', tabId: alphaTerminal, projectId: fixture.projects.alpha }, { title: 'After the drag' })
    await expect(toastProject('After the drag')).toHaveText('Beta')
    await page.evaluate(
      ({ from, tab, to }) => window.__pomadeStores.useTabsStore.getState().moveTabToProject(from, tab, to),
      { from: fixture.projects.beta, tab: alphaTerminal, to: fixture.projects.alpha }
    )
    await expect.poll(async () => (await tabsOf(page, fixture.projects.alpha)).some((t) => t.id === alphaTerminal)).toBe(true)
    await clearToasts()
  })

  // T-337 — where a click on such a notice lands.
  const terminalsIn = async (projectId: string): Promise<number> =>
    (await tabsOf(page, projectId)).filter((t) => t.kind === 'terminal').length

  test("T-337: in alpha, a Workspace notice's toast opens the Notices panel in alpha, no terminal; its row opens the terminal in the Workspace project", async () => {
    await showProject(fixture.projects.alpha)
    const before = { alpha: await terminalsIn(fixture.projects.alpha), workspace: await terminalsIn('__workspace__') }
    await postAs(fixture.userDataDir, { appId: 'pomade', role: 'command' }, { title: 'Sync stopped', action: { kind: 'openTerminal', cwd: 'Projects/beta' } })
    await expect(toastProject('Sync stopped')).toHaveText('Workspace')
    await page.getByTestId('notice-toast').filter({ hasText: 'Sync stopped' }).getByTestId('notice-toast-open').click()
    await expect(page.getByTestId('notices-panel')).toBeVisible()
    expect(await activeProjectOf(page)).toBe(fixture.projects.alpha)
    expect(await terminalsIn(fixture.projects.alpha)).toBe(before.alpha)
    expect(await terminalsIn('__workspace__')).toBe(before.workspace)
    await page.getByTestId('notice-row').filter({ hasText: 'Sync stopped' }).click()
    await expect.poll(() => activeProjectOf(page)).toBe('__workspace__')
    await expect.poll(() => terminalsIn('__workspace__')).toBe(before.workspace + 1)
    expect(await terminalsIn(fixture.projects.alpha)).toBe(before.alpha)
  })

  test("T-337: in alpha, alpha's notice — a command in alpha's terminal tab — opens its terminal in alpha from the toast", async () => {
    await showProject(fixture.projects.alpha)
    const before = await terminalsIn(fixture.projects.alpha)
    await postAs(
      fixture.userDataDir,
      { appId: 'pomade', role: 'command', tabId: alphaTerminal, projectId: fixture.projects.alpha },
      { title: 'Tests failed', action: { kind: 'openTerminal', cwd: 'Projects/alpha' } }
    )
    await expect(toastProject('Tests failed')).toHaveText('Alpha')
    await page.getByTestId('notice-toast').filter({ hasText: 'Tests failed' }).getByTestId('notice-toast-open').click()
    await expect(page.getByTestId('notice-toast').filter({ hasText: 'Tests failed' })).toHaveCount(0)
    await expect.poll(() => terminalsIn(fixture.projects.alpha)).toBe(before + 1)
    expect(await activeProjectOf(page)).toBe(fixture.projects.alpha)
  })

  test("a notice queued while Pomade runs, from alpha's terminal tab, is alpha's", async () => {
    await queueAs(fixture.userDataDir, { source: APP_ID, title: 'Queued while running', tabId: alphaTerminal, projectId: fixture.projects.alpha })
    await expect(toastProject('Queued while running')).toHaveText('Alpha')
    await queueAs(fixture.userDataDir, { source: APP_ID, title: 'Queued, no tab' })
    await expect(toastProject('Queued, no tab')).toHaveText('Workspace')
    await clearToasts()
  })

  test("a notice queued while Pomade was closed, from alpha's terminal tab, is alpha's on the next start", async () => {
    await showProject(fixture.projects.beta)
    await app.close()
    await queueAs(fixture.userDataDir, { source: APP_ID, title: 'Queued while closed', tabId: alphaTerminal, projectId: fixture.projects.alpha })
    app = await launchApp(fixture, { POMADE_DEV_APPS: APP_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(toastProject('Queued while closed')).toHaveText('Alpha')
  })
})
