import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  numberedPath,
  placeFile,
  runDownload,
  savedNotice,
  shownFolder,
  suggestedName,
  type DownloadEnd,
  type DownloadEnv,
  type DownloadItemLike
} from './download-core'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pomade-download-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('suggestedName', () => {
  it('keeps an ordinary name', () => {
    expect(suggestedName('Spring yield, May.pdf')).toBe('Spring yield, May.pdf')
  })
  it('takes nothing that climbs out of a folder or hides the file', () => {
    expect(suggestedName('../../etc/passwd')).toBe('_.._etc_passwd')
    expect(suggestedName('a\\b\u0000c.txt')).toBe('a_b_c.txt')
    expect(suggestedName('.bashrc')).toBe('bashrc')
    expect(suggestedName('..')).toBe('download')
  })
  it('falls back to "download" and keeps a long name’s extension', () => {
    expect(suggestedName('')).toBe('download')
    const long = suggestedName(`${'a'.repeat(300)}.csv`)
    expect(long).toHaveLength(200)
    expect(long.endsWith('.csv')).toBe(true)
  })
})

describe('names and folders', () => {
  it('numbers before the extension', () => {
    expect(numberedPath('/Users/me/Downloads/report.pdf', 2)).toBe('/Users/me/Downloads/report (2).pdf')
    expect(numberedPath('/Users/me/Downloads/archive', 1)).toBe('/Users/me/Downloads/archive (1)')
  })
  it('shows the home folder as ~', () => {
    expect(shownFolder('/Users/me', '/Users/me')).toBe('~')
    expect(shownFolder('/Users/me/Downloads', '/Users/me')).toBe('~/Downloads')
    expect(shownFolder('/Users/meg/Downloads', '/Users/me')).toBe('/Users/meg/Downloads')
  })
})

describe('placeFile', () => {
  it('moves the file to a free path', async () => {
    await fs.writeFile(join(dir, 'staged'), 'new')
    expect(await placeFile(join(dir, 'staged'), join(dir, 'a.txt'), false)).toBe(join(dir, 'a.txt'))
    expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('new')
    await expect(fs.access(join(dir, 'staged'))).rejects.toThrow()
  })
  it('replaces the file when the Save window asked for that', async () => {
    await fs.writeFile(join(dir, 'staged'), 'new')
    await fs.writeFile(join(dir, 'a.txt'), 'old')
    expect(await placeFile(join(dir, 'staged'), join(dir, 'a.txt'), true)).toBe(join(dir, 'a.txt'))
    expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('new')
  })
  it('never replaces a file nobody asked about: the new one takes the next number', async () => {
    await fs.writeFile(join(dir, 'a.txt'), 'old')
    await fs.writeFile(join(dir, 'a (1).txt'), 'older')
    await fs.writeFile(join(dir, 'staged'), 'new')
    expect(await placeFile(join(dir, 'staged'), join(dir, 'a.txt'), false)).toBe(join(dir, 'a (2).txt'))
    expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('old')
    expect(await fs.readFile(join(dir, 'a (1).txt'), 'utf8')).toBe('older')
    expect(await fs.readFile(join(dir, 'a (2).txt'), 'utf8')).toBe('new')
  })
  it('copies on a disk without hard links, still replacing nothing', async () => {
    const link = vi.spyOn(fs, 'link').mockRejectedValue(Object.assign(new Error('no hard links'), { code: 'ENOTSUP' }))
    try {
      await fs.writeFile(join(dir, 'a.txt'), 'old')
      await fs.writeFile(join(dir, 'staged'), 'new')
      expect(await placeFile(join(dir, 'staged'), join(dir, 'a.txt'), false)).toBe(join(dir, 'a (1).txt'))
      expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('old')
      expect(await fs.readFile(join(dir, 'a (1).txt'), 'utf8')).toBe('new')
      await expect(fs.access(join(dir, 'staged'))).rejects.toThrow()
    } finally {
      link.mockRestore()
    }
  })
})

