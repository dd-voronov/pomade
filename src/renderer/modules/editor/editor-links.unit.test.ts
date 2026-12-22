import { afterEach, describe, expect, it } from 'vitest'
import { WORKSPACE_NAME_SCOPE } from 'pomade-kit/protocol'

import {
  globFolder,
  isPathShaped,
  missingLinkText,
  normalizeHref,
  opensPopoverOnClick,
  regionFromTarget,
  resolveRegionOutcome,
  scanLineRegions,
  type LineLinkRegion
} from './editor-links'

/** Compact view of a region: the href for a markdown link, `cand:<target>` for a scanned token. */
function show(text: string, r: LineLinkRegion): string {
  const span = text.slice(r.from, r.to)
  return 'href' in r ? `md:${r.href}@${span}` : `cand:${r.candidate.target}@${span}`
}
const regions = (text: string): string[] => scanLineRegions(text).map((r) => show(text, r))
/** Same, minus extension-less prose-word STEM candidates (`Open`, `also` …) — those exist by design
 *  (they underline only if a file by that name exists) and would only be noise in these asserts. */
const nonStem = (text: string): string[] =>
  scanLineRegions(text)
    .filter((r) => 'href' in r || r.candidate.kind !== 'stem' || text.startsWith('[[', r.from))
    .map((r) => show(text, r))

describe('normalizeHref', () => {
  it('passes http(s) through as a URL', () => {
    expect(normalizeHref('https://example.com/a?b=1#c')).toEqual({ kind: 'url', url: 'https://example.com/a?b=1#c' })
  })
  it('keeps relative paths as written, minus query/fragment, percent-decoded', () => {
    expect(normalizeHref('../../jobs/x/match.md')).toEqual({ kind: 'path', path: '../../jobs/x/match.md' })
    expect(normalizeHref('notes/my%20note.md#Section')).toEqual({ kind: 'path', path: 'notes/my note.md' })
    expect(normalizeHref('a.md?raw=1')).toEqual({ kind: 'path', path: 'a.md' })
  })
  it('unwraps <…> destinations (which may hold spaces)', () => {
    expect(normalizeHref('<my note.md>')).toEqual({ kind: 'path', path: 'my note.md' })
  })
  it('turns file:// into its decoded absolute path; a remote host is not local', () => {
    expect(normalizeHref('file:///Users/me/My%20Docs/x.md')).toEqual({ kind: 'path', path: '/Users/me/My Docs/x.md' })
    expect(normalizeHref('file://localhost/tmp/x.md')).toEqual({ kind: 'path', path: '/tmp/x.md' })
    expect(normalizeHref('file://server/share/x.md')).toBeNull()
  })
  it('rejects pure anchors, empty hrefs and other schemes', () => {
    expect(normalizeHref('#heading')).toBeNull()
    expect(normalizeHref('')).toBeNull()
    expect(normalizeHref('mailto:a@b.c')).toBeNull()
    expect(normalizeHref('obsidian://open?vault=x')).toBeNull()
  })
  it('keeps a literal % that is not an escape', () => {
    expect(normalizeHref('100%done.md')).toEqual({ kind: 'path', path: '100%done.md' })
  })
})

