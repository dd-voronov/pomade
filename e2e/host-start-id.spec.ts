// modules: core
// T-288 e2e — this Pomade start, over the Host API socket (docs/HOST-API.md §3 "Socket", §4 `host`,
// `events`): `host.info().startId` and `pomade.ready`'s payload name the launch — the same id for
// every connection and reconnect within it, a new one at the next launch — and `project.list`
// asked before `pomade.ready` waits for the workspace's projects instead of answering a partial
// list. The client is the spec process, as a command of a copy of the hello fixture app (no
// process of its own).

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { HELLO_DIR } from './fixtures/hello-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP_ID = 'start-id-test'
/** How late the window's workspace load answers at the first launch: room to ask before ready. */
const LOAD_DELAY_MS = 3000

test.describe('T-288 a Pomade start id; project.list complete when answered', () => {
  // The tests chain: one launch, its client, its start id, then the next launch.
  test.describe.configure({ mode: 'serial' })

  let fixture: Fixture
  let appDir: string
  let eventLog: string
  let app: ElectronApplication | undefined
  const clients: HostClient[] = []

  async function readyIds(): Promise<string[]> {
    const text = await fs.readFile(eventLog, 'utf8').catch(() => '')
    return text
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { name: string; payload: { startId?: string } })
      .filter((e) => e.name === 'pomade.ready')
      .map((e) => e.payload.startId ?? '(none)')
  }

  async function connect(): Promise<HostClient> {
    const host = await clientAs(fixture.userDataDir, APP_ID, 'command')
    clients.push(host)
    return host
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    appDir = await tempDir('pomade-start-id-app-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    // A command makes the socket identity valid; Pomade never runs it here.
    await fs.mkdir(join(appDir, 'cli'))
    await fs.writeFile(join(appDir, 'cli', 'main.mjs'), '')
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        id: APP_ID,
        name: 'Start id test',
        strip: [],
        shortcuts: [],
        events: {},
        commands: [{ name: APP_ID, entry: 'cli/main.mjs', title: 'Start id test' }]
      })
    )
    eventLog = join(fixture.userDataDir, 'start-id-events.jsonl')
  })

  test.afterAll(async () => {
    for (const c of clients) c.close()
    await app?.close()
    await fixture?.cleanup()
    await fs.rm(appDir, { recursive: true, force: true })
  })

  let firstStart = ''

  test('project.list asked before Pomade is ready answers every project', async () => {
    app = await launchApp(fixture, {
      POMADE_DEV_APPS: appDir,
      POMADE_TEST_EVENT_LOG: eventLog,
      POMADE_TEST_WORKSPACE_LOAD_DELAY_MS: String(LOAD_DELAY_MS)
    })
    await waitForSocket(fixture.userDataDir, APP_ID)
    const host = await connect()
    expect(await readyIds()).toEqual([])
    const list = await host.project.list()
    expect(list.projects.map((p) => p.name)).toEqual(['Alpha', 'Beta'])
    await expect.poll(readyIds).toHaveLength(1)
  })

  test('the start id: in pomade.ready and host.info, the same over a reconnect', async () => {
    const first = await clients[0].info()
    firstStart = first.startId
    expect(firstStart).toMatch(/^[0-9a-f-]{36}$/)
    expect(await readyIds()).toEqual([firstStart])
    clients.shift()?.close()
    const again = await connect()
    expect((await again.info()).startId).toBe(firstStart)
  })

  test('the next launch has a new start id', async () => {
    for (const c of clients.splice(0)) c.close()
    await app?.close()
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir, POMADE_TEST_EVENT_LOG: eventLog })
    const page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    const host = await connect()
    const second = (await host.info()).startId
    expect(second).not.toBe(firstStart)
    await expect.poll(readyIds).toEqual([firstStart, second])
  })
})