describe('savedNotice', () => {
  it('names the file and its folder, and reveals the file in Finder', () => {
    expect(savedNotice('/Users/me/Downloads/report.pdf', '/Users/me')).toEqual({
      title: 'Downloaded report.pdf',
      body: 'Saved to ~/Downloads',
      action: { kind: 'revealInFinder', path: '/Users/me/Downloads/report.pdf' }
    })
  })
  it('says when the file took another name than the one asked', () => {
    const notice = savedNotice('/Users/me/Downloads/report (1).pdf', '/Users/me', '/Users/me/Downloads/report.pdf')
    expect(notice.title).toBe('Downloaded report (1).pdf')
    expect(notice.body).toBe('Saved to ~/Downloads, since report.pdf is already there')
  })
})

/** A download in the shape Electron gives one: its bytes are `bytes` once it ends 'completed'. */
class FakeItem extends EventEmitter implements DownloadItemLike {
  savePath = ''
  cancelled = false
  constructor(
    private readonly name: string,
    private readonly bytes = 'bytes'
  ) {
    super()
  }
  getFilename(): string {
    return this.name
  }
  setSavePath(path: string): void {
    this.savePath = path
  }
  cancel(): void {
    this.cancelled = true
    queueMicrotask(() => void this.finish('cancelled'))
  }
  /** The connection broke: Chromium reports it as an update, and goes on retrying unless cancelled. */
  break(): void {
    this.emit('updated', {}, 'interrupted')
  }
  async finish(state: DownloadEnd): Promise<void> {
    if (state === 'completed' || state === 'interrupted') {
      await fs.mkdir(join(this.savePath, '..'), { recursive: true })
      await fs.writeFile(this.savePath, state === 'completed' ? this.bytes : 'half')
    }
    this.emit('done', {}, state)
  }
}

function setup(answer: () => Promise<string | null>) {
  const asked: string[] = []
  const notices: { title: string; body?: string; action?: unknown }[] = []
  const staging = join(dir, 'staging')
  let n = 0
  const env: DownloadEnv = {
    stagedPath: (name) => join(staging, String(++n), name),
    ask: (name) => {
      asked.push(name)
      return answer()
    },
    home: '/Users/me',
    announce: (notice) => notices.push(notice)
  }
  return { env, asked, notices, staging }
}

/** What is in a folder; nothing when it is not there. */
const left = (folder: string): Promise<string[]> => fs.readdir(folder).catch(() => [])

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