describe('scanLineRegions — markdown links next to the plain detector', () => {
  it('a markdown link is ONE region carrying its href; the plain scanner never sees the href', () => {
    const t = '1. **[ElevenLabs PM](../../jobs/x/match.md)** (86) — see'
    expect(regions(t)).toEqual(['md:../../jobs/x/match.md@[ElevenLabs PM](../../jobs/x/match.md)'])
  })
  it('a guessable word in link TEXT is owned by the link, not guessed', () => {
    const t = 'See [guide docs](https://example.com/x) here.'
    const link = { from: t.indexOf('['), to: t.indexOf(')') + 1 }
    const inside = scanLineRegions(t).filter((r) => r.from < link.to && r.to > link.from)
    expect(inside.map((r) => show(t, r))).toEqual(['md:https://example.com/x@[guide docs](https://example.com/x)'])
  })
  it('links and guessed paths on the same line both detect, independently', () => {
    const t = 'Open [the plan](plan.md) and also notes/todo.md, then [[guide]].'
    expect(nonStem(t).sort()).toEqual(
      [
        'cand:guide@[[guide]]',
        'cand:notes/todo.md@notes/todo.md',
        'md:plan.md@[the plan](plan.md)'
      ].sort()
    )
  })
  it('several links on one line, a title, <…> and balanced parens', () => {
    const t = '[a](a.md) > [b](<b c.md>) > [d](d_(1).md "Title")'
    expect(regions(t)).toEqual(['md:a.md@[a](a.md)', 'md:<b c.md>@[b](<b c.md>)', 'md:d_(1).md@[d](d_(1).md "Title")'])
  })
  it('an image is not a markdown-link region (its path stays with the plain detector)', () => {
    expect(regions('![alt](pic.png)')).toEqual(['cand:pic.png@pic.png'])
  })
  it('an empty destination is still a region (the Live popover offers to fill it)', () => {
    expect(regions('[x]()')).toEqual(['md:@[x]()'])
  })
})

describe('scanLineRegions — the target range a popover edits', () => {
  const target = (t: string, r: LineLinkRegion): string => `${r.kind}:${t.slice(r.targetFrom, r.targetTo)}`
  it('is the href for a markdown link, the inner text for a wikilink, the token for a plain path', () => {
    const t = 'See [the plan](<my plan.md> "T") and [[guide|the guide]] and notes/todo.md:4.'
    expect(scanLineRegions(t).filter((r) => !('candidate' in r && r.kind === 'plain' && r.candidate.kind === 'stem')).map((r) => target(t, r))).toEqual([
      'wikilink:guide|the guide',
      'markdown:<my plan.md>',
      'plain:notes/todo.md:4'
    ])
  })
  it('is an empty range right after the `(` for `[text]()`', () => {
    const r = scanLineRegions('a [x]() b')[0]
    expect([r.targetFrom, r.targetTo]).toEqual([6, 6])
  })
})

describe('regionFromTarget — an edited popover target read the way its kind reads it', () => {
  it('a markdown target is an href, a wikilink target its inner text, a plain one a token', () => {
    expect(regionFromTarget('markdown', '../a.md')).toMatchObject({ kind: 'markdown', href: '../a.md' })
    expect(regionFromTarget('wikilink', 'guide|alias')).toMatchObject({ kind: 'wikilink', candidate: { target: 'guide' } })
    expect(regionFromTarget('plain', 'notes/todo.md')).toMatchObject({ kind: 'plain', candidate: { target: 'notes/todo.md' } })
    expect(regionFromTarget('plain', '   ')).toBeNull()
  })
})

describe('globFolder', () => {
  it('keeps the path up to the first `*`, minus the partial segment', () => {
    expect(globFolder('a/b/*/c.md')).toBe('a/b/')
    expect(globFolder('a/*/')).toBe('a/')
    expect(globFolder('a/b*.md')).toBe('a/')
    expect(globFolder('a/**/x')).toBe('a/')
  })
  it('names nothing when no folder is left, or there is no `*`', () => {
    expect(globFolder('*.md')).toBeNull()
    expect(globFolder('a/b.md')).toBeNull()
  })
})

describe('isPathShaped — which plain tokens report a missing target', () => {
  it('anchored paths, and slashed paths ending in an extension or `/`', () => {
    for (const t of ['/abs/x', '~/x', './x', '../x', 'a/b.md', 'a/b/']) expect(isPathShaped(t), t).toBe(true)
  })
  it('never prose: slashed words, dotted words, bare names', () => {
    for (const t of ['and/or', 'client/server', 'e.g', 'Node.js', 'notes.md', 'README']) expect(isPathShaped(t), t).toBe(false)
  })
})

