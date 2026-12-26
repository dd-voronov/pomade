---
doc: docs/contracts/documents.md
audience: engineers
holds: the document-version surface — the open-doc watcher (rule 8), recovery copies and discarded drafts, local history, comparison sources, the Document history model, version tabs, doc channels and the EditorController
kind: reference
---

# Documents: watcher, recovery, local history, versions

**Rule 8 — the file on disk is the truth.** Pomade never holds a document's text anywhere a writer
can miss it: every open doc's path is watched, every write (Pomade's, an agent's, an app's) is
reported, and an unsaved buffer is copied to user data. None of this writes into the workspace.

## Open-doc watcher

```ts
fs.watchDocs(paths: string[]): Promise<void>      // replace the watched set; ws-relative or absolute; '' ignored
fs.onDocChanged(cb: (path: string) => void): () => void   // EV 'fs:doc-changed', path as declared
```

- Main `doc-watch.ts`, separate from the tree watchers: one **non-recursive** `fs.watch` per distinct
  parent folder (`file-watch.ts`), debounced per doc (120 ms). Stopped on workspace teardown.
- It reports every writer, Pomade included. The renderer filters Pomade's own writes by the doc's
  sync point: `writeTo` sets the sync hash to the bytes it is about to write **before** the write
  (restored on failure).
- Renderer: `modules/editor/open-doc-watch.ts` (`startOpenDocWatch`, mounted once) declares every
  doc tab's path in every project plus every comparison's `file`/`disk` path, and fans the event out
  through one listener.
- Diagnostic: `globalThis.__pomadeDocWatch.dirs` — descriptors held.

## Recovery copies and discarded drafts (`shared/recovery.ts`, main `recovery-store.ts`)

```ts
recovery.put(rec: RecoveryPut): Promise<void>           // store (replace) the doc's copy
recovery.get(path: string, tabId: string): Promise<RecoveryRecord | null>
recovery.remove(path: string, tabId: string): Promise<void>
recovery.keepDraft(draft: DraftPut): Promise<void>      // keep a draft, then drop the copy
recovery.drafts(path?: string): Promise<DiscardedDraft[]>   // current workspace, newest first
recovery.discardedFiles(): Promise<DiscardedFile[]>      // the Git panel's Discarded rows: files not back
recovery.markRestored(path: string): Promise<void>       // a restore from Document history: stamps restoredAt
recovery.forgetDiscarded(path: string): Promise<void>    // Forget: delete the path's git-discard drafts and copies
recovery.pictureCopies(path: string): Promise<DiscardedCopy[]>   // a raster's kept copies up to 32 MB, newest first; else []
recovery.restoreDiscarded(path: string, id: string, beside?: boolean): Promise<DiscardRestore>   // Restore file

interface SyncPoint { mtimeMs: number; hash: string }
interface RecoveryRecord { workspace; path /* '' = Untitled */; tabId; title; content; savedAt; base: SyncPoint | null; stretchId }
interface DiscardedDraft { id /* = stretch id */; workspace; path; tabId; title; content; discardedAt; reason: DraftReason; restoredAt?: number }
interface DiscardedFile { path; at /* newest discard */; count; copies: DiscardedCopy[]; inHistory: boolean }
interface DiscardedCopy { id; path; discardedAt; reason: 'git-discard' | 'git-discard-staged'; size }
type DiscardRestore = { kind: 'restored'; path } | { kind: 'taken'; beside: string /* a free name next to it */ }
type DraftReason = 'close' | 'quit' | 'recovery-discard' | 'load-disk' | 'git-discard' | 'git-discard-staged' | 'replaced'
type RecoveryPut = Omit<RecoveryRecord, 'workspace'>
interface DraftPut { id; path; tabId; title; content; reason; recoveryPath?: string }
```

- A doc is keyed by the current workspace plus `path:<path>`, or `untitled:<tabId>` for an Untitled
  doc (`docKeyOf`, `recoveryKey`, `recoveryFileName`).
