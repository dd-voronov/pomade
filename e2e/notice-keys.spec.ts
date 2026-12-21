// modules: core
// T-383 e2e — a notice posted with a key (docs/HOST-API.md §4 `notices`): posted again it replaces
// itself, quietly when it says the same; `notices.withdraw` takes it back from the Notices panel, its
// toast and the count, from a frame, a backend and a command, and through the closed-Pomade queue, where
// the order of post and withdrawal decides; a key belongs to its app; over a restart an app posts its open
// keys again and each shows once. The test app's backend runs alongside → heavy project.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'
import { postNotice, withdrawNotice } from 'pomade-kit/node'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, HELLO_DIR } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { expectQuiet, quietWindow } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP_DIR = resolve(__dirname, 'fixtures/apps/backend')
const APP_ID = 'e028-test'
/** `DRAIN_DEBOUNCE_MS` of `main/notice-queue.ts`: a queue file shows this long after it lands. */
const DRAIN_MS = 100
const card = (n: number, title = `Card ${n}`) =>
  ({ title, key: `card-${n}`, action: { kind: 'openApp', route: `cards/${n}` } }) as const

let fixture: Fixture
let app: ElectronApplication
let page: Page
let backend: HostClient

const queued = () => ({ source: APP_ID, userData: fixture.userDataDir, env: {} })
const toasts = (): Locator => page.getByTestId('notice-toast')
const toastTitle = (): Locator => toasts().getByTestId('notice-toast-title')
const more = (): Locator => page.getByTestId('notice-toast-more')
const badge = (): Locator => page.getByTestId('strip-badge-notices')
const titles = (): Promise<string[]> =>
  page.evaluate(() => window.__pomadeStores.useNoticesStore.getState().notices.map((n) => n.title))

async function start(): Promise<void> {
  app = await launchApp(fixture, { POMADE_DEV_APPS: `${HELLO_DIR};${APP_DIR}` })
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await waitForSocket(fixture.userDataDir, APP_ID)
  backend = await clientAs(fixture.userDataDir, APP_ID, 'backend')
}

async function stop(): Promise<void> {
  backend?.close()
  await app?.close()
}

async function helloPanel(): Promise<Frame> {
  await page.getByTestId('strip-app-hello-panel').click()
  return connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
}

/** No notice listed, no toast, and the Notices panel not in front (it would read what arrives). */
async function empty(): Promise<void> {
  await page.getByTestId('strip-files').click()
  await page.evaluate(() => window.__pomadeStores.useNoticesStore.getState().clear())
  await expect(toasts()).toHaveCount(0)
  await expect(badge()).toHaveCount(0)
}

