import { describe, expect, it } from 'vitest'

import {
  LOCAL_HISTORY_CAP_CHOICES_MB,
  MAX_FILE_BYTES,
  SNAPSHOT_CAP_BYTES,
  capBytesOf,
  capFloor,
  capLabel,
  formatBytes,
  hasListedExtension,
  isLocalHistoryStorePath,
  isTrackablePath,
  localHistoryStoreDir,
  looksBinary,
  originLabel,
  pathBeforeMove,
  normalizeExtension,
  removalLabel,
  removalBefore,
  snapshotId,
  versionKind,
  versionRule,
  type KeptSnapshot
} from './local-history'

describe('isTrackablePath', () => {
  it('tracks ordinary text paths, pictures, hidden files and extension-less names', () => {
    // A .log is a text file like any other here: the never-list setting keeps it out (versionRule).
    for (const p of ['docs/a.md', 'Projects/alpha/src/x.ts', '.env', 'Makefile', 'notes/a.b.c.txt', 'data.CSV', 'build.log', 'img/a.PNG', 'img/a.svg', 'img/a.avif']) {
      expect(isTrackablePath(p), p).toBe(true)
    }
  })

  it('skips binaries, caches, node_modules, .git and editor temp files', () => {
    for (const p of [
      'img/a.heic',
      'img/a.icns',
      'a/b.zip',
      'x.pdf',
      'a/node_modules/x/index.js',
      'node_modules/a.md',
      '.git/config',
      'a/.git/HEAD',
      '.pomade/state/x.json',
      'a/.DS_Store',
      'doc.md~',
      'x.md.123abc.tmp',
      'db.sqlite',
      'package-lock.lock',
      ''
    ]) {
      expect(isTrackablePath(p), p).toBe(false)
    }
  })

  it('never tracks either flavor\'s own store, but tracks the rest of Apps/Pomade', () => {
    expect(localHistoryStoreDir('stable')).toBe('Apps/Pomade/local-history')
    expect(localHistoryStoreDir('dev')).toBe('Apps/Pomade/dev/local-history')
    for (const p of [
      'Apps/Pomade/local-history/paths/abc.json',
      'Apps/Pomade/local-history/blobs/abc.txt',
      'Apps/Pomade/local-history/packs/0a1b2c3d4e5f/2026-03-07-0a1b2c3d.pack',
      'Apps/Pomade/local-history/.gitignore',
      'Apps/Pomade/dev/local-history/paths/abc.json'
    ]) {
      expect(isLocalHistoryStorePath(p), p).toBe(true)
      expect(isTrackablePath(p), p).toBe(false)
    }
    for (const p of ['Apps/Pomade/notes.md', 'Apps/Pomade/local-history.md', 'Projects/x/Apps/Pomade/local-history/a.md']) {
      expect(isLocalHistoryStorePath(p), p).toBe(false)
      expect(isTrackablePath(p), p).toBe(true)
    }
  })
})

describe('looksBinary', () => {
  it('is a NUL byte within the first 8000 bytes', () => {
    expect(looksBinary(new TextEncoder().encode('plain text\n'))).toBe(false)
    expect(looksBinary(new Uint8Array([104, 0, 105]))).toBe(true)
    const late = new Uint8Array(9000).fill(97)
    late[8500] = 0
    expect(looksBinary(late)).toBe(false)
  })
})

describe('capFloor', () => {
  const c = (at: number, hash: string, size = 100): KeptSnapshot => ({ at, hash, size })
  const left = (all: KeptSnapshot[], cap: number): number[] => all.filter((e) => e.at >= capFloor(all, cap)).map((e) => e.at)

  it('under the cap removes nothing', () => {
    expect(capFloor([c(10, 'h1'), c(20, 'h2')], 200)).toBe(0)
    expect(capFloor([], 0)).toBe(0)
  })

  it('over the cap removes the oldest first, until the distinct content fits', () => {
    const all = [c(40, 'h1'), c(30, 'h2'), c(20, 'h3'), c(10, 'h4')]
    expect(left(all, 250)).toEqual([40, 30])
    expect(left(all, 150)).toEqual([40])
    expect(left(all, 50)).toEqual([])
  })

  it('shared content counts once and is freed only with its last snapshot', () => {
    // h1 is in the oldest and the newest: removing the oldest frees nothing, so the next one goes too.
    expect(left([c(10, 'h1'), c(20, 'h2'), c(30, 'h1')], 100)).toEqual([30])
  })

  it('snapshots of one moment go together', () => {
    expect(left([c(10, 'h1'), c(10, 'h2'), c(20, 'h3')], 200)).toEqual([20])
  })
})

