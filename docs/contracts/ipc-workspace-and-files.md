---
doc: docs/contracts/ipc-workspace-and-files.md
audience: engineers
holds: the workspace, state, workspaceUi and fs IPC namespaces — workspace root and config, the workspace lock, per-project state, file reads/writes/copies, the outside-workspace doors, watchers, the name and frontmatter indexes
kind: reference
---

# IPC: workspace, state, workspaceUi, fs

All paths are **workspace-relative** and escape-guarded in main (`fs-shared.ts#abs` rejects a path
that resolves outside the root) unless the method says *absolute*. The `…Outside` doors are the only
channels that touch a path outside the workspace; each requires an absolute path (`requireAbs`), so
a relative `../` can never be laundered through them.

## `workspace` — the root and `workspace.json`

```ts
pick(): Promise<string | null>
get(): Promise<{ root: string | null; config: WorkspaceConfig }>
saveConfig(config: WorkspaceConfig): Promise<void>
pickRoot(): Promise<string | null>
change(root: string): Promise<{ root: string | null; config: WorkspaceConfig }>
```

- The root: `POMADE_MAIN_WORKSPACE` wins, else `app.json`'s `workspaceRoot`; a dev Pomade refuses
  the installed Pomade's workspace (exit 1, [test-hooks](./test-hooks.md) "Main inputs"). Setting a root bootstraps
  `.pomade/` with a `.gitignore` holding `state/`.
- `pick` — a native folder dialog that **commits** the choice (first run). `pickRoot` — an
  unconstrained folder dialog that only **returns** the path. `change(root)` commits a switch:
  `flushPendingWrites()` → the `config-store.onWorkspaceTeardown` hooks (kill every PTY, stop the
  tree and open-doc watchers, drop the name index, stop git state and local history, end app
  frames' watches, clear the bus's sticky `pomade.ready`) → set, bootstrap and persist the root →
  the `onWorkspaceReady` hooks (warm the name index, scrollback GC, restart git state, local
  history and with-Pomade backends, refresh commands) → the new `get()`. `pick` fires the ready
  hooks too. The caller flushes the old workspace's renderer state first (`workspace-store.changeWorkspace`,
  [stores](./stores.md)). A workspace switch and a project deletion are the only paths that kill PTYs.
- Every root is **claimed** before it opens — at start, by `pick`, and by `pickRoot` for a folder
  other than the open one (see "The workspace lock" below). `pick` and `pickRoot` return only a
  root this Pomade may open (`null` when the user chose another workspace and then cancelled);
  `change` lets go of the old root's lock and takes the new one's unless another Pomade holds it.
- `saveConfig` — fire-and-forget into main's debounced, atomic writer (`DEBOUNCE_MS` 500,
  coalesced per file; `flushPendingWrites()` on quit and switch).

## The workspace lock — `.pomade/state/instance.lock`

One Pomade per workspace (`workspace-lock.ts`, decisions in `workspace-lock-core.ts`). The file is
JSON: `{ pid, build: 'stable' | 'dev', since, processStartedAt, token, quittingAt? }` (`since`,
`processStartedAt` and `quittingAt` in ms since the epoch; `token` unique per open; `quittingAt` only in the lock
of a Pomade that quits). A reader ignores fields it does not know. It sits under the gitignored
`state/`.

- **Claim.** No lock, or one naming this process → open. A **stale** lock is replaced silently: its
  pid is gone (or a zombie), the pid now belongs to a process started at another time (`ps -o
  stat=,etime=`, 5 s slack), or its holder started before the last boot. A free workspace is created
  exclusively (hard link), so of two Pomades starting at once one gets it. A file that is no lock
  (torn, hand-edited) is replaced. A workspace Pomade cannot write the lock into opens unlocked.
- **The mark of a quit.** `markLocksQuitting()`, the first step of `will-quit`, adds `quittingAt` to every
  lock this Pomade holds, only while the file still names its token; the other fields stay as they are on
  disk. By then nothing can stop the quit: the question is answered, unsaved documents are settled and
  every window has closed.
