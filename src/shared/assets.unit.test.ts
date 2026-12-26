import { describe, expect, it } from 'vitest'

import {
  assetFileName,
  assetOwnName,
  assetStamp,
  linkPathFrom,
  parseAssetName,
  pastesAssets,
  splitAssetExt
} from './assets'

const STAMP = '2026-12-24-131042'

describe('assetOwnName', () => {
  it.each([
    ['T-066', 'T-066'],
    ['pricing research (final)', 'pricing-research-final'],
    ['Screenshot 2026-12-24 at 1.10.42\u202fPM', 'Screenshot-2026-12-24-at-1.10.42-PM'],
    ['a/b\\c:d', 'a-b-c-d'],
    ['50% off? #1 [draft] <x> "y" *z* `q` | &', '50-off-1-draft-x-y-z-q'],
    ['Отчёт за год', 'Отчёт-за-год'],
    ['Отче\u0308т', 'Отчёт'],
    ['my_file', 'my_file'],
    ['.env', 'env'],
    ['../..', 'file'],
    ['line\nbreak\u0000\u200b', 'line-break'],
    ['', 'file'],
    ['???', 'file']
  ])('%j → %j', (text, own) => {
    expect(assetOwnName(text)).toBe(own)
    expect(assetOwnName(own)).toBe(own)
  })

  it('cuts a long name between characters, to a length every file system takes', () => {
    const own = assetOwnName('ё'.repeat(300))
    expect(own).toBe('ё'.repeat(75))
    expect(assetOwnName(`${'a'.repeat(149)}-${'b'.repeat(20)}`)).toBe('a'.repeat(149))
  })
})

describe('splitAssetExt', () => {
  it.each([
    ['report.pdf', 'report', '.pdf'],
    ['clip.MP4', 'clip', '.MP4'],
    ['a.tar.gz', 'a.tar', '.gz'],
    ['Makefile', 'Makefile', ''],
    ['.env', '.env', ''],
    ['v1.5', 'v1.5', ''],
    ['notes.for you', 'notes.for you', '']
  ])('%s', (name, stem, ext) => expect(splitAssetExt(name)).toEqual({ stem, ext }))
})

describe('asset names', () => {
  it('stamps the local time', () => {
    expect(assetStamp(new Date(2026, 11, 24, 13, 10, 42))).toBe(STAMP)
    expect(assetStamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02-030405')
  })

  it.each([
    [`T-066-${STAMP}.png`, { own: 'T-066', stamp: STAMP, n: 1, ext: '.png' }],
    [`T-066-${STAMP}-2.png`, { own: 'T-066', stamp: STAMP, n: 2, ext: '.png' }],
    [`T-066-${STAMP}-12.png`, { own: 'T-066', stamp: STAMP, n: 12, ext: '.png' }],
    [`Makefile-${STAMP}`, { own: 'Makefile', stamp: STAMP, n: 1, ext: '' }],
    [`Отчёт-${STAMP}.pdf`, { own: 'Отчёт', stamp: STAMP, n: 1, ext: '.pdf' }],
    // The document's own name ends with a time: the last one is the asset's.
    [`call-2026-01-02-030405-${STAMP}.png`, { own: 'call-2026-01-02-030405', stamp: STAMP, n: 1, ext: '.png' }]
  ])('reads %s back', (name, parts) => {
    expect(parseAssetName(name)).toEqual(parts)
    expect(assetFileName(parts)).toBe(name)
  })

  it.each([
    'chart.png',
    '2026-12-24-131042.png',
    '-2026-12-24-131042.png',
    'a-2026-12-24.png',
    'a-2026-12-24-1310.png',
    'a-2026-12-24-1310422.png',
    'a-2026-13-24-131042.png',
    'a-2026-02-30-131042.png',
    'a-2026-12-24-241042.png',
    'a-2026-12-24-136042.png',
    'a-2026-12-24-131060.png',
    `a-${STAMP}-1.png`,
    `a-${STAMP}-02.png`,
    `a-${STAMP} copy.png`,
    `a-${STAMP}.png.bak~`,
    `my notes-${STAMP}.png`,
    `dir/a-${STAMP}.png`
  ])('does not take %s for one', (name) => expect(parseAssetName(name)).toBeNull())
})

describe('pastesAssets', () => {
  const shot = { path: '', type: 'image/png' }
  const file = { path: '/Users/me/Desktop/a.pdf', type: 'application/pdf' }
  it.each([
    ['a screenshot', [shot], false, true],
    ['text with its picture', [shot], true, false],
    ['a file copied in Finder, with its name as text', [file], true, true],
    ['text alone', [], true, false],
    ['nothing', [], false, false]
  ])('%s', (_what, files, text, adds) => expect(pastesAssets(files, text)).toBe(adds))
})

describe('linkPathFrom', () => {
  it.each([
    ['/Users/me/ws/docs', '/Users/me/Pictures/a.png', '../../Pictures/a.png'],
    ['/Users/me/ws', '/Users/me/ws/a.png', 'a.png'],
    ['/Users/me/ws/docs', '/Users/me/ws/docs/img/a.png', 'img/a.png'],
    ['/Users/me/ws/docs', '/Volumes/Disk/a.png', '/Volumes/Disk/a.png']
  ])('from %s to %s', (dir, target, path) => expect(linkPathFrom(dir, target)).toBe(path))
})