- Files: `<userData>/recovery/buffers/<key>.json` (one copy per dirty doc) and
  `<userData>/recovery/drafts/<key>.json` (one per editing stretch — discarding the same stretch
  twice overwrites). Atomic writes, one FIFO queue per file. `keepDraft` writes the draft, then
  removes the copy under `recoveryPath ?? path`. `pruneDrafts()` runs once per launch (TTL
  `DRAFT_TTL_MS` = 7 days, every workspace). `measureDrafts(before)` / `purgeDrafts(before)` (T-234):
  the current workspace's drafts discarded before `before` (`draftsBefore`), sized by their files.
- `RECOVERY_DEBOUNCE_MS` = 2000: the copy is taken that long after the last edit while dirty,
  removed on clean, moved on a path retarget. `flushAllRecovery()` runs inside the quit flush.
- Pure verdicts: `contentHash` (cyrb53, hex); `syncVerdict(sync, disk)` → `in-sync` | `needs-hash` |
  `changed` | `missing` (same mtime ⇒ in sync; a differing mtime is decided by the bytes' hash);
  `recoveryVerdict(base, diskHash)` → `recovered` | `changed`; `isGitDiscard(reason)`.

### Copies of discarded files (main `discarded-copies.ts`)

- What a git discard keeps that is no draft text: `<userData>/recovery/discarded/<key>.bin` (the exact bytes) +
  `<key>.json` (`CopyRecord`: workspace, path, reason, size, SHA-256, permission bits, `discardedAt`, `restoredAt?`),
  the record written last. A folder of its own: `recovery/drafts/` holds only texts, as earlier builds read it.
- `keepCopies` streams each source to a temporary file, flushes it, reads it back and compares the hash, then names
  it; all or none. Kept `DRAFT_TTL_MS`; expired ones go at launch (`pruneDrafts`) and before a copy is kept. A
  younger one never goes to make room: over `DISCARD_SPACE_BYTES` in the workspace it refuses.
- `restoreDiscarded` streams the copy beside the target, checks its hash, sets its permissions and links it into place,
  so a file that is there is never replaced (`taken`); `beside` writes `<name> (discarded).<ext>`, then `(discarded 2)`.
- In Document history a raster's copies are its `draft` sources; its bytes come from `pictures.version({ kind:
  'discarded', path, id })`, and `pictures.restore` puts one back. `measureDrafts` / `purgeDrafts` count and delete copies too.

## Local history (`shared/local-history.ts`, main `local-history*.ts`)

```ts
localHistory.list(path: string): Promise<SnapshotRef[]>     // current workspace, newest first
localHistory.read(path: string, id: string): Promise<string | null>   // null = no longer kept, or a picture's
localHistory.keep(path: string): Promise<boolean>
localHistory.previewPurge(group: PurgeGroup, olderThanDays: number): Promise<PurgePreview>
localHistory.purge(group: PurgeGroup, before: number): Promise<RemovalSize>
localHistory.previewCap(kind: VersionKind, capMb: number): Promise<RemovalSize>
localHistory.used(): Promise<Record<VersionKind, number>>            // the bytes each kind takes
localHistory.diskHash(path: string): Promise<string | null>          // of a picture on disk; null = too large, or a text
localHistory.onChanged(cb: (path: string) => void): () => void       // EV 'localHistory:changed'

