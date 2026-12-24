// Pomade — E-014 workspace frontmatter index (properties-panel autocomplete).
// A cheap scan of every workspace .md file's LEADING `---` block — no full YAML lib
// in the hot path, just a line parse (a stale/approximate index is fine, it only drives
// suggestions). Bounded by INDEX_IGNORE_NAMES (T-091 — the same list the name index uses, so
// build outputs and vendored trees are never read for frontmatter either). Cached by root, so a
// workspace switch rebuilds it lazily on next request; an old one is served at once and rebuilt
// behind the answer.

import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { isMarkdownPath } from 'pomade-kit/protocol'

import type { FrontmatterIndex } from '@shared/types'

import { frontmatterLines, textProps, valuesToOffer, type TextProp } from './fm-values'
import { INDEX_IGNORE_NAMES, INDEX_WALK_CONCURRENCY, abs, walkWorkspace } from './fs-shared'

/** An index older than this is rebuilt on the next request, which is still answered from it. */
const REFRESH_AFTER_MS = 10 * 60_000

/** The value one document gives a text property (`null`: too long to offer). */
interface DocValue {
  dir: string
  value: string | null
}

interface WorkspaceIndex {
  /** What the renderer gets as a whole. */
  index: FrontmatterIndex
  /** Property → its value in each document. Stays in main: it grows with the workspace. */
  texts: Map<string, DocValue[]>
}

function unquoteYamlScalar(raw: string): string {
  const t = raw.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    return t.slice(1, -1)
  }
  return t
}

function bumpValue(
  values: Record<string, Record<string, number>>,
  key: string,
  value: string
): void {
  const v = value.trim()
  if (!v) return
  ;(values[key] ??= {})[v] = (values[key][v] ?? 0) + 1
}

