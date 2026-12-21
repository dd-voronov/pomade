// Pomade — E-037: read-only history queries for the Git panel and the commit-details tab. Every
// call is one bounded git invocation through the injected runner (`runGit`: no optional locks,
// never prompts, timeout) — History is paged, so no call ever walks the whole log.
//
//   readLog(run, cwd, { all, skip })   one page of the branch's line: `--first-parent` (one row per
//                                      landed piece of work) or every commit — from where the branch
//                                      meets its upstream, so commits not pushed yet are left out
//   readUnpushed(run, cwd)             the commits the upstream lacks (`@{upstream}..HEAD`), capped
//   readMergeInner(run, cwd, hash)     the commits a merge brought in (`<hash>^@ ^<hash>^1`)
//   readCommit(run, cwd, hash)         header, full message, changed files vs the first parent, and
//                                      the branch it is on
//   readFileLog(run, cwd, path, opts) one file's history for Document history: the commits that touched
//                                      it (renames followed), first-parent or every commit
//   readRevisionFile(run, runBuf, …)   a file at a revision for the comparison tab — absent, binary
//                                      and over-2-MB answered without reading the content
//   findRevisionBlob(run, cwd, …)      where that content is, whatever it is: for one that is drawn, not read
//   readRefs(run, cwd)                 the names at each commit (branches, remotes, tags) for the
//                                      rows' ref chips — read apart from the pages, so a branch or
//                                      tag made later shows without reloading History
//
// T-338 — which branch a commit came in on. Git records no branch per commit; the readers name the
// one the merge that brought a commit onto the current branch's line names (`mergedBranch`). That
// merge comes from `git name-rev` against the current branch (`main~1^2~1` → the merge `main~1`),
// one call per page; a first-parent page needs none (every row is the branch's own).

import { COMPARE_MAX_BYTES, type RevisionFile, type RevisionInfo } from '@shared/compare'
import {
  COMMIT_FILES_LIMIT,
  DETAILS_FORMAT,
  FILE_LOG_FORMAT,
  LOG_FORMAT,
  LOG_PAGE_SIZE,
  MERGE_INNER_LIMIT,
  UNPUSHED_LIMIT,
  parseCommitFiles,
  parseCommitHeader,
  parseFileLog,
  parseLog,
  parseRefs,
  landingMergeRev,
  mergedBranch,
  nameRevBranch,
  REFS_ARGS,
  RENAME_SIMILARITY,
  textSimilarity,
  type CommitBranch,
  type CommitDetails,
  type CommitSummary,
  type FileLogPage,
  type LogPage,
  type RefMap
} from '@shared/git-history'

export type GitRunner = (cwd: string, args: readonly string[]) => Promise<string>
export type GitBufferRunner = (cwd: string, args: readonly string[]) => Promise<Buffer>

/** Bytes sniffed for a NUL to call a file binary (git's own heuristic window). */
const BINARY_SNIFF = 8000

/** A full or abbreviated object name — the only revision form these queries accept. */
export function isCommitHash(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{7,64}$/.test(s)
}

/** Ask for one more than a page: its presence is the "more" answer, without a count query. */
async function page(run: GitRunner, cwd: string, args: readonly string[], limit: number): Promise<LogPage> {
  const commits = parseLog(await run(cwd, ['log', LOG_FORMAT, '-n', String(limit + 1), ...args]))
  return { commits: commits.slice(0, limit), more: commits.length > limit }
}