type VersionKind = 'text' | 'pictures'           // versionKind(path)
type SnapshotOrigin = 'disk' | 'saved' | 'renamed'
interface SnapshotEntry { at; hash; size; origin; from?: string /* a rename's old path */ }
interface SnapshotRef extends SnapshotEntry { id: string /* `${at}-${hash}` */ }
type PurgeGroup = 'local' | 'discarded'          // Document history's group ids
interface RemovalSize { versions: number; bytes: number }
interface PurgePreview extends RemovalSize { group: PurgeGroup; before: number /* epoch ms */ }
```

- Paths are workspace-relative. `keep(path)` snapshots the current content now, no quiet window:
  true when that content is the path's newest snapshot afterwards; false when local history does
  not keep the file (absolute path, not trackable, ignored by git, empty, missing).
- Two kinds: `'pictures'` are the types of `PICTURE_EXTS` that are no text (`isRasterPath`); an SVG is a
  `'text'`. Each kind has its own store and cap. Limits: `SNAPSHOT_TTL_MS` 7 days, `MAX_FILE_BYTES` 2 MB for a
  text and 32 MB for a picture (`PICTURE_VERSION_MAX_BYTES`: every kept version can be drawn),
  `SNAPSHOT_CAP_BYTES` 256 MB for each kind (tunable in tests). `isTrackablePath(rel)` excludes `node_modules`, `.git`, `.pomade`,
  binary/generated extensions, backup and temp names; `looksBinary` = a NUL in the first 8000 bytes.
- Recording: `startLocalHistory()` holds one app-style watch on the workspace root
  (`holdAppWatch('')`) and taps its raw changes; per path (debounced by `PathScheduler`: quiet window
  1500 ms, max wait 20 s, bounded pool, excess paths dropped): cheap filters → version rule → stat
  → (streaming file: stop, unread) → read → UTF-8/NUL check → newest-hash check → burst count →
  `git check-ignore` → `record` (`'disk'`). A picture is hashed instead of the UTF-8 check; one that changed
  while it was read waits for a new quiet window.
- A picture that comes to be open in the Editor (`keepOpened`, from `fs.watchDocs`) is kept as it is once it
  has stayed open for a quiet window — unless git has it as it is or ignores it, or the cap has no room: what
  another writer replaces would be nowhere else.
- Restore of a picture (`main/picture-restore.ts`, [ipc-app](ipc-app.md) "Pictures") keeps what it replaces
  through `keepReplacedPicture`, whatever the version rule and git say.
- Version rule (`versionRule(rel, lists, openInEditor)`, in this order): a document open in the
  Editor (`doc-watch.isDocOpen` — the `fs.watchDocs` set) or an extension in
  `AppSettings.localHistoryAlways` → `'every'` change kept; an extension in `localHistoryNever` →
  `'none'` (a **streaming file**; its events are dropped before the quiet window); otherwise
  `'bursts'`: each quiet window that finds changed content (new text; for binary or invalid UTF-8,
  which have no baseline, a changed stat) counts one burst (`StreamingFiles`), and
  more than `STREAMING_BURSTS` (12) within `STREAMING_WINDOW_MS` (1 h) make it a streaming file — no
  versions until a full hour passes with no burst; its versions stay. Pomade's own save, move and
  `keep` skip the rule. Extensions match the end of the file name, case-insensitive
  (`hasListedExtension`).
  `fs.write` calls `noteSaved` (records `'saved'` at once); `fs.relocate` calls
  `noteMoved(from, to)` for what it moved (carries a file's or folder's snapshots to the new path and keeps a
  `'renamed'` snapshot). A new path whose content is exactly the newest snapshot of a path that no
  longer exists (a terminal `mv`) is `'renamed'` too. Prune 30 s after start, then hourly
  (expired first, then `capFloor`: oldest until the distinct content fits; shared content counts once).
- Limits (T-234): the caps are `AppSettings.localHistoryCapMb` and `localHistoryPicturesCapMb` (`capBytesOf`;
  the test hooks `POMADE_TEST_LOCAL_HISTORY_CAP_BYTES` and `…_PICTURES_CAP_BYTES` override them). Pictures are
  also pruned each time a quarter of their cap was added. A lower cap saved by the user prunes at once;
  `previewCap(kind, mb)` is what that prune would remove now (`capFloor` + `removalBefore`: content shared with
  a version that stays frees nothing). `previewPurge(group, days)` counts the current workspace's
  versions of the group kept before `now − days` (0 = all; `removalBefore` for `'local'`, texts and pictures together; `measureDrafts`
  for `'discarded'`) and returns that `before`; `purge(group, before)` deletes exactly those. Every
  prune and purge emits `localHistory:changed` for each path that lost versions; a Discarded purge
  emits nothing (the renderer bumps `git-ops-store.draftsNonce`).
- Stores: two per workspace, in the workspace. The texts' is `localHistoryStoreDir(flavor)`:
  `Apps/Pomade/local-history/` for the stable Pomade, `Apps/Pomade/dev/local-history/` for a dev
  build (`buildFlavor`; `POMADE_TEST_BUILD_FLAVOR` under test). Layout `packs/<machineId>/<day>-<8 hex>.pack`,
  each finished one with an `.idx`, + `.gitignore` (`*`); a Mac writes only in its own `packs/<machineId>/`. The
  pictures' is its subfolder `pictures/` (`PICTURES_STORE_DIR`), laid out alike
  (option `content: 'bytes'`: the exact bytes, and content that no longer matches its SHA-256 reads as null).
  Versions are keyed by the workspace-relative path alone, so a workspace copied to another path or Mac keeps them.
- Pack format (`main/local-history-pack.ts`): records of `'PLH1'` · u32 meta length · u32 body length · u32 CRC-32 of
  both (little-endian) · meta (JSON) · body. Metas: `{ k: 'v', p, at, h, s, o, f?, z? }` a version (path, time, hash, size,
  origin, from; body = its content, deflated when `z: 1`; empty when another pack of the same Mac has it),
  `{ k: 'b', h, z? }` content alone, `{ k: 'm', f, t, at }` a move of all versions at `f` until `at` to `t`,
  `{ k: 'x', b, hard? }` a floor: every version before `b`, of any Mac, is removed (`hard`: at the user's request, its bytes too).
  Append-only, at most 4 MB unless one record is larger; readable up to the first damaged record. The `.idx` is one such record
  (`{ size, good }`, body = deflated `[meta, offset, length, bodyLength][]`), valid while the pack has that `size`.
- Loose files (`main/local-history-loose.ts`): `blobs/<hash>.txt` (`.bin`) + `paths/<key>.json` (`{ path, entries }`, key =
  `recoveryFileName(path)`), the layout Pomade up to 0.5.0 writes. Read beside the packs, no version is written there; removed by
  `purge` and `prune(true)`, and as a whole once every version is past the retention.
- One FIFO queue for every mutation. `isTrackablePath` excludes both flavors' store
  folders (`isLocalHistoryStorePath`) and perf folders (`isPerfLogPath`, [perf-log](perf-log.md)); the platform watcher, the name and frontmatter indexes and the
  tree skip them by the same path test, which also covers the unwatched folders (`isSkippedPath`) ([ipc-workspace-and-files](ipc-workspace-and-files.md)). `LocalHistoryStore` API (all paths workspace-relative):
  `record`, `secure` (for a caller about to replace the file: resolves once the bytes are on the disk itself, in
  a version the next prune leaves), `newestHash`, `list`, `find`, `read`, `readBytes`, `usedBytes`, `move`, `known`, `prune(hard?)` (resolves the paths that lost
  versions; `hard`, for a cap the user lowered, frees the disk at once), `ensureDirs()`,
  `setCap(bytes)`, `measurePrune(capBytes)`, `measurePurge(before)`, `purge(before)` (resolves
  `{ removed, paths }`). Opened at boot and on workspace
  ready, dropped on teardown; the store follows a workspace switch. The workspace bootstrap
  (config-store, before `workspace:ready` and before any tree or watcher) creates the active flavor's
  store folders with `createLocalHistoryDirs`, so a first snapshot never creates `Apps/` or `Apps/Pomade/`
  mid-session.

## Comparison sources (`shared/compare.ts`)

```ts
type CompareSource =
  | { kind: 'rev'; repo: string; rev: string /* hash or 'HEAD' */; path: string /* ws-relative at that rev */ }
  | { kind: 'file'; path: string }       // the live document (shares the doc tab's buffer)
  | { kind: 'disk'; path: string }       // read-only disk
  | { kind: 'draft'; path: string; id: string; at: number }
  | { kind: 'snapshot'; path; id; at; origin: SnapshotOrigin; from?; pathThen? }
  | { kind: 'none' }