- **Held by a Pomade that quits** (`quittingAt` present), found at start (`resolveRoot`) → no window, no
  question: the new Pomade looks every 200 ms until the holder's process is gone, then takes the
  workspace. A holder that dies meanwhile is replaced at once. The wait ends `QUIT_WAIT_MAX_MS` after the
  mark — the backends' longest stop (`STOP_ALL_MAX_MS`, 22 s), the exit deadline (3 s) and 5 s of
  reserve; a holder still there then raises the alert below. A folder picked in a running Pomade raises it
  at once.
- **Held** by another live Pomade → a native alert, before anything of the workspace is read or
  written: "This workspace is open in another Pomade (dev build, since 14:02)." (`installed build`
  for a packaged holder; a date before the time when it is not today), the folder as its detail;
  buttons `Choose another workspace…` (default and Esc) · `Quit` · `Open anyway`.
  - `Choose another workspace…` → a folder dialog ("Choose another workspace folder"); its choice is
    claimed the same way. Cancel: at start, no workspace (the first-run picker); in a switch, the open
    workspace stays.
  - `Quit` → at start the process ends at once; later the app quits without its quit confirmation.
  - `Open anyway` → a second alert, "Open this workspace anyway?" (`Open anyway` · `Cancel`, Cancel
    the default): Cancel returns to the first alert; Open anyway takes the lock over. The other
    Pomade is not told.
- **Release.** On quit, once the last state write has landed (the end of `will-quit`), and on a switch, for the
  old root. A lock is removed only while it still names this Pomade's token, so a Pomade that was
  taken over leaves the new holder's lock in place.

## `state` — `.pomade/state/<projectId>.json`

```ts
load(projectId: string): Promise<ProjectState | null>
save(projectId: string, state: Partial<ProjectState>): Promise<void>
remove(projectId: string): Promise<void>
```

- `save` merges the partial over main's cached copy (seeded by `load`), then schedules the debounced
  write — each renderer store sends only the fields it owns. `load` defaults `mounts` and
  `collapsedRoots` to `[]`.
- `remove` deletes the file on project teardown: the id must match `^[A-Za-z0-9_-]{1,128}$`
  (one path segment), a missing file resolves, and any queued or in-flight debounced write to that
  path is cancelled and its cache entry dropped, so a save scheduled by the teardown's own tab
  closes cannot resurrect it.

## `workspaceUi` — `.pomade/state/workspace-ui.json`

```ts
load(): Promise<WorkspaceUiState>          // defaults filled; no workspace ⇒ empty state
save(patch: Partial<WorkspaceUiState>): Promise<void>   // merged in main over the last-known state
```

## `fs` — reading and writing

```ts
tree(rootRel: string, depth?: number, opts?: { includeIgnored?: boolean }): Promise<FileNode>
read(rel: string): Promise<string>
write(rel: string, content: string, opts?: { exclusive?: boolean }): Promise<WriteFileResult>
createFile(rel: string): Promise<void>
createDir(rel: string): Promise<void>
exists(rel: string): Promise<boolean>
stat(rel: string): Promise<FileStat>
readDataUrl(rel: string): Promise<string>
copyDir(srcRel: string, destRel: string): Promise<void>
type WriteFileResult = { ok: true } | { ok: false; code: 'EEXIST' }
```

- `tree` — depth-bounded walk. Entries matching `WorkspaceConfig.fileTree.ignore`, and the
  local-history stores, the perf folders and the projects' worktrees folders matched by workspace-relative
  path (`isPomadeDataPath`: `Apps/Pomade/local-history`, `Apps/Pomade/dev/local-history`, `Apps/Pomade/perf`,
  `Apps/Pomade/dev/perf`, any `<project>/.pomade/worktrees` — never a folder merely named so), are
  omitted, or with `includeIgnored` returned with `ignored: true`. A folder listed in
  `fileTree.unwatched` is listed as usual, with `unwatched: true`; the renderer re-reads it (and
  anything inside it) on every expand, since no `fs:changed` names it. A symlink is detected by `lstat`
  (`symlink: true`, `broken: true` when its target is missing); `kind` is the target's. A symlinked
  directory is walked only when it is the explicit root of the call, never followed deeper.