/** The checked-out branch; null on a detached HEAD. */
async function currentBranch(run: GitRunner, cwd: string): Promise<string | null> {
  try {
    return (await run(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim() || null
  } catch {
    return null
  }
}

/** A branch name as a `name-rev --refs` pattern that matches only that branch. */
function exactRef(branch: string): string {
  return `refs/heads/${branch.replace(/[\\*?[]/g, (c) => `\\${c}`)}`
}

/** `git name-rev` names of `hashes` against the refs `pattern` matches, in order; null where a
 *  commit has none. A failure names nothing. */
async function nameRevs(run: GitRunner, cwd: string, hashes: readonly string[], pattern: string): Promise<(string | null)[]> {
  if (hashes.length === 0) return []
  let out: string
  try {
    out = await run(cwd, ['name-rev', '--name-only', `--refs=${pattern}`, ...hashes])
  } catch {
    return hashes.map(() => null)
  }
  const lines = out.split('\n')
  return hashes.map((_, i) => {
    const name = (lines[i] ?? '').trim()
    return name && name !== 'undefined' ? name : null
  })
}

/** The subjects of the commits at `revs` (name-rev names), by rev. A failure answers none. */
async function subjectsOf(run: GitRunner, cwd: string, revs: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(revs)]
  if (unique.length === 0) return out
  try {
    const hashes = (await run(cwd, ['rev-parse', ...unique])).split('\n').map((l) => l.trim())
    const subjects = new Map(
      parseLog(await run(cwd, ['log', LOG_FORMAT, '--no-walk', ...new Set(hashes.filter((h) => isCommitHash(h))), '--'])).map((c) => [c.hash, c.subject])
    )
    unique.forEach((rev, i) => {
      const subject = subjects.get(hashes[i] ?? '')
      if (subject !== undefined) out.set(rev, subject)
    })
  } catch {
    /* unnamed: the rows keep their plain line */
  }
  return out
}

/** T-338 — `on` and `merged` for commits of the current branch's history. `walk` = the page may
 *  hold commits a merge brought in (every commit, a merge's inner commits): their merges are found
 *  with `name-rev`; without it every commit is the branch's own and only merges are read. */
async function withBranches<T extends CommitSummary>(run: GitRunner, cwd: string, commits: T[], walk: boolean): Promise<T[]> {
  if (commits.length === 0 || (!walk && !commits.some((c) => c.parents.length > 1 && mergedBranch(c.subject)))) return commits
  const head = await currentBranch(run, cwd)
  const names = walk && head ? await nameRevs(run, cwd, commits.map((c) => c.hash), exactRef(head)) : commits.map(() => null)
  const landing = names.map((n) => (n === null ? null : landingMergeRev(n)))
  const subjects = await subjectsOf(run, cwd, landing.filter((r): r is string => r !== null))
  return commits.map((c, i) => {
    const rev = landing[i]
    const came = rev === null ? undefined : mergedBranch(subjects.get(rev) ?? '')?.branch
    let next: T = came !== undefined && came !== head ? { ...c, on: came } : c
    const merged = c.parents.length > 1 ? mergedBranch(c.subject) : null
    if (merged) {
      const into = merged.into ?? came ?? head ?? undefined
      next = { ...next, merged: into === undefined ? { branch: merged.branch } : { branch: merged.branch, into } }
    }
    return next
  })
}

/** T-338 — the branch a commit-details tab names: the current branch when it has the commit, else
 *  a local branch that has it; `via` the branch the merge that brought it there names. */
async function commitBranch(run: GitRunner, cwd: string, hash: string): Promise<CommitBranch | undefined> {
  const head = await currentBranch(run, cwd)
  const name = (head === null ? null : (await nameRevs(run, cwd, [hash], exactRef(head)))[0]) ?? (await nameRevs(run, cwd, [hash], 'refs/heads/*'))[0]
  if (name === null) return undefined
  const branch = nameRevBranch(name)
  const rev = landingMergeRev(name)
  const via = rev === null ? undefined : mergedBranch((await subjectsOf(run, cwd, [rev])).get(rev) ?? '')?.branch
  return via !== undefined && via !== branch ? { name: branch, via } : { name: branch }
}

/** T-338 — the names at each commit. A repository whose refs cannot be read has none. */
export async function readRefs(run: GitRunner, cwd: string): Promise<RefMap> {
  try {
    return parseRefs(await run(cwd, REFS_ARGS))
  } catch {
    return {}
  }
}

/** Where History starts. A branch with an upstream: the merge bases of HEAD and the upstream —
 *  exactly the commits both have, so the ones not pushed yet (their own group) are left out; [] when
 *  the two share no commit. No upstream (or a detached HEAD): HEAD. */
async function historyStarts(run: GitRunner, cwd: string): Promise<string[]> {
  try {
    await run(cwd, ['rev-parse', '--verify', '--quiet', '@{upstream}'])
  } catch {
    return ['HEAD']
  }
  try {
    return (await run(cwd, ['merge-base', '--all', 'HEAD', '@{upstream}'])).split('\n').filter((h) => isCommitHash(h))
  } catch {
    return []
  }
}

export async function readLog(
  run: GitRunner,
  cwd: string,
  opts: { all: boolean; skip: number }
): Promise<LogPage> {
  const skip = Math.max(0, Math.floor(opts.skip))
  const starts = await historyStarts(run, cwd)
  if (starts.length === 0) return { commits: [], more: false }
  const p = await page(run, cwd, [...(opts.all ? [] : ['--first-parent']), `--skip=${skip}`, ...starts, '--'], LOG_PAGE_SIZE)
  return { ...p, commits: await withBranches(run, cwd, p.commits, opts.all) }
}

/** The commits on the branch its upstream does not have, newest first, every commit (merges
 *  included — the count matches the head's ↑n), capped at `UNPUSHED_LIMIT`. No upstream: none. */
export async function readUnpushed(run: GitRunner, cwd: string): Promise<LogPage> {
  try {
    await run(cwd, ['rev-parse', '--verify', '--quiet', '@{upstream}'])
  } catch {
    return { commits: [], more: false }
  }
  const p = await page(run, cwd, ['@{upstream}..HEAD', '--'], UNPUSHED_LIMIT)
  return { ...p, commits: await withBranches(run, cwd, p.commits, true) }
}

/** A path inside the repo: relative, no `..` segment. */
function checkRepoPath(pathInRepo: string): void {
  if (!pathInRepo || pathInRepo.startsWith('/') || pathInRepo.split('/').includes('..')) {
    throw new Error('Not a path in this repository.')
  }
}

/** Candidates compared and the largest one read when looking for where a moved file came from. */
const RENAME_CANDIDATES = 50
const RENAME_MAX_BYTES = 512 * 1024

const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, BINARY_SNIFF).includes(0)