type CompareMode = 'version-current' | 'version-version' | 'file-file' | 'disk-mine'
type RevisionFile = { kind: 'text'; content; commit: RevisionInfo } | { kind: 'absent'; commit }
  | { kind: 'binary'; size; commit } | { kind: 'too-big'; size; commit } | { kind: 'no-revision' }
const COMPARE_MAX_BYTES = 2 * 1024 * 1024
```

`compareMode`, `rightIsLive`, `sourcePath`, `compareKey` (opening the same pair again focuses its tab),
`compareTitle`, `sameSource(a, b)` (the same version: kind plus identity — a rev's repo, rev and path, a
draft's or snapshot's id, a file's or disk's path — whatever optional fields either carries).

A comparison tab's sources change in place (T-224, its version chips): `setComparisonSides(projectId, tabId,
left, right)` in `modules/git/open-compare.ts` writes `left`, `right` and the recomputed `title` through
`updateTab` and keeps the tab (a preview tab is committed). The pane is keyed by `compareKey`, so a new pair
re-reads both sides and rebuilds the merge view in its mode. No dedup on this path: two tabs may hold the same
pair. `pathThen` = the path the document had when a snapshot was kept, set only when it
differs. A `rev` side is read through `git.fileAt` ([git-state-and-history](./git-state-and-history.md));
a draft or snapshot that was pruned renders "no longer kept". `shared/text-change.ts#minimalChange(from, to)`
is the one prefix/suffix-trimmed replacement the CodeMirror editors apply outside changes with.

