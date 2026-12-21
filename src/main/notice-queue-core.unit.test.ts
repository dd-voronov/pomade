import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { DrainedQueueItem } from '@shared/types'

import { drainQueueDir, queueFiles } from './notice-queue-core'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pomade-queue-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

const notice = (title: string, extra: object = {}): string =>
  JSON.stringify({ title, source: 'pomade-git', postedAt: '2026-11-10T08:00:00.000Z', ...extra })

const titleOf = (item: DrainedQueueItem): string => ('withdraw' in item ? `- ${item.withdraw}` : item.title)

describe('queueFiles', () => {
  it('takes *.json in name order, never a dot-file being written', () => {
    expect(queueFiles(['002-b.json', '.003-c.json.tmp', '001-a.json', 'x.invalid', 'note.txt'])).toEqual(['001-a.json', '002-b.json'])
  })
})

describe('drainQueueDir', () => {
  it('returns the valid notices in posting order and deletes their files', async () => {
    await fs.writeFile(join(dir, '002-b.json'), notice('Second'))
    await fs.writeFile(join(dir, '001-a.json'), notice('First', { action: { kind: 'openApp', route: 'runs' } }))
    await fs.writeFile(join(dir, '.003-c.json.tmp'), notice('Half written'))
    const drained = await drainQueueDir(dir)
    expect(drained.map(titleOf)).toEqual(['First', 'Second'])
    expect(drained[0]).toEqual({
      title: 'First',
      action: { kind: 'openApp', route: 'runs' },
      source: 'pomade-git',
      postedAt: '2026-11-10T08:00:00.000Z'
    })
    expect(await fs.readdir(dir)).toEqual(['.003-c.json.tmp'])
    expect(await drainQueueDir(dir)).toEqual([])
  })

  it("a notice queued from a terminal tab carries the command's origin; one without a tab id carries none", async () => {
    await fs.writeFile(join(dir, '001-a.json'), notice('From a tab', { tabId: 't1', projectId: 'p1' }))
    await fs.writeFile(join(dir, '002-b.json'), notice('Project only', { projectId: 'p1' }))
    const drained = await drainQueueDir(dir)
    expect(drained[0]).toEqual({ title: 'From a tab', source: 'pomade-git', postedAt: '2026-11-10T08:00:00.000Z', origin: { tabId: 't1', projectId: 'p1' } })
    expect(drained[1]).toEqual({ title: 'Project only', source: 'pomade-git', postedAt: '2026-11-10T08:00:00.000Z' })
  })

  it('a withdrawal comes out in its place among the notices, for its source only', async () => {
    await fs.writeFile(join(dir, '001-a.json'), notice('Card', { key: 'card-7' }))
    await fs.writeFile(join(dir, '002-b.json'), JSON.stringify({ withdraw: 'card-7', source: 'pomade-git', postedAt: '2026-11-10T08:01:00.000Z' }))
    await fs.writeFile(join(dir, '003-c.json'), notice('Card again', { key: 'card-7' }))
    await fs.writeFile(join(dir, '004-d.json'), JSON.stringify({ withdraw: '', source: 'pomade-git', postedAt: '2026-11-10T08:01:00.000Z' }))
    const drained = await drainQueueDir(dir)
    expect(drained.map(titleOf)).toEqual(['Card', '- card-7', 'Card again'])
    expect(drained[0]).toMatchObject({ key: 'card-7' })
    expect(drained[1]).toEqual({ withdraw: 'card-7', source: 'pomade-git', postedAt: '2026-11-10T08:01:00.000Z' })
    expect(await fs.readdir(dir)).toEqual(['004-d.json.invalid'])
  })

  it('sets an invalid file aside as .invalid and keeps draining', async () => {
    await fs.writeFile(join(dir, '001-a.json'), '{ not json')
    await fs.writeFile(join(dir, '002-b.json'), notice(''))
    await fs.writeFile(join(dir, '003-c.json'), notice('Fine'))
    const warnings: string[] = []
    expect((await drainQueueDir(dir, (m) => warnings.push(m))).map(titleOf)).toEqual(['Fine'])
    expect((await fs.readdir(dir)).sort()).toEqual(['001-a.json.invalid', '002-b.json.invalid'])
    expect(warnings).toHaveLength(2)
  })

  it('a missing folder is an empty queue', async () => {
    expect(await drainQueueDir(join(dir, 'nope'))).toEqual([])
  })
})