/** The committed path (of `candidates`, files deleted in the working tree) that `working` was moved
 *  from: the one with the same bytes, of any size, else the most similar text, if at least
 *  `RENAME_SIMILARITY` of it is unchanged. Binary files have no lines to tell a similar one by. */
async function findRenameSource(
  run: GitRunner,
  runBuf: GitBufferRunner,
  cwd: string,
  working: Buffer,
  candidates: readonly string[]
): Promise<string | null> {
  const text = isBinary(working) ? null : working.toString('utf8')
  let best: { path: string; score: number } | null = null
  for (const path of candidates.slice(0, RENAME_CANDIDATES)) {
    try {
      const spec = `HEAD:${path}`
      const size = Number((await run(cwd, ['cat-file', '-s', spec])).trim())
      if (size !== working.length && (text === null || size > RENAME_MAX_BYTES)) continue
      const bytes = await runBuf(cwd, ['cat-file', 'blob', spec])
      if (bytes.equals(working)) return path
      if (text === null || size > RENAME_MAX_BYTES || isBinary(bytes)) continue
      const score = textSimilarity(bytes.toString('utf8'), text)
      if (score >= RENAME_SIMILARITY && (!best || score > best.score)) best = { path, score }
    } catch {
      /* not in HEAD: no candidate */
    }
  }
  return best?.path ?? null
}

export interface FileLogOptions {
  all: boolean
  skip: number
  /** Read the history of this committed path instead (a file moved without git knowing; the
   *  answer to the first page's `renamedFrom`, or git's own rename source). */
  via?: string
  /** Repo-relative paths deleted in the working tree: when the file has no history of its own,
   *  the one it was moved from is looked for among them. */
  candidates?: readonly string[]
  /** The file's current content (to find it among the candidates); null when it cannot be read. */
  readWorking?: () => Promise<Buffer | null>
}

/** One page of the commits that touched `pathInRepo`, newest first, following the file across
 *  renames. A file git does not know as renamed (moved by a plain rename) has no history under its
 *  new name; its first page then looks for the committed path it was moved from. A repository with
 *  no commits yet has no history. */
export async function readFileLog(
  run: GitRunner,
  runBuf: GitBufferRunner,
  cwd: string,
  pathInRepo: string,
  opts: FileLogOptions
): Promise<FileLogPage> {
  checkRepoPath(pathInRepo)
  if (opts.via !== undefined) checkRepoPath(opts.via)
  const skip = Math.max(0, Math.floor(opts.skip))
  const pageOf = async (path: string): Promise<FileLogPage> => {
    const args = [
      'log',
      FILE_LOG_FORMAT,
      '--follow',
      '--name-status',
      '-z',
      ...(opts.all ? [] : ['--first-parent']),
      `--skip=${skip}`,
      '-n',
      String(LOG_PAGE_SIZE + 1),
      'HEAD',
      '--',
      path
    ]
    let stdout: string
    try {
      stdout = await run(cwd, args)
    } catch {
      return { commits: [], more: false }
    }
    const commits = parseFileLog(stdout, path)
    return { commits: await withBranches(run, cwd, commits.slice(0, LOG_PAGE_SIZE), opts.all), more: commits.length > LOG_PAGE_SIZE }
  }
  if (opts.via !== undefined) return { ...(await pageOf(opts.via)), renamedFrom: opts.via }
  const own = await pageOf(pathInRepo)
  if (own.commits.length > 0 || skip > 0 || !opts.candidates?.length || !opts.readWorking) return own
  const working = await opts.readWorking()
  if (working === null) return own
  const from = await findRenameSource(run, runBuf, cwd, working, opts.candidates)
  return from === null ? own : { ...(await pageOf(from)), renamedFrom: from }
}