When every side that has a file has a picture (`comparesPictures`), `ComparePane` shows
`compare/PictureCompare.tsx`: both pictures at one zoom, scrolled together, never editable. SVGs (`comparesSvg`)
have the text comparison too: `CompareTab.raw` says which view shows; unset, the text for `disk-mine`, else the
pictures. A side is a `PictureSide` (`compare/picture-sides.ts`). The live side (`use-live-picture.ts`) is the file
on disk, or an SVG's text from its doc channel; another writer's change raises the notice and never swaps the
picture by itself. `compare/CompareLabel.tsx` has the version chips and labels both views use.

## Document history model (`shared/doc-history.ts`)

```ts
type HistoryRow = { kind: 'unsaved' } | { kind: 'draft'; draftId; at; reason }
  | { kind: 'discarded'; draftId; at; staged }
  | { kind: 'saved'; at; size; git: SavedGit; snapshot?: { snapshotId; origin } }
  | { kind: 'commit'; commit: FileCommit }
  | { kind: 'snapshot'; snapshotId; at; origin; size; from?; sameText?; pathThen? }
type SavedGit = { state: 'changed'; isNew; from? } | { state: 'committed'; hash } | { state: 'none' }
// savedMeta(row), the Saved row's second line: `not committed` | `new file · not committed` |
// `renamed from <name> · not committed` | `same as <short hash>` | `local version · <size>`
interface DiskFile { mtime; size; hash: string | null }   // HistorySources.disk; null = not on disk
const HISTORY_GROUPS = ['current', 'discarded', 'local', 'commits']   // ROW_GROUP maps kinds to groups
```

`buildHistoryRows`, `groupRows`, `currentRow` (Unsaved edits while dirty, else the saved row),
`rowSource(row, ctx)` (the row's version as a `CompareSource`), `rowVsCurrent`, `earlierPath`,
`orderPair`, `rowTime`. For a comparison's version chips (T-224): `sideSource(row, side, rows, ctx)` (on the
right, `currentRow` is the live document `{ kind: 'file' }`; otherwise `rowSource`), `rowOnSide`, and
`pickForSide(row, side, { left, right }, rows, ctx)` → `SidePick` = `{ kind: 'set' | 'swap'; left; right }`
(swap: the row is the other side's version) | `{ kind: 'same' }` | `{ kind: 'blocked'; reason }` (the live
document on the left — `LIVE_RIGHT_ONLY` — or a swap that would put it there — `LIVE_SWAP_BLOCKED`). The saved row is the file on disk, whenever it exists; it absorbs the newest
snapshot when that snapshot's `hash` equals `disk.hash` (`blobHash` of the disk text, from
`shared/local-history.ts`; `localHistory.diskHash` for a picture that is no text) and the snapshot is not a rename's. A new row source adds a kind, a group
and a `rowSource` case. Folded groups persist in `AppSettings.docHistoryFolded`; `foldedGroups` reads
a saved `changes` as `current`, `withGroupFolded` writes a fold.

## Version tabs (`shared/doc-version.ts`)

```ts
type VersionSource = Extract<CompareSource, { kind: 'rev' | 'draft' | 'snapshot' }>
interface DocVersion { source: VersionSource; label: string }   // DocTab.version
```