function indexFrontmatterLines(
  lines: string[],
  keys: Record<string, number>,
  values: Record<string, Record<string, number>>
): void {
  let currentKey: string | null = null
  for (const line of lines) {
    const km = /^([^\s#][^:]*?):(?:\s+(.*))?$/.exec(line)
    if (km && !/^\s/.test(line)) {
      const key = unquoteYamlScalar(km[1].trim())
      keys[key] = (keys[key] ?? 0) + 1
      currentKey = key
      const rest = (km[2] ?? '').trim()
      if (rest.startsWith('[') && rest.endsWith(']')) {
        for (const item of rest.slice(1, -1).split(',')) bumpValue(values, key, unquoteYamlScalar(item))
      } else if (rest !== '') {
        bumpValue(values, key, unquoteYamlScalar(rest))
      }
    } else if (currentKey && /^\s*-\s+/.test(line)) {
      bumpValue(values, currentKey, unquoteYamlScalar(line.replace(/^\s*-\s+/, '')))
    }
  }
}

/** Read documents with bounded concurrency; an unreadable one is skipped. */
async function readDocs(paths: string[], visit: (path: string, text: string) => void): Promise<void> {
  for (let i = 0; i < paths.length; i += INDEX_WALK_CONCURRENCY) {
    const batch = paths.slice(i, i + INDEX_WALK_CONCURRENCY)
    const texts = await Promise.all(batch.map((p) => fs.readFile(p, 'utf8').catch(() => null)))
    texts.forEach((text, k) => {
      if (text !== null) visit(batch[k], text)
    })
  }
}

/** Collects the text properties of the whole workspace. */
class TextCollector {
  readonly texts = new Map<string, DocValue[]>()
  private readonly strings = new Map<string, string>()
  private readonly seen = new Set<string>()

  add(path: string, props: TextProp[]): void {
    const dir = dirname(path)
    // A workspace holds copies of the same documents (git worktrees, copied skills). A copy keeps
    // its file and folder name, so one value of such a pair counts once: copies would otherwise make
    // every title repeat.
    const doc = `${basename(dir)}/${basename(path)}`
    for (const { key, value } of props) {
      if (value !== null) {
        const id = `${doc}\0${key}\0${value}`
        if (this.seen.has(id)) continue
        this.seen.add(id)
      }
      const k = this.own(key)
      const docs = this.texts.get(k)
      const entry = { dir, value: value === null ? null : this.own(value) }
      if (docs) docs.push(entry)
      else this.texts.set(k, [entry])
    }
  }

  /** One shared copy of a string cut out of a document. A plain slice would keep the text of the
   *  whole document in memory for as long as the index lives. */
  private own(s: string): string {
    let owned = this.strings.get(s)
    if (owned === undefined) {
      owned = Buffer.from(s, 'utf8').toString('utf8')
      this.strings.set(owned, owned)
    }
    return owned
  }
}

async function buildWorkspaceIndex(root: string): Promise<WorkspaceIndex> {
  const keys: Record<string, number> = {}
  const values: Record<string, Record<string, number>> = {}
  const collector = new TextCollector()
  // T-091 — shared bounded-concurrency walk, then bounded-concurrency reads. Collecting the
  // paths first keeps the two I/O phases (metadata / content) from serializing behind each other.
  const mdFiles: string[] = []
  await walkWorkspace(root, new Set(INDEX_IGNORE_NAMES), (dirAbs, entries) => {
    for (const entry of entries) {
      if (entry.isFile() && isMarkdownPath(entry.name)) {
        mdFiles.push(join(dirAbs, entry.name))
      }
    }
  }, root)
  await readDocs(mdFiles, (path, text) => {
    const lines = frontmatterLines(text)
    if (!lines) return
    indexFrontmatterLines(lines, keys, values)
    collector.add(path, textProps(lines))
  })
  return { index: { keys, values }, texts: collector.texts }
}

/** The value `key` has in each document of a folder (not of its sub-folders), read from disk now. */
async function folderValues(
  dir: string,
  key: string
): Promise<Array<{ name: string; value: string | null }>> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const paths = entries
    .filter((e) => e.isFile() && isMarkdownPath(e.name))
    .map((e) => join(dir, e.name))
  const found: Array<{ name: string; value: string | null }> = []
  await readDocs(paths, (path, text) => {
    const prop = textProps(frontmatterLines(text) ?? []).find((p) => p.key === key)
    if (prop) found.push({ name: basename(path), value: prop.value })
  })
  return found
}

/** The workspace frontmatter index, cached and keyed by root (built lazily on the first request
 *  after a workspace switch, refreshed behind an answer once it is old). */
class FmIndex {
  private cache: { root: string; builtAt: number; built: Promise<WorkspaceIndex> } | null = null
  private refreshing = false

  async get(root: string): Promise<FrontmatterIndex> {
    return (await this.workspace(root)).index
  }

  /** The values to offer for the text property `key` of the document `path` (workspace-relative; an
   *  absolute path is a document outside the workspace, which has no folder in it). The folder is
   *  read on every call, so a value just saved beside the document is there. */
  async valuesFor(root: string, path: string, key: string): Promise<string[]> {
    const doc = isAbsolute(path) ? null : abs(path)
    const dir = doc === null ? null : dirname(doc)
    const [near, workspace] = await Promise.all([
      dir === null ? [] : folderValues(dir, key),
      this.workspace(root)
    ])
    const isOwn = (d: { name: string }): boolean => doc !== null && d.name === basename(doc)
    return valuesToOffer({
      own: near.filter(isOwn).map((d) => d.value),
      folder: near.filter((d) => !isOwn(d)).map((d) => d.value),
      rest: (workspace.texts.get(key) ?? []).filter((d) => d.dir !== dir).map((d) => d.value)
    })
  }

  private workspace(root: string): Promise<WorkspaceIndex> {
    const cached = this.cache
    if (cached?.root !== root) {
      const fresh = { root, builtAt: Date.now(), built: buildWorkspaceIndex(root) }
      this.cache = fresh
      fresh.built.catch(() => {
        if (this.cache === fresh) this.cache = null
      })
      return fresh.built
    }
    if (!this.refreshing && Date.now() - cached.builtAt > REFRESH_AFTER_MS) {
      void this.refresh(cached)
    }
    return cached.built
  }

  private async refresh(old: NonNullable<FmIndex['cache']>): Promise<void> {
    this.refreshing = true
    try {
      const next = await buildWorkspaceIndex(old.root)
      if (this.cache === old) {
        this.cache = { root: old.root, builtAt: Date.now(), built: Promise.resolve(next) }
      }
    } catch {
      // The old index stays; the next request tries again.
    } finally {
      this.refreshing = false
    }
  }
}

export const fmIndex = new FmIndex()