describe('runDownload', () => {
  it('takes the save path before the first await: Electron needs it when the event returns', () => {
    const { env } = setup(() => new Promise(() => undefined))
    const item = new FakeItem('a.txt')
    void runDownload(item, env)
    expect(item.savePath).toBe(join(dir, 'staging', '1', 'a.txt'))
  })

  it('suggests the file’s name, saves where the window says and posts the notice', async () => {
    const { env, asked, notices, staging } = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt', 'hello')
    const run = runDownload(item, env)
    await item.finish('completed')
    await run
    expect(asked).toEqual(['a.txt'])
    expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('hello')
    expect(notices).toEqual([savedNotice(join(dir, 'a.txt'), '/Users/me', join(dir, 'a.txt'))])
    expect(await left(staging)).toEqual([])
  })

  it('waits for a download that is not done when the window answers', async () => {
    const { env, notices } = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    await settle()
    expect(notices).toEqual([])
    await item.finish('completed')
    await run
    expect(notices).toHaveLength(1)
  })

  it('Cancel in the window cancels the download, saves nothing and says nothing', async () => {
    const { env, notices, staging } = setup(() => Promise.resolve(null))
    const item = new FakeItem('a.txt')
    await runDownload(item, env)
    expect(item.cancelled).toBe(true)
    expect(notices).toEqual([])
    expect(await left(staging)).toEqual([])
  })

  it('Cancel after the download finished saves nothing and says nothing', async () => {
    let answer: (path: string | null) => void = () => undefined
    const { env, notices, staging } = setup(() => new Promise((resolve) => (answer = resolve)))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    await item.finish('completed')
    answer(null)
    await run
    expect(notices).toEqual([])
    expect(await left(staging)).toEqual([])
    expect(await fs.readdir(dir)).toEqual(['staging'])
  })

  it('a download that stops short leaves no file and a plain message', async () => {
    const { env, notices, staging } = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    await item.finish('interrupted')
    await run
    expect(notices).toEqual([
      {
        title: 'Could not download a.txt',
        body: 'The download stopped before the file was complete. Nothing was saved.'
      }
    ])
    expect(await fs.readdir(dir)).toEqual(['staging'])
    expect(await left(staging)).toEqual([])
  })

  it('a connection that breaks ends the download at once: it is cancelled and reported, never retried', async () => {
    const { env, notices, staging } = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    item.break()
    await run
    expect(item.cancelled).toBe(true)
    expect(notices.map((n) => n.title)).toEqual(['Could not download a.txt'])
    expect(notices[0]?.body).toBe('The download stopped before the file was complete. Nothing was saved.')
    expect(await left(dir)).not.toContain('a.txt')
    expect(await left(staging)).toEqual([])
  })

  it('a download cancelled from outside is reported, not presented as done', async () => {
    const { env, notices } = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    await item.finish('cancelled')
    await run
    expect(notices.map((n) => n.title)).toEqual(['Could not download a.txt'])
  })

  it('replaces a file the window asked about, and never one that appeared after it asked', async () => {
    await fs.writeFile(join(dir, 'a.txt'), 'old')
    const first = setup(() => Promise.resolve(join(dir, 'a.txt')))
    const item = new FakeItem('a.txt', 'new')
    const run = runDownload(item, first.env)
    await settle()
    await item.finish('completed')
    await run
    expect(await fs.readFile(join(dir, 'a.txt'), 'utf8')).toBe('new')

    const second = setup(() => Promise.resolve(join(dir, 'b.txt')))
    const late = new FakeItem('b.txt', 'late')
    const lateRun = runDownload(late, second.env)
    await settle()
    await fs.writeFile(join(dir, 'b.txt'), 'someone else')
    await late.finish('completed')
    await lateRun
    expect(await fs.readFile(join(dir, 'b.txt'), 'utf8')).toBe('someone else')
    expect(await fs.readFile(join(dir, 'b (1).txt'), 'utf8')).toBe('late')
    expect(second.notices[0]?.title).toBe('Downloaded b (1).txt')
  })

  it('says so when the file cannot be put where the window said', async () => {
    const { env, notices } = setup(() => Promise.resolve(join(dir, 'missing-folder', 'a.txt')))
    const item = new FakeItem('a.txt')
    const run = runDownload(item, env)
    await item.finish('completed')
    await run
    expect(notices).toHaveLength(1)
    expect(notices[0]?.title).toBe('Could not save a.txt')
    expect(notices[0]?.action).toBeUndefined()
  })

  it('two downloads at once each keep their own bytes, window and notice', async () => {
    const answers: ((path: string) => void)[] = []
    const { env, notices } = setup(() => Promise.resolve(null))
    env.ask = () => new Promise((resolve) => answers.push(resolve))
    const a = new FakeItem('a.txt', 'first')
    const b = new FakeItem('a.txt', 'second')
    const runs = [runDownload(a, env), runDownload(b, env)]
    expect(a.savePath).not.toBe(b.savePath)
    await a.finish('completed')
    await b.finish('completed')
    answers[1]?.(join(dir, 'two.txt'))
    await settle()
    answers[0]?.(join(dir, 'one.txt'))
    await Promise.all(runs)
    expect(notices).toHaveLength(2)
    const saved = [await fs.readFile(join(dir, 'one.txt'), 'utf8'), await fs.readFile(join(dir, 'two.txt'), 'utf8')]
    expect(saved).toEqual(['first', 'second'])
  })
})