A version tab is a `DocTab` whose `path` is the document and whose `version` names where its text
came from. It is **not** the document's tab: every "the doc tab for a path" lookup uses
`isDocTabOf(tab, path)` / `sameDocTab(a, b)`. One tab per version (`sameVersion`); title
`versionTabTitle(versionPath(source, docPath), label)` (`notes.md @ 0b8e744`); `retargetVersion`
follows a document move. Its Save replaces the document after a confirm, keeping the replaced text
first (`localHistory.keep`, else a `'replaced'` draft). It runs no rule-8 checks, keeps its recovery
copy under `''` + its tab id, and registers no doc channel. A picture's version is drawn from its store
(`pictures.version`); one that is no text has no Save. History's Restore of it goes through
`pictures.restore`: to disk at once, not into an editor.

## Comments (`shared/doc-comments.ts`, main `comments-store.ts`)

- **`Review`** = `{ subject, lastNumber, comments, note, rounds, session }`, one per subject: `{ kind: 'file', path }` or `{ kind: 'page',
  address }` (without query and hash). `subjectKey(subject)` names it. A `DocComment` has a stable number `n` (never
  given twice in a review), an `anchor`, the `quote`, the `section`, `messages: { text, sentAt }[]` (`sentAt` null = not sent),
  `resolved` and `resolvedTold?` (a message has named it as resolved). `rounds` = the sends that got through; `session:
  ReviewSession | null` = `{ tabId, sessionId, startedHere }`, where the last one went, `startedHere` = in a
  session the picker's "New session" started, while it stays in that tab (null before the first; a stored
  review without these fields reads as `0` and `null`). The anchor is a union by `kind`. `text` holds the words, what stands before and after them, and whether they
  are the document's words or its source (frontmatter, a link's target).
  `page` holds a place on a rendered html page, `PageAnchor` as the kit's script gave it
  (`pomade-kit/page-comments`); whoever uses a stored one reads it with `readPageAnchor`.
- **What was picked** in comment mode is `picked?: Picked` on a comment: `{ kind: 'block', path, role, label }`, its text
  being the `quote`, or `{ kind: 'area', blocks: PagePart[], shot: string | null }` with no quote. `describePick(pick)` makes
  it from the script's `PagePick` and is the only way in: path, label and text are the page's words and are cleaned there,
  and again in the message; `role` is the kit's word. `shot` is the id of a screenshot, joined by `attachShot` once
  it is taken; `shotsOf(comments)` lists the ids, `pickedName` names the pick on its card.
- **One review for both views of an html file.** `modules/editor/html-words.ts` reads the source as the words the page
  shows, with the way back: `findOnPage` finds a `page` anchor in the source (Raw), `pageAnchorAt` gives a place in the
  source its place on the page (Rendered). A comment that has no place in a view stays in the panel without a mark. That
  is not yet "changed" (a block or an area never has a place in the source): of a comment made on the page only the page can say that its words are gone, of one made in Raw
  the file's text.
- **The views.** `modules/comments/useReviewView.tsx` joins a review to the panel, the picker, the strip and the
  delivery for any view; `modules/editor/useDocComments.tsx` (documents) and `modules/browser/usePageComments.tsx`
  (pages) add the marks, the selection and the box, and tell by `isChanged` which sent comments no longer have their
  text as it was quoted.
- **Storage:** `<userData>/doc-reviews/<key>.json`, one file per workspace and subject, atomic, one queue. Nothing is
  written into the document, the workspace or git. An empty review has no file.
- **Screenshots of areas:** `<userData>/doc-review-shots/<id>.png`. Main gives out the id (`browser.shootArea`,
  [ipc-app](./ipc-app.md)) and works out a path only from an id of that form. A comment holds the id alone, so a rename
  changes nothing. A file is deleted when no stored comment has its id: at the `put` that lost it (delete, finish),
  at `dropShot` (the box was cancelled) and at the start of Pomade. While one review cannot be read, none is deleted.
- `comments.shotPaths(ids)` → the absolute paths of those that exist, by id · `comments.dropShot(id)`: a no-op for one that a
  comment has.
