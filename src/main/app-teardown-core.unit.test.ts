import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { keeperAppIds, orphanLabels, readLoginItemsRecord, stopKeeper, writeLoginItemsRecord } from './app-teardown-core'

const DEV = 'io.github.dd-voronov.pomade-dev.app.'
const STABLE = 'io.github.dd-voronov.pomade.app.'
const TEST = 'io.github.dd-voronov.pomade.test.ab12.'

describe('the orphan sweep', () => {
  it('takes only labels under the own prefix whose app is gone', () => {
    const labels = [`${DEV}hello`, `${DEV}runner`, `${DEV}gone`, `${DEV}gone`]
    expect(orphanLabels(labels, DEV, new Set(['hello', 'runner']))).toEqual([`${DEV}gone`])
  })

  it('leaves every job under another prefix alone, the same app id included', () => {
    const labels = [`${STABLE}gone`, `${TEST}gone`, `${DEV}gone`, 'com.example.agent', `${DEV.slice(0, -1)}`, `io.github.dd-voronov.pomade-dev.application.gone`]
    expect(orphanLabels(labels, DEV, new Set())).toEqual([`${DEV}gone`])
    expect(orphanLabels(labels, STABLE, new Set())).toEqual([`${STABLE}gone`])
    expect(orphanLabels(labels, TEST, new Set())).toEqual([`${TEST}gone`])
    // Another test run's prefix shares the start but not the run id.
    expect(orphanLabels([`io.github.dd-voronov.pomade.test.ab12x.gone`], TEST, new Set())).toEqual([])
  })

  it('takes nothing without a prefix, and never the bare prefix', () => {
    expect(orphanLabels([`${DEV}gone`, DEV], '', new Set())).toEqual([])
    expect(orphanLabels([DEV], DEV, new Set())).toEqual([])
  })
})

describe('the login items record and keeper leftovers', () => {
  let dir: string | null = null
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = null
  })

  it('round-trips, and a null config removes it', async () => {
    dir = await mkdtemp(join(tmpdir(), 'e052-'))
    expect(await readLoginItemsRecord(dir)).toBeNull()
    await writeLoginItemsRecord(dir, { agentsDir: '/Users/me/LaunchAgents', labelPrefix: TEST })
    expect(await readLoginItemsRecord(dir)).toEqual({ agentsDir: '/Users/me/LaunchAgents', labelPrefix: TEST })
    expect(JSON.parse(await readFile(join(dir, 'run', 'launchd.json'), 'utf8'))).toEqual({ agentsDir: '/Users/me/LaunchAgents', labelPrefix: TEST })
    await writeLoginItemsRecord(dir, null)
    expect(await readLoginItemsRecord(dir)).toBeNull()
  })

  it('finds keepers by socket and by state folder; stopping one with no process deletes both', async () => {
    dir = await mkdtemp(join(tmpdir(), 'e052-'))
    await mkdir(join(dir, 'run', 'keepers'), { recursive: true })
    await writeFile(join(dir, 'run', 'keepers', 'quizlab.sock'), '')
    await mkdir(join(dir, 'app-state', 'notes', 'keeper'), { recursive: true })
    // A record of a keeper that does not run (this pid with another start time): never signalled.
    await writeFile(join(dir, 'app-state', 'notes', 'keeper', 'keeper.json'), JSON.stringify({ pid: process.ppid, startSec: 1 }))
    await mkdir(join(dir, 'app-state', 'plain'), { recursive: true })
    expect(await keeperAppIds(dir)).toEqual(['notes', 'quizlab'])
    expect(await stopKeeper(dir, 'notes')).toEqual({ pid: null, sessions: 0 })
    expect(await stopKeeper(dir, 'quizlab')).toEqual({ pid: null, sessions: 0 })
    expect(await stopKeeper(dir, 'plain')).toBeNull()
    expect(await keeperAppIds(dir)).toEqual([])
    await expect(stat(join(dir, 'app-state', 'plain'))).resolves.toBeTruthy()
  })

  it('keepState deletes the socket and leaves the records of the ended sessions', async () => {
    dir = await mkdtemp(join(tmpdir(), 'e052-'))
    const socket = join(dir, 'run', 'keepers', 'quizlab.sock')
    const record = join(dir, 'app-state', 'quizlab', 'keeper', 'sessions.json')
    await mkdir(join(socket, '..'), { recursive: true })
    await mkdir(join(record, '..'), { recursive: true })
    await writeFile(socket, '')
    await writeFile(record, '{}')
    expect(await stopKeeper(dir, 'quizlab', { keepState: true })).toEqual({ pid: null, sessions: 0 })
    await expect(stat(socket)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(record, 'utf8')).toBe('{}')
    // Nothing left to stop.
    expect(await stopKeeper(dir, 'quizlab', { keepState: true })).toBeNull()
  })
})