- `write` creates parent folders. With `exclusive` the write uses `wx` and a collision resolves
  `{ ok: false, code: 'EEXIST' }`; every other failure rejects. `createFile` refuses to clobber
  (`wx`); `createDir` is recursive.
- `stat` — `size`, `mtimeMs`, `isFile` from `stat` (the target), `isSymbolicLink` from a parallel
  `lstat` (the path itself); rejects when the path is absent.
- `copyDir` — project templates.

## `fs` — file management

```ts
duplicate(srcRel: string): Promise<string>               // "<name> copy.<ext>", then " copy 2", …
relocate(req: { mode: 'move' | 'copy'; entries: Move[]; onCollision?: 'rename' | 'overwrite' },
         docs: DocsContext): Promise<RelocateResult>     // moves, renames and copies, inside and outside
trash(rel: string): Promise<void>
linkTarget(rel: string): Promise<LinkTarget>
```

- `duplicate` returns the new workspace-relative path.
- `relocate` takes `{ from, to }` entries, each path workspace-relative, or absolute outside the workspace (`absOf`),
  and answers paths the same way: `done` (where each entry landed), `failed` (`{ from, message }`; the others go on),
  and what it did to documents (`along`, `docs`, `problems`: "Documents and their assets" below). The renderer
  calls it only through `editor/assets/relocate.ts`, which keeps the open tabs in step.