- `comments.get(subject)` → `Review | null` · `comments.put(review)` · `comments.closeDelay()` · `comments.sessionDone(id)` · `comments.onMoved(cb)`. A rename or move made in
  Pomade, of the file or a folder above it, moves the reviews (`moveReviews`, called by `fs-service`) and broadcasts
  `comments:moved`; one made outside Pomade does not.
- **A `Take`** (`takeOf(review)`) = `{ ns, counts, resolved, note }` is what one send takes, fixed at the press of Send:
  the comments, how many messages each had, the resolved numbers not named yet, the note. The message and `markSent` both
  read it, so a reply written while the send waits neither goes nor is marked sent.
- **The message** is written only by `commentsMessage(review, take, unsaved, shots)`: the file's absolute path (`delivery-engine.ts` puts it in) or the page's address, from the second send
  on `, round <n>` (with "with unsaved
  edits, not in the file on disk yet"), `Resolved: 1, 3`, per comment its number, section, quote (each line starts with `> `, cleaned by
  `page-quote.ts`, at most `COMMENT_QUOTE_MAX`), a `Before:` line per message sent earlier, and the new text (a block: `Block: <path>, <role> "<label>"` above its
  quoted text; an area: `Area with 2 blocks:`, its blocks as quoted lines, then `Screenshot: <absolute path>` or that there
  is none), then
  the overall note. `finishMessage(review)` is the one line that ends a review.
- **Delivery** (renderer `modules/comments/delivery-engine.ts`) goes through the code of `agentTabs.sendText`, with the
  session id when the tab has one. `needs-you` waits and tries again at each change of the tab's state and every 5 s,
  until sent or cancelled; any other refusal keeps the comments unsent and shows its reason. Comments are marked sent
  only after `sent`. `delivery.ts` holds the phases (pure): the end of a turn is "replied" only when that turn is known to
  be the comments' (the session was idle at the send, or a new turn was seen to start after it), otherwise "finished its
  turn".
- **Rounds** (`use-rounds.ts#useRounds`, one prop of the panel). `Reply` adds a message to a sent comment; `Resolve` drops
  an unsent reply, takes the mark away and tells the session nothing until the next message; `Open again` undoes it.
  What a pending delivery took cannot be changed. On a page, a card whose block is not found or whose area has no
  outline any more says so, sent or not. A sent comment on text says "This text has changed since you sent it" when
  its quote is known not to be in the document any more (`comment-text.ts#quoteIsGone`); who changed it is not known. Its
  mark goes then, and its anchor stays, so the mark is back when the words are.
- **The end.** With every comment resolved and no note (`isFinishable`), `finish(subject, close)` sends `finishMessage`
  as a delivery with `end: 'finish' | 'close'`, to the open tab that is still on `review.session` (`sessionTab`). Only
  `sent` clears the review (`finishReview`: comments opened again or written meanwhile stay). Without such a tab the
  review is cleared at once and a toast says that nobody was told.
