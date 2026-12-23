// modules: core
// T-412 e2e — the Mac stays awake while an app's agents work (docs/HOST-API.md §4 `power`): one hold
// on macOS stands for every app's, and ends with the last one — released, or its backend gone; a hold
// macOS refuses is an error to the app; `power.sleep` and `power.wake` reach a backend that subscribes.
// Under test the hold is a line in a file (POMADE_TEST_POWER_LOG): this Mac is never held. Long-lived
// child processes → heavy project.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { buildLifeApp, LifeBackend } from './fixtures/life-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const QUIZ = 'quiz-life'
const NOTES = 'notes-life'

test.describe('T-412 power', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let tmp: string
  let log: string
  let app: ElectronApplication | null = null
  let page: Page
  let platform: HostClient
  let quiz: LifeBackend
  let notes: LifeBackend

  /** What macOS was asked, in order. */
  const asked = async (): Promise<string[]> => (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean)

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-power-')
    log = join(tmp, 'power.log')
    const dirs = [
      await buildLifeApp(join(tmp, QUIZ), QUIZ, { subscribe: ['power.sleep', 'power.wake'] }),
      await buildLifeApp(join(tmp, NOTES), NOTES)
    ]
    quiz = new LifeBackend(fixture.userDataDir, QUIZ)
    notes = new LifeBackend(fixture.userDataDir, NOTES)
    app = await launchApp(fixture, { POMADE_DEV_APPS: dirs.join(';'), POMADE_TEST_POWER_LOG: log })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, NOTES)
    platform = await clientAs(fixture.userDataDir, 'pomade')
    await quiz.connected()
    await notes.connected()
  })

  test.afterAll(async () => {
    platform?.close()
    await app?.close().catch(() => undefined)
    await quiz?.kill()
    await notes?.kill()
    await fixture?.cleanup()
    await fs.rm(tmp, { recursive: true, force: true })
  })

  test('power.release answers a backend that holds nothing', async () => {
    await quiz.run(platform, 'power.release')
    expect(await asked()).toEqual([])
  })

  test('a hold macOS refuses is io-error, and may be tried again', async () => {
    await fs.writeFile(`${log}.refuse`, '')
    await expect(quiz.run(platform, 'power.hold', { reason: 'Two agents at work' })).rejects.toThrow('io-error')
    await fs.rm(`${log}.refuse`)
    expect(await asked()).toEqual([])
  })

  test('two apps hold, one releases, the other\'s backend is killed: the Mac may sleep only after the second', async () => {
    await quiz.run(platform, 'power.hold', { reason: 'Two agents at work' })
    await notes.run(platform, 'power.hold', { reason: 'Sorting' })
    await quiz.run(platform, 'power.hold', { reason: 'One agent at work' })
    await quiz.run(platform, 'power.release')
    expect(await asked()).toEqual(['hold'])
    const pid = await notes.connected()
    process.kill(pid, 'SIGKILL')
    await expect.poll(asked).toEqual(['hold', 'release'])
    // The backend started again holds nothing by itself.
    await notes.connected(pid)
    expect(await asked()).toEqual(['hold', 'release'])
  })

  test('a frame and a command cannot hold the Mac; a bad reason is refused', async () => {
    const command = await clientAs(fixture.userDataDir, QUIZ, 'command')
    await expect(command.power.hold({ reason: 'Work' })).rejects.toMatchObject({ code: 'capability-denied' })
    await expect(command.power.release()).rejects.toMatchObject({ code: 'capability-denied' })
    command.close()
    await expect(quiz.run(platform, 'power.hold', { reason: ' ' })).rejects.toThrow('invalid-params')
    expect(await asked()).toEqual(['hold', 'release'])
  })

  test('the backend hears the Mac go to sleep and wake', async () => {
    await app!.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('suspend')
      powerMonitor.emit('unlock-screen')
      powerMonitor.emit('resume')
    })
    await expect
      .poll(async () => (await quiz.lines('event')).map((l) => [l.name, l.payload]))
      .toEqual([['power.sleep', {}], ['power.wake', {}]])
    expect(await notes.lines('event')).toEqual([])
  })

  test('Pomade quits: the hold goes with it', async () => {
    await quiz.run(platform, 'power.hold', { reason: 'Two agents at work' })
    platform.close()
    await app!.close()
    app = null
    expect(await asked()).toEqual(['hold', 'release', 'hold', 'release'])
  })
})
