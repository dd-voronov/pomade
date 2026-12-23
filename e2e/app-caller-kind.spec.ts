// modules: core
// T-413 e2e — an app learns what kind of client calls it (docs/HOST-API.md §4 `apps`): one method
// called from a frame, a command, a backend and Pomade itself arrives with four kinds. The kind comes
// from the connection: a client that names another in its call or its hello gets nowhere. Backends are
// long-lived child processes → heavy project.

import { promises as fs } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'
import { HOST_API_VERSION, ROSTER_APP_ID, ROSTER_METHOD } from 'pomade-kit/protocol'

import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { buildLifeApp, LifeBackend } from './fixtures/life-app'
import { appKeyOf, clientAs, socketPathOf, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

test.describe('T-413 the kind of client that calls', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tmp: string
  let frame: Frame
  let command: HostClient
  let platform: HostClient
  /** Serves the method Pomade itself calls, for the agent roster. */
  let served: LifeBackend
  let caller: LifeBackend

  /** The kinds the served app has noted for calls of `from`, repeats left out. */
  const kinds = async (from: string): Promise<unknown[]> => [
    ...new Set((await served.lines('caller')).filter((l) => l.from === from).map((l) => l.client))
  ]

  /** Say each message over a bare socket, the next one after an answer; every line Pomade sent back. */
  const raw = async (...messages: Record<string, unknown>[]): Promise<Record<string, unknown>[]> => {
    const socket = createConnection(socketPathOf(fixture.userDataDir))
    const lines: Record<string, unknown>[] = []
    const input = createInterface({ input: socket })[Symbol.asyncIterator]()
    for (const message of messages) {
      socket.write(`${JSON.stringify({ channel: 'pomade', ...message })}\n`)
      const answer = await input.next()
      if (answer.done) break
      lines.push(JSON.parse(answer.value) as Record<string, unknown>)
    }
    socket.destroy()
    return lines
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-kind-')
    const servedDir = await buildLifeApp(join(tmp, 'served'), ROSTER_APP_ID, { serves: [ROSTER_METHOD] })
    const callerDir = await buildLifeApp(join(tmp, 'caller'), 'caller-life', { calls: [ROSTER_APP_ID] })
    const helloDir = join(tmp, 'hello')
    await fs.cp(HELLO_DIR, helloDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(helloDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(helloDir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: 'hello-kind', name: 'Hello kind', strip: [], shortcuts: [], api: ['echo'], calls: [ROSTER_APP_ID] })
    )
    served = new LifeBackend(fixture.userDataDir, ROSTER_APP_ID)
    caller = new LifeBackend(fixture.userDataDir, 'caller-life')
    app = await launchApp(fixture, { POMADE_DEV_APPS: `${servedDir};${callerDir};${helloDir}` })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await served.connected()
    await caller.connected()
    await waitForSocket(fixture.userDataDir, 'caller-life')
    platform = await clientAs(fixture.userDataDir, 'pomade')
    command = await clientAs(fixture.userDataDir, 'caller-life')
    await openHelloFromMenu(page, 'hello-kind')
    frame = await connectedFrame(page.getByTestId('app-frame-hello-kind'))
  })

  test.afterAll(async () => {
    command?.close()
    platform?.close()
    await app?.close()
    await served?.kill()
    await caller?.kill()
    await fixture?.cleanup()
    await fs.rm(tmp, { recursive: true, force: true })
  })

  test('the same method from a frame, a command, a backend and Pomade: four kinds', async () => {
    expect(await callIn(frame, 'apps.call', { app: ROSTER_APP_ID, method: ROSTER_METHOD })).toMatchObject({ ok: true })
    expect(await kinds('hello-kind')).toEqual(['frame'])
    await command.apps.call(ROSTER_APP_ID, ROSTER_METHOD)
    expect(await kinds('caller-life')).toEqual(['command'])
    await caller.run(platform, 'apps.call', ROSTER_APP_ID, ROSTER_METHOD)
    expect(await kinds('caller-life')).toEqual(['command', 'backend'])
    await page.evaluate(() => window.pomade.agents.roster())
    await expect.poll(() => kinds('pomade')).toEqual(['pomade'])
    // One of Pomade's own commands is a command.
    await platform.apps.call(ROSTER_APP_ID, ROSTER_METHOD)
    expect(await kinds('pomade')).toEqual(['pomade', 'command'])
  })

  test('a frame that serves its app hears it too', async () => {
    await expect(callIn(frame, 'api.serve')).resolves.toMatchObject({ ok: true })
    await platform.apps.call('hello-kind', 'echo', {})
    expect(await frame.evaluate(() => window.__hello!.requests.map((r) => r.client))).toEqual(['command'])
  })

  test('a kind the caller gives itself is dropped; a socket client is never let in as a frame', async () => {
    const said = { app: ROSTER_APP_ID, method: 'who', client: 'pomade', from: 'pomade' }
    expect(await callIn(frame, 'apps.call', said)).toMatchObject({ ok: true, value: { from: 'hello-kind', client: 'frame' } })
    const key = await appKeyOf(fixture.userDataDir, 'caller-life')
    for (const role of ['frame', 'pomade']) {
      const answer = await raw({ type: 'hello', hostApi: HOST_API_VERSION, client: { appId: 'caller-life', key, role } })
      expect(answer.at(-1)).toMatchObject({ type: 'reject', reason: 'unauthorized' })
    }
    // Welcomed as a command, whatever else it says in its hello and its call.
    const lines = await raw(
      { type: 'hello', hostApi: HOST_API_VERSION, surface: 'frame', client: { appId: 'caller-life', key, role: 'command', surface: 'frame', kind: 'frame' } },
      { type: 'call', id: 'c1', method: 'apps.call', client: 'frame', params: { ...said, client: 'frame' } }
    )
    expect(lines.at(-1)).toMatchObject({ type: 'result', id: 'c1', ok: true, value: { from: 'caller-life', client: 'command' } })
  })
})