- **Closing the tab** (`closing.ts`, pure; run by the engine). `replied` starts the delay (`SESSION_CLOSE_DELAY_MS`, 1
  minute, `comments.closeDelay()`): phase `closing` with `closesAt`. At its start and its end `pty.agentRest` must answer
  `rests`, and no other review may have a send on its way to the tab. Then the engine calls `tabs-store.closeTab`, as the
  tab's confirmed × does, and `comments.sessionDone(sessionId)` (the agents app's `sessions.setStatus`, `done`; its
  failure changes nothing). Phase `stays`, with a reason, ends it for good: `finished` (the answer's end is not known),
  a session that works, needs the user or ended, a text in its input box (it reads as `needs-you`; `agentRest` tells them
  apart), background work. The user opening the tab, "Keep
  open" or another send from the document drops it without a reason. A tab with `startedByApp` is never closed. Nothing of
  it is stored: after a restart the tab stays.

- **The choice of a session** (`modules/comments/use-sessions.ts` `useSessionChoice({ projectId, tabId, open })` →
  `{ picker, send(subject) }`, for any pane with comments) is `commentsTo: SessionChoice` on the `DocTab` or `BrowserTab`
  ([types](./types.md)): `{ kind: 'new', agentId }` or `{ kind: 'session', tabId, sessionId, agentId, title, cwd }`; absent
  = a new session of the agent used last. It persists with the tab, follows the session (its id once bound, its title)
  and is dropped when the tab closes. `targetOf` (`session-choice.ts`, pure) resolves it: the running tab, else the
  session to resume, else a new one.
- **What the picker offers** (`session-sources.ts`, read when the panel and when the picker opens): the project's visible
  agents, and `agents.projectSessions` ([ipc-terminal](./ipc-terminal.md)) — Active sessions without an open tab, 10 rows; the
  search has them all; one that an app runs (`reported`) is only in the search, and only while a live agent tab shows it — else `agents.sessions` of each visible agent, which knows no status, no names and not which
  sessions Runner started. The agent filled in is the one with the latest session or launch.
- **A send to a session in no tab** (`delivery-start.ts`) opens the tab through `launchAgentTab` or
  `resumeUserSession` (`user-session.ts`: a session that no live tab shows and that an app runs, or that runs in a Runner run now, is refused, asked at the send; any
  other goes to `resumeAgentSession`) — the code of `agentTabs.launch` and `.resume`, in the background, with no
  `prompt` and no `startedByApp`, then makes the delivery's try inside `submitInBackground`.
  Phase `starting` until then, shown as "needs you" while the agent asks. A tab that never takes a message ends as
  `not-started` or `closed`, the comments unsent; a refused resume as `not-started` with the reason.

## Doc channels and the editor controller (renderer)

- **`DocChannel`** (`modules/editor/doc-buffers.ts`): each mounted `EditorPane` of a document
  registers `{ tabId, projectId, path(), read(), pageText(), state(): { loaded, dirty, changedOutside,
  behind, missing, refused }, unsaved(), write(next), save(), reload(), dismissChange(), checkDisk(), keepMine(),
  loadDisk(), relinked(doc), subscribe(fn) }`. `behind` = the disk holds another writer's change that the buffer does not,
  its notice dismissed or not; `changedOutside` = the notice shows. A dismissed notice returns when the
  file's content changes again, or when edits are made on top. `pageText()` is what the file's page shows in
  place of the disk (`EditorText`): the unsaved text as Save would write it, or the saved text while
  `behind`; null when the disk holds it; `'as-shown'` when the saved text cannot be written back as it was
  read (another encoding, mixed line ends) and the page is left as it is.
  `docChannelOf(tabId)`, `findDocChannel(projectId, path)`, `findDocChannelsFor(path)`,
  `onDocChannels(fn)`, `readDocBuffer(tabId)`, `docChannels()`. `relinked(doc)` takes over the image links Pomade wrote
  into the file: the sync point moves, unsaved edits stay, and undo passes the change by; a buffer that was behind the
  disk keeps its text and its notice. While Pomade moves files `holdDocs()` stops every channel's disk checks, and its
  saves wait (`docsFree`); on release each looks at the disk. The quick peek, the comparison tab and an html file's page
  reach a live buffer only through it.
- **`EditorController`** (`modules/editor/editor-controller.ts`): each engine (raw, live, rendered,
  table) registers one with `EditorPane`. Common: `kind`, `getSelection()`,
  `replaceRange(from, to, text)`, `focus()`. Optional: `replaceDocument(text): boolean` (one
  undoable edit; rendered returns false when it cannot parse), `flushPendingEdits()` (emits an edit
  not yet reported — rendered reports through a 200 ms debounce; every save path, draft keeping and
  buffer read flush first), `openFind` / `closeFind`, `gotoLine(n)`, `find`, caret and viewport
  anchors (`getCaretAnchor` / `setCaretAnchor` / `getViewportAnchor`), `comments` (`CommentSurface`: the marks of
  comments; an engine without it takes none), `assets` (`AssetSurface`, `asset-slots.ts`: the caret or drop
  point where the links to added files go, held through the edits made while the files are saved and written as
  one undo step of their own, on lines of their own where text follows the place, so that a picture is shown;
  `useAssetInsert.ts` drives it; `relink` writes new targets into its images, as an undo step or not).

Tickets: E-035, E-037, E-038, E-044, E-057, T-142, T-219, T-223, T-224, T-226, T-387, T-390.