describe('opensPopoverOnClick — which links a plain click opens', () => {
  const at = (text: string, token: string): LineLinkRegion => {
    const i = text.indexOf(token)
    const r = scanLineRegions(text).find((x) => x.from <= i && i < x.to)
    if (!r) throw new Error(`no region at ${token}`)
    return r
  }
  it('every link kind and every path-like token', () => {
    const t = 'see [x](a.md) and [[note]] at https://e.com and a/b and notes.md and a/*/c.md'
    for (const token of ['[x]', '[[note', 'https', 'a/b', 'notes.md', 'a/*']) expect(opensPopoverOnClick(at(t, token)), token).toBe(true)
  })
  it('never a bare word, even one that could name a file', () => {
    const t = 'the role of README and linktest-target'
    for (const token of ['role', 'README', 'linktest-target']) expect(opensPopoverOnClick(at(t, token)), token).toBe(false)
  })
})

describe('resolveRegionOutcome — one lookup chain for every kind', () => {
  const ctx = { cwdAbs: '/ws/p/docs', projectRootAbs: '/ws/p', wsRootAbs: '/ws', scope: WORKSPACE_NAME_SCOPE }
  /** A fake disk: the absolute paths that exist, folders marked by a trailing `/`. */
  function disk(entries: string[]): void {
    const at = (target: string, base?: string): string => {
      const parts: string[] = []
      for (const seg of `${target.startsWith('/') ? '' : `${base ?? ''}/`}${target}`.split('/')) {
        if (seg === '..') parts.pop()
        else if (seg && seg !== '.') parts.push(seg)
      }
      return `/${parts.join('/')}`
    }
    const probePath = (target: string, base?: string): Promise<unknown> => {
      const abs = at(target, base)
      const isFile = entries.includes(abs)
      const isDir = entries.includes(`${abs}/`)
      if (!isFile && !isDir) return Promise.resolve(null)
      const wsRel = abs.startsWith('/ws/') ? abs.slice(4) : null
      return Promise.resolve({ abs, wsRel, isFile, isSymbolicLink: false })
    }
    const none = (): Promise<string[]> => Promise.resolve([])
    ;(globalThis as unknown as { window: unknown }).window = {
      pomade: { fs: { probePath, findByName: none, findByStem: none, findFilesBySuffix: none, findDirsBySuffix: none } }
    }
  }
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })
  const one = (text: string): LineLinkRegion => {
    const r = scanLineRegions(text).find((x) => !('candidate' in x && x.kind === 'plain' && x.candidate.kind === 'stem'))
    if (!r) throw new Error(`no region in ${text}`)
    return r
  }
  const abs = async (text: string): Promise<string> => {
    const o = await resolveRegionOutcome(one(text), ctx, { bypassCache: true })
    if (!o) return 'null'
    if ('missing' in o) return missingLinkText(o.missing)
    return o.found.kind === 'path' ? o.found.probe.abs : o.found.kind
  }

  it('a markdown link falls back from the doc folder to the project root and the workspace root', async () => {
    disk(['/ws/p/docs/here.md', '/ws/p/private/a.md', '/ws/Other/b.md'])
    expect(await abs('[x](here.md)')).toBe('/ws/p/docs/here.md')
    expect(await abs('[x](private/a.md)')).toBe('/ws/p/private/a.md')
    expect(await abs('[x](Other/b.md)')).toBe('/ws/Other/b.md')
  })
  it('a missing markdown target, wikilink or path-shaped token is reported; prose is not', async () => {
    disk([])
    expect(await abs('[x](sub/none.md#top)')).toBe('No file at sub/none.md')
    expect(await abs('[[nothing-here]]')).toBe('No file at nothing-here')
    expect(await abs('see sub/none.md')).toBe('No file at sub/none.md')
    expect(await abs('see sub/gone/')).toBe('No folder at sub/gone/')
    expect(await abs('read and/or write')).toBe('null')
    expect(await abs('[x](mailto:a@example.com)')).toBe('null')
  })
  it('a glob reveals the folder before its first `*`, and only a folder', async () => {
    disk(['/ws/p/docs/sub/', '/ws/p/docs/file.md'])
    expect(await abs('see sub/*/deep.md')).toBe('/ws/p/docs/sub')
    expect(await abs('[x](sub/*)')).toBe('/ws/p/docs/sub')
    expect(await abs('see nope/*/x.md')).toBe('No folder at nope/')
    expect(await abs('see *.md here')).toBe('null')
  })
})