test.describe('T-383 notices with a key', () => {
  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    // Pomade is closed.
    await postNotice(card(1), queued())
    await withdrawNotice({ key: 'card-1' }, queued())
    await withdrawNotice({ key: 'card-2' }, queued())
    await postNotice(card(2), queued())
    await postNotice({ title: 'No key' }, queued())
    await start()
  })

  test.afterAll(async () => {
    await stop()
    await fixture?.cleanup()
  })

  test('queued while Pomade was closed: posted then withdrawn is never shown; withdrawn then posted is', async () => {
    await expect.poll(titles).toEqual(['Card 2', 'No key'])
    await expect(badge()).toHaveText('2')
    expect(await fs.readdir(join(fixture.userDataDir, 'notices', 'queue'))).toEqual([])
  })

  test('a frame posts a key twice: one notice, still read, no second toast; withdrawing it clears row, toast and count', async () => {
    await empty()
    const panel = await helloPanel()
    await callIn(panel, 'notices.post', card(7))
    await expect(toastTitle()).toHaveText('Card 7')
    await expect(badge()).toHaveText('1')
    await callIn(panel, 'notices.post', card(7))
    expect(await titles()).toEqual(['Card 7'])
    await expect(more()).toHaveCount(0)
    await expect(badge()).toHaveText('1')

    // Read, and its toast gone: the same words again change neither.
    await page.getByTestId('notice-toast-dismiss').click()
    await page.getByTestId('strip-notices').click()
    await expect(badge()).toHaveCount(0)
    await page.getByTestId('strip-files').click()
    await callIn(panel, 'notices.post', card(7))
    await expect(toasts()).toHaveCount(0)
    await expect(badge()).toHaveCount(0)

    // Other words are news: unread, on top, with a toast.
    await callIn(panel, 'notices.post', { title: 'Later news' })
    await callIn(panel, 'notices.post', card(7, 'Card 7, asked again'))
    expect(await titles()).toEqual(['Later news', 'Card 7, asked again'])
    await expect(toastTitle()).toHaveText('Card 7, asked again')
    await expect(badge()).toHaveText('2')

    expect(await callIn(panel, 'notices.withdraw', { key: 'card-7' })).toEqual({ ok: true, value: {} })
    await expect(badge()).toHaveText('1')
    await expect(toastTitle()).toHaveText('Later news')
    await page.getByTestId('strip-notices').click()
    await expect(page.getByTestId('notice-row-title')).toHaveText(['Later news'])
    expect(await callIn(panel, 'notices.withdraw', { key: 'never-posted' })).toEqual({ ok: true, value: {} })
  })

  test('a burst’s toast counts down with each withdrawal and leaves with the last', async () => {
    await empty()
    for (const n of [1, 2, 3]) await backend.notices.post(card(n))
    await expect(more()).toHaveText('2 more from E-028 test app')
    await saveShot(SHOTS, page, '01-burst')
    await backend.notices.withdraw({ key: 'card-1' })
    await expect(toastTitle()).toHaveText('Card 3')
    await expect(more()).toHaveText('1 more from E-028 test app')
    await backend.notices.withdraw({ key: 'card-3' })
    await expect(toastTitle()).toHaveText('Card 2')
    await expect(more()).toHaveCount(0)
    await expect(badge()).toHaveText('1')
    await saveShot(SHOTS, page, '02-withdrawn')
    await backend.notices.withdraw({ key: 'card-2' })
    await expect(toasts()).toHaveCount(0)
    await expect(badge()).toHaveCount(0)
    expect(await titles()).toEqual([])
  })

  test('a key belongs to its app: another app’s same key is another notice', async () => {
    await empty()
    const panel = await helloPanel()
    await backend.notices.post(card(5, 'From the backend'))
    await callIn(panel, 'notices.post', card(5, 'From Hello'))
    expect(await titles()).toEqual(['From the backend', 'From Hello'])
    // A `source` in the params names nobody else.
    await callIn(panel, 'notices.withdraw', { key: 'card-5', source: APP_ID })
    expect(await titles()).toEqual(['From the backend'])
    await callIn(panel, 'notices.withdraw', { key: 'card-5', source: APP_ID })
    expect(await titles()).toEqual(['From the backend'])
    // The app's command reaches its backend's notice: one app, one set of keys.
    const command = await clientAs(fixture.userDataDir, APP_ID, 'command')
    await command.notices.withdraw({ key: 'card-5' })
    command.close()
    expect(await titles()).toEqual([])
  })

  test('a muted app: withdrawing takes its grey count down', async () => {
    await empty()
    const mute = (on: boolean): Promise<void> =>
      page.evaluate(
        ([id, m]) => window.__pomadeStores.useAppSettingsStore.getState().setNoticeSourceMuted(id as string, m as boolean),
        [APP_ID, on] as const
      )
    await mute(true)
    await backend.notices.post(card(1))
    await backend.notices.post(card(2))
    await expect(badge()).toHaveText('2')
    await expect(badge()).toHaveAttribute('data-quiet', 'true')
    await backend.notices.withdraw({ key: 'card-1' })
    await expect(badge()).toHaveText('1')
    await expect(badge()).toHaveAttribute('data-quiet', 'true')
    await expect(toasts()).toHaveCount(0)
    await mute(false)
  })

  test('a notice the user deleted counts as new when it is posted again', async () => {
    await empty()
    await backend.notices.post(card(1))
    await page.getByTestId('strip-notices').click()
    await page.getByTestId('notices-clear').click()
    await page.getByTestId('strip-files').click()
    await expect(toasts()).toHaveCount(0)
    await backend.notices.post(card(1))
    await expect(toastTitle()).toHaveText('Card 1')
    await expect(badge()).toHaveText('1')
  })

  test('a withdrawal over the socket overtakes no post still in the queue', async () => {
    await empty()
    await postNotice(card(9), queued())
    await backend.notices.withdraw({ key: 'card-9' })
    await expectQuiet(async () => {
      expect(await titles()).toEqual([])
    }, quietWindow(DRAIN_MS, 4))
  })

  test('refusals: a key that is no string of 1 to 200 characters', async () => {
    const panel = await helloPanel()
    const code = async (method: string, params: unknown): Promise<string | undefined> => (await callIn(panel, method, params)).error?.code
    for (const key of ['', 7, null, 'k'.repeat(201)]) {
      expect(await code('notices.post', { title: 'x', key })).toBe('invalid-params')
      expect(await code('notices.withdraw', { key })).toBe('invalid-params')
    }
    expect(await code('notices.withdraw', undefined)).toBe('invalid-params')
  })

  test('over a restart: the app posts its open keys again, and each shows once', async () => {
    await empty()
    await backend.notices.post(card(1))
    await backend.notices.post(card(2))
    await stop()
    // The backend asks one of them again while Pomade is away; on the next start it posts all it has open.
    await postNotice(card(2), queued())
    await start()
    await backend.notices.post(card(1))
    await backend.notices.post(card(2))
    expect((await titles()).sort()).toEqual(['Card 1', 'Card 2'])
    await expect(badge()).toHaveText('2')
  })
})