- **Collision rules.** `duplicate` and a `copy` are collision-safe: an existing name becomes
  `"<stem> copy<ext>"` / `"<stem> copy N<ext>"` (a folder's whole name is the stem). A `move`
  refuses an existing destination (message contains `already exists`); a no-op to the same
  path is allowed. A `move` with `onCollision: 'rename'` takes the collision-safe name;
  `'overwrite'` replaces a destination **file** with a source **file**, the displaced file going to
  the OS trash, and refuses when either side is a folder. `move` and `copy` refuse a folder into
  itself or a descendant (`Cannot move a folder into itself`).
- `trash` — `shell.trashItem`; nothing is ever `rm`-ed.
- `linkTarget` — `targetAbs` is the realpath of the final target; a broken link returns
  `exists: false` with the `readlink` text resolved against the link's folder; `targetRel` is
  workspace-relative when the target is inside the workspace, else `null`.
- `fs-ops.ts` works on absolute paths (`moveEntry`, `copyEntry`, `duplicateFile`), so collision,
  self-descendant and trash semantics are identical inside and outside the workspace.

## `fs` — outside-workspace doors

```ts
readOutside(absPath: string): Promise<string>
writeOutside(absPath: string, content: string): Promise<void>
statOutside(absPath: string): Promise<FileStat>
treeOutside(absPath: string, depth: number): Promise<FileNode>      // FileNode.paths are absolute
watchOutside(absPath: string): Promise<void>
unwatchOutside(absPath: string): Promise<void>
createFileOutside(absPath: string): Promise<void>                   // refuses to clobber
createDirOutside(absPath: string): Promise<void>                    // recursive, idempotent
duplicateOutside(absPath: string): Promise<string>                  // files only
trashOutside(absPath: string): Promise<void>
linkTargetOutside(absPath: string): Promise<LinkTarget>              // a link under an outside mount
```

- An outside doc is a `DocTab` whose `path` is absolute (a workspace-relative path never starts with
  `/`). The renderer routes a node or doc to the outside door by `path.startsWith('/')`.
- `treeOutside` uses the index ignore set (`INDEX_IGNORE_NAMES`) and rejects when the root is gone
  (the tree's "missing" state).
- `linkTargetOutside` resolves exactly as `linkTarget`; `targetRel` is still workspace-relative when
  the target is inside the workspace. A rejected resolve shows as an error line in the symlink
  popover.
- Outside paths are **tree-display only**: no name index, no frontmatter index, no git discovery.
- Each method is a separate door so it can be reasoned about and disabled independently; there is
  no main-side mount allowlist.

## `fs` — watchers

```ts
watch(rootRel: string): Promise<void>          // → EV 'fs:changed' FsChangedEvent { root: rootRel, changes }
unwatch(rootRel: string): Promise<void>
onChanged(cb: (e: FsChangedEvent) => void): () => void
watchDocs(paths: string[]): Promise<void>      // → EV 'fs:doc-changed' (path); see documents.md
onDocChanged(cb: (path: string) => void): () => void
```

- **One native recursive `fs.watch` per watched root** (FSEvents: one descriptor whatever the tree
  size). Per-directory watchers are forbidden. Events are filtered by `WATCH_IGNORE_NAMES`
  (`shared/ignore-names.ts`, broader than the tree's display list) and, by workspace-relative path,
  by the skipped paths (`main/skipped-paths.ts#isSkippedRel`: the local-history stores, the perf
  folders and the projects' worktrees folders plus the live
  `fileTree.unwatched` list, `shared/skipped-paths.ts#isSkippedPath`) — a write there reaches no tap
  (git state and git metadata, app watches, local history) and no `fs:changed` — and batched per root
  (`shared/change-batch.ts`): the batch closes 180 ms after its last event and never later than
  `BATCH_MAX_WAIT_MS` (1 s) after its first, so a file written continuously cannot hold it off.
- `fs:changed` carries the batch: each changed path (`FsChange`, workspace-relative, absolute under
  an outside mount) with whether it exists when the batch closes. `changes` is `null` when the
  paths are unknown — an event without a path, more than `BATCH_MAX_PATHS` (1000) paths, or an
  outside root's own appearance or removal — and the consumer re-reads everything under `root`.
  Consumers decide by existence, never by the native event kind: macOS reports a plain write as a
  rename. The file tree re-reads a loaded folder only when a path's existence contradicts its
  listing (an entry appeared, disappeared or was renamed); a write to a listed file, or to a name
  the tree hides (an ignored item while ignored items are hidden), reads nothing.
- An in-workspace entry has two kinds of holders: the file tree (`watch` / `unwatch`, idempotent per
  root) and hosted-app `files.watch` holds (counted). The descriptor closes when neither holds it;
  only a tree-held entry broadcasts `fs:changed`. Taps (`tapWorkspaceChanges`, `tapGitMetaChanges`)
  feed app watches and the git-state service from the same descriptors.
- `watchOutside(abs)` opens a recursive watch on the root plus a **non-recursive** watch on its
  nearest existing ancestor (the root's own creation, deletion and rename); events arrive on the
  same `fs:changed`, keyed by the absolute root. Idempotent.
- `watchDocs` is independent of the tree watchers: the open-doc watcher of
  [documents](./documents.md).

## `fs` — pickers

```ts
pickPath(opts?: { directory?: boolean; defaultRel?: string; image?: boolean }): Promise<string | null>
pickImage(): Promise<string | null>
```

`pickPath` refuses a selection outside the workspace. `pickImage` is unconstrained: an image inside
the workspace returns its path; one outside is copied to `.pomade/assets/<16 hex>.<ext>` and the
copy's path returned. `POMADE_PICK_PATH` stubs the dialog ([test-hooks](./test-hooks.md)).

## `fs` — the assets of markdown documents (E-060)

```ts
saveAssets(doc: string, docName: string, sources: AssetSource[]): Promise<AssetLink[]>
pickAssetsFolder(): Promise<string | null>
```

`saveAssets` (`main/asset-files.ts`) saves the files pasted or dropped into the document `doc`
(workspace-relative, or absolute for one outside the workspace) where the settings `assetsPlace` and
`assetsFolder` say, and answers their links in order: `{ name, path }`, the path relative to the document's
folder, or absolute when the two share nothing but `/` (another volume).

- A source is `{ path, inPlace? }`, a file on disk (absolute), or `{ bytes, name, pasted }`, one that is on none.
- **Names** (`shared/assets.ts`): `<own>-<YYYY-MM-DD-HHMMSS>[-<n>]<.ext>`; `<own>` is `docName` for a pasted
  picture, else the file's own name, made safe for a file system and a link. `parseAssetName` recognises one.
  An existing file is never written to: a taken name gets the next `n`.
- A file inside the workspace, the document's folder or the one folder is linked where it is, not copied; so is any
  file with `inPlace`, which the file tree's Copy and drag set.
- All or nothing: a folder among the sources, a source that is gone, a missing or closed target folder reject
  with a message for the user, and what the call had saved is removed. Only the `assets` folder is created.

`pickAssetsFolder` picks the one folder, inside the workspace or outside it, and answers it as `assetsFolder`
holds it; `null` when cancelled. Under test it takes its answer from `__pomadePick` ([test-hooks](./test-hooks.md)).

## `fs` — documents and their assets

```ts
relocate(req, docs: DocsContext): Promise<RelocateResult>            // see "file management"
bringAsset(req: { doc; target; found; mode: 'move' | 'copy' }, docs: DocsContext): Promise<BroughtAsset>
ownAssets(paths: string[], docs: DocsContext): Promise<OwnAsset[]>
trashAssets(assets: string[], deleted: string[], docs: DocsContext): Promise<string[]>   // why each kept one is
type DocsContext = { project: string; unsaved: { path; text }[]; outside: string[] }
type RelinkedDoc = { path; relinks: Record<target, newTarget>; disk: { beforeHash; text; mtimeMs } | null }
```

The decisions are pure, in `shared/asset-moves.ts`; `main/doc-moves.ts` carries them out.

- **Own.** An asset is a document's own when Pomade named it (`parseAssetName`), the document shows it with a working
  `![…](…)` link, it is no symbolic link, and no other document mentions its name.
- **Who mentions it** (`usersOf`). Every markdown file of the workspace is read, and of the outside folders when the
  document is in one, with every unsaved text: the open documents' (`DocsContext.unsaved`) and the recovery
  copies. Any mention counts, percent-encoded or escaped, in a link or not. Version control, packages, caches and Pomade's
  own data are passed by (`NOT_SEARCHED`, `isPomadeDataPath`); an asset there, a folder that cannot be read, or 10 s gone
  (`ASSET_SEARCH_MS`) means "not known", which counts as used.
- **`relocate`.** For documents that come to another folder, by themselves or in a folder: a move brings own assets in the
  document's folder or below it along to the same relative place, unless a file is there; with `assetsPlace: 'folder'` none.
  Then every `![…](…)` link that worked and would not from the new place is written anew, on disk
  (`writeFileAtomic`, mode kept, `noteSaved`). Links of other kinds, broken links and symbolic links to documents stay as
  they are. A copy never takes assets: it links to the originals, or to the copies made with it.
- **`bringAsset`.** Puts the file at the link's own path when that is in the document's folder or below it, else where
  `assetsPlace` says; never over a file. `relinks` are for the document's editor to write; the other documents that show a
  moved file are written by main (`docs`). A move is refused when who uses the file is not known, when
  another document mentions it other than in an image, or has a recovery copy no tab holds.
- **`ownAssets`** answers the own assets that lie outside `paths`; **`trashAssets`** looks once more that nobody
  else uses each.

## `fs` — indexes

```ts
frontmatterIndex(): Promise<FrontmatterIndex>
frontmatterValues(path: string, key: string): Promise<string[]>
probePath(input: string, baseAbs?: string): Promise<PathProbe | null>
findByName(name: string, scope?: NameScope): Promise<string[]>
findByStem(word: string, scope?: NameScope): Promise<string[]>
findDirsBySuffix(token: string, scope?: NameScope): Promise<string[]>
findFilesBySuffix(token: string, scope?: NameScope): Promise<string[]>
findWords(words: string[], scope: NameScope, within?: string[]): Promise<WordMatches[]>
```

- `frontmatterIndex` — key frequencies, and per key value frequencies, over every workspace `.md`
  file's leading `---` block; bounded walk over `INDEX_IGNORE_NAMES`; cached per workspace
  root; a request that finds the cache older than 10 minutes is answered from it and starts a rebuild.
  A stale answer is acceptable (suggestions only).
- `frontmatterValues` — the values to offer for the text or number property `key` of the document `path`
  (workspace-relative; absolute = a document outside the workspace, which gets the workspace's values
  only), at most 100: first those of the other documents in its folder, read from disk on each call, then
  those of the rest of the workspace, from the same cache as `frontmatterIndex`; the most used first in each
  part. Empty when the property's values rarely repeat. The rule:
  [frontmatter-properties](../modules/editor/frontmatter-properties.md) "Value list". Rejects for a relative path that leaves the workspace.
- `probePath` — resolves one token (absolute, `~/…`, or relative to `baseAbs`) and stats it; accepts
  targets **outside** the workspace (read-only). `null` = nothing there. `abs` is the realpath,
  `isSymbolicLink` is one `lstat` of the raw path.
- The five `find*` methods read **one name index**: files and directories keyed by lowercased
  basename and by lowercased basename-minus-extension. Built eagerly when a root is set
  (`warmNameIndex()` at boot and on switch), kept fresh by one index-owned recursive watcher
  (dirty folders, 200 ms debounce, re-read only those) plus a full rebuild every 5 minutes; if the
  watcher fails it degrades to lazy build with a 30 s TTL. Walk ignores = the workspace's ignored items plus
  `INDEX_IGNORE_NAMES`, plus the skipped paths — local-history stores and unwatched folders — by
  path (`walkWorkspace`'s `workspaceRoot`, `isSkippedAbs`; the index watcher and reconcile too, and
  the frontmatter index walk). config-store sets the unwatched list at activation and on every
  `workspace.saveConfig`; a folder entering or leaving it marks its parent dirty, so the index purges
  or walks it in at once. Each key holds every match. Matching is case-insensitive (`toLowerCase()`,
  no locale collation). Results come nearest first: inside `scope.project`, then inside a folder of
  `scope.group`, then the rest of the workspace (`NameScope` from `pomade-kit/protocol`; the renderer
  builds it with `nameScope` from the project in front and its top-level group, sub-groups included —
  `stores/name-scope.ts`; absent = the Workspace project, one level); within a level exact case
  first, then walk order (stable); cut at 20 (`FIND_BY_NAME_MAX`), the nearest level filling first
  (`rankNameMatches`). Zero results ⇒ not a link; one ⇒ open; many ⇒ the picker.
  - `findByName` — basename match. `findByStem` — stem match, then files named exactly `word`.
  - `findDirsBySuffix` — directories whose path ends with the token's full trailing segments.
    `findFilesBySuffix` — files likewise, matched on whole segments (`docs-reviewed/x.md` never
    matches `session-docs-reviewed/x.md`); a trailing slash returns none.
  - `findWords` — the Host API's `files.findByName` (the renderer's delegated call): each word
    answered on its own by `pomade-kit/protocol`'s word rules (`parseNameWord`, `nameWordMatcher`: a
    name, an extension-less name, a path's last segments; a trailing `/` = folders only), with each
    match's `kind` and `level`, `more` when the word had more than 20; `within` (workspace-relative
    folders, `''` = everything) keeps only matches inside them. A word asked twice is looked up once.
- Main diagnostics only: `globalThis.__pomadeNameIndex` (`builds`, `patches`, `watching`,
  `lastBuildMs`, `files`, `dirs`) and `globalThis.__pomadeNameIndexRewalk()`.

Tickets: E-004, E-006, E-008, E-012, E-014, E-016, E-020, E-021, E-026, T-019, T-091, T-102, T-131, T-133, T-156, T-188, T-400.