export async function readMergeInner(run: GitRunner, cwd: string, hash: string): Promise<LogPage> {
  if (!isCommitHash(hash)) throw new Error('Not a commit.')
  const p = await page(run, cwd, [`${hash}^@`, `^${hash}^1`, '--'], MERGE_INNER_LIMIT)
  return { ...p, commits: await withBranches(run, cwd, p.commits, true) }
}

export async function readCommit(run: GitRunner, cwd: string, hash: string): Promise<CommitDetails> {
  if (!isCommitHash(hash)) throw new Error('Not a commit.')
  let header: ReturnType<typeof parseCommitHeader>
  try {
    header = parseCommitHeader(await run(cwd, ['show', '-s', DETAILS_FORMAT, hash, '--']))
  } catch {
    header = null
  }
  if (!header) throw new Error(`Commit ${hash.slice(0, 7)} is not in this repository.`)
  const range = header.parents.length > 0 ? [header.parents[0], header.hash] : ['--root', header.hash]
  const base = ['diff-tree', '-r', '-z', '-M', '--no-commit-id']
  const [nameStatus, numstat] = await Promise.all([
    run(cwd, [...base, '--name-status', ...range]),
    run(cwd, [...base, '--numstat', ...range])
  ])
  const files = parseCommitFiles(nameStatus, numstat)
  const branch = await commitBranch(run, cwd, header.hash)
  const details: CommitDetails =
    files.length > COMMIT_FILES_LIMIT ? { ...header, files: files.slice(0, COMMIT_FILES_LIMIT), totalFiles: files.length } : { ...header, files }
  return branch ? { ...details, branch } : details
}

/** A file at a revision, found but not read: `spec` names its content to `git cat-file blob`. */
export type RevisionBlob =
  | { kind: 'blob'; spec: string; size: number; commit: RevisionInfo }
  | Extract<RevisionFile, { kind: 'absent' | 'no-revision' }>

/** `rev` (a hash or `HEAD`) and a repo-relative path → where the file's content at that revision is. */
export async function findRevisionBlob(run: GitRunner, cwd: string, rev: string, pathInRepo: string): Promise<RevisionBlob> {
  if (rev !== 'HEAD' && !isCommitHash(rev)) return { kind: 'no-revision' }
  checkRepoPath(pathInRepo)
  let commit: ReturnType<typeof parseLog>[number] | undefined
  try {
    commit = parseLog(await run(cwd, ['log', LOG_FORMAT, '-n', '1', rev, '--']))[0]
  } catch {
    commit = undefined
  }
  if (!commit) return { kind: 'no-revision' }
  const info = { hash: commit.hash, date: commit.date, subject: commit.subject }
  const spec = `${commit.hash}:${pathInRepo}`
  let size: number
  try {
    size = Number((await run(cwd, ['cat-file', '-s', spec])).trim())
  } catch {
    return { kind: 'absent', commit: info }
  }
  return Number.isFinite(size) ? { kind: 'blob', spec, size, commit: info } : { kind: 'absent', commit: info }
}

/** The file's text at that revision. */
export async function readRevisionFile(
  run: GitRunner,
  runBuf: GitBufferRunner,
  cwd: string,
  rev: string,
  pathInRepo: string
): Promise<RevisionFile> {
  const found = await findRevisionBlob(run, cwd, rev, pathInRepo)
  if (found.kind !== 'blob') return found
  const { spec, size, commit } = found
  if (size > COMPARE_MAX_BYTES) return { kind: 'too-big', size, commit }
  const bytes = await runBuf(cwd, ['cat-file', 'blob', spec])
  if (isBinary(bytes)) return { kind: 'binary', size: bytes.length, commit }
  return { kind: 'text', content: bytes.toString('utf8'), commit }
}