describe('labels', () => {
  it('names who wrote a version', () => {
    expect(originLabel('disk')).toBe('changed on disk')
    expect(originLabel('saved')).toBe('saved in Pomade')
  })
  it('names a rename by the old name, a move by the old folder or path', () => {
    expect(originLabel('renamed', 'p/docs/T-2.md', 'p/docs/T-3.md')).toBe('renamed from T-2.md')
    expect(originLabel('renamed', 'p/old/T-2.md', 'p/docs/T-2.md')).toBe('moved from p/old/')
    expect(originLabel('renamed', 'T-2.md', 'docs/T-2.md')).toBe('moved from ./')
    expect(originLabel('renamed', 'p/old/T-2.md', 'p/docs/T-3.md')).toBe('moved from p/old/T-2.md')
    expect(originLabel('renamed', 'p/docs/T-2.md')).toBe('renamed from T-2.md')
  })
  it('pathBeforeMove maps a file or a file under a moved folder back', () => {
    expect(pathBeforeMove('a/new.md', 'a/old.md', 'a/new.md')).toBe('a/old.md')
    expect(pathBeforeMove('b/sub/x.md', 'a/dir', 'b')).toBe('a/dir/sub/x.md')
    expect(pathBeforeMove('bc/x.md', 'a', 'b')).toBeNull()
  })
  it('ids differ for the same content at different times', () => {
    expect(snapshotId({ at: 1, hash: 'h' })).not.toBe(snapshotId({ at: 2, hash: 'h' }))
  })
  it('formats sizes', () => {
    expect(formatBytes(640)).toBe('640 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})

describe('version lists (T-274)', () => {
  const lists = { always: ['.md', '.txt'], never: ['.log', '.jsonl', '.ndjson'] }

  it('normalizes a typed extension to a leading dot, lower case', () => {
    expect(normalizeExtension('md')).toBe('.md')
    expect(normalizeExtension(' .LOG ')).toBe('.log')
    expect(normalizeExtension('tar.gz')).toBe('.tar.gz')
    for (const bad of ['', ' ', '.', 'a/b', '.a b', 'md.']) expect(normalizeExtension(bad), bad).toBeNull()
  })

  it('matches the end of the file name, case-insensitive, never the whole name', () => {
    expect(hasListedExtension('Projects/a/README.MD', ['.md'])).toBe(true)
    expect(hasListedExtension('out/x.tar.gz', ['.tar.gz'])).toBe(true)
    expect(hasListedExtension('a.md/notes.ts', ['.md'])).toBe(false)
    expect(hasListedExtension('dir/.md', ['.md'])).toBe(false)
    expect(hasListedExtension('a.mdx', ['.md'])).toBe(false)
  })

  it('orders the rules: open document and always-list first, then never-list, then bursts', () => {
    expect(versionRule('notes.md', lists, false)).toBe('every')
    expect(versionRule('server.log', lists, false)).toBe('none')
    expect(versionRule('events.JSONL', lists, false)).toBe('none')
    expect(versionRule('src/gen.ts', lists, false)).toBe('bursts')
    expect(versionRule('src/gen.ts', lists, true)).toBe('every')
    expect(versionRule('server.log', lists, true)).toBe('every')
    expect(versionRule('both.log', { always: ['.log'], never: ['.log'] }, false)).toBe('every')
  })

  it('follows edited lists at once (no cached verdict)', () => {
    expect(versionRule('src/gen.ts', lists, false)).toBe('bursts')
    expect(versionRule('src/gen.ts', { ...lists, never: [...lists.never, '.ts'] }, false)).toBe('none')
    expect(versionRule('src/gen.ts', { ...lists, always: ['.ts'] }, false)).toBe('every')
    expect(versionRule('notes.md', { always: [], never: [] }, false)).toBe('bursts')
  })
})

describe('limits (T-234)', () => {
  const c = (at: number, hash: string, size: number): KeptSnapshot => ({ at, hash, size })

  it('removalBefore counts every version that goes, but frees content only when nothing left shares it', () => {
    const all = [c(1, 'h1', 10), c(2, 'h1', 10), c(3, 'h2', 7), c(4, 'h3', 5)]
    expect(removalBefore(all, 1)).toEqual({ versions: 0, bytes: 0 })
    expect(removalBefore(all, 2)).toEqual({ versions: 1, bytes: 0 })
    expect(removalBefore(all, 3)).toEqual({ versions: 2, bytes: 10 })
    expect(removalBefore(all, 5)).toEqual({ versions: 4, bytes: 22 })
  })

  it('what the cap frees is what it had to', () => {
    const all = [c(10, 'a', 10), c(20, 'b', 10), c(30, 'c', 10)]
    expect(removalBefore(all, capFloor(all, 15))).toEqual({ versions: 2, bytes: 20 })
  })

  it('capBytesOf reads the setting in MB; anything but a positive number is the default', () => {
    expect(capBytesOf(64)).toBe(64 * 1024 * 1024)
    expect(capBytesOf(256)).toBe(SNAPSHOT_CAP_BYTES)
    for (const bad of [undefined, null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, '64']) {
      expect(capBytesOf(bad)).toBe(SNAPSHOT_CAP_BYTES)
    }
  })

  it('labels', () => {
    expect(capLabel(64)).toBe('64 MB')
    expect(capLabel(1024)).toBe('1 GB')
    expect(capLabel(2048)).toBe('2 GB')
    expect(capLabel(1500)).toBe('1500 MB')
    expect(removalLabel({ versions: 1, bytes: 640 })).toBe('1 version, 640 B')
    expect(removalLabel({ versions: 3, bytes: 1258291 })).toBe('3 versions, 1.2 MB')
    expect(removalLabel({ versions: 0, bytes: 0 })).toBe('0 versions, 0 B')
  })
})

describe('the kinds of version', () => {
  it('an SVG is a text; every other picture Pomade shows is a picture', () => {
    for (const p of ['a.png', 'b/c.JPG', 'd.gif', 'e.webp', 'f.avif', 'g.bmp', 'h.ico']) expect(versionKind(p), p).toBe('pictures')
    for (const p of ['a.svg', 'b.md', 'Makefile', 'png']) expect(versionKind(p), p).toBe('text')
  })

  it('the smallest limit holds two pictures of the largest size', () => {
    expect(2 * MAX_FILE_BYTES.pictures).toBeLessThanOrEqual(LOCAL_HISTORY_CAP_CHOICES_MB[0] * 1024 * 1024)
  })
})
