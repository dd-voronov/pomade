---
doc: docs/contracts/git-operations.md
audience: engineers
holds: the write side of git — the preview/run operation entry, every GitOpRequest, previews, results and failures, the safety rails and repo lock, conflicts, In progress and branch reads, which branches a remote fetches, worktrees, git-core and the pomade-git command
kind: reference
---

# Git: operations, rails, branches, conflicts

Every change to a repository goes through **one entry**: `git.preview` then `git.run`
(`main/git-ops.ts`, dispatching to `git-discard.ts`, `git-operator.ts`, `git-branches.ts` (whose operations are `git-core/branches.ts`) and `git-fetch-scope.ts`). The git logic lives in
`src/git-core/` (no Electron; lint rule `pomade/git-core-imports` refuses `electron`, `**/main/*`,
`@renderer/*`), shared by main and the `pomade-git` command. The read side is
[git-state-and-history](./git-state-and-history.md).

## Entry points

```ts
git.preview(repo: string, req: GitOpRequest): Promise<GitOpPreview>   // read-only; connect-remote asks the remote (ls-remote)
git.run(repo: string, req: GitOpRequest, opts: GitOpRun): Promise<GitOpResult>
git.folderInfo(rel: string): Promise<FolderGitInfo>   // 'missing' | repo { remoteUrl } | inside { repoName, remoteUrl } | 'none'
git.initRepo(rel: string, message: string): Promise<InitRepoResult>   // git init + first commit: { commit: string | null, failure? }
git.rebase(repo): Promise<RebaseState | null>          // the rebase or merge stopped there; read-only
git.conflictFile(repo, path): Promise<ConflictFile>    // rejects when `path` has no open conflict
git.inProgress(repo, request?: InProgressRequest): Promise<InProgress>   // read-only
git.branch(repo, branch: string): Promise<BranchDetails>   // `feature` or `origin/feature`; rejects when gone
git.onSessions(cb): () => void                         // EV 'git:sessions', no payload: read In progress again

interface GitOpRun { token: string; message?: string; background?: boolean }
```

- `run` holds a per-repo lock: a second call gets `busy`, except over a `background` run (honoured
  for `fetch` only — the repo view's quiet Fetch), which gives way. Inside the lock it re-reads the
  repo and refuses with `changed` when the preview's `token` (`repoToken`) no longer matches. A
  failure is a result, never a rejection.
- `message` is needed by `commit-push` (only when something is to be committed), `commit-staged` and
  `merge-branch`.

## Requests

```ts
type GitOpRequest =
  | { op: 'commit-push'; push?: boolean }            // false = commit only
  | { op: 'sync-push' } | { op: 'undo-commit' }
  | { op: 'discard'; paths: string[] | null }        // ws-relative change paths; null = all
  | { op: 'connect-remote'; url: string }
  | { op: 'stage' | 'unstage'; paths: string[] }     // whole files
  | { op: 'commit-staged'; push?: boolean }          // the index only
  | { op: 'create-branch'; name: string }
  | { op: 'switch-branch'; branch: string }          // local, or remote/name; '' = only list
  | { op: 'fetch' } | { op: 'pull' } | { op: 'publish' }
  | { op: 'rebase'; onto: 'main' | 'upstream' }      // 'main' = local main else master; 'upstream' = @{u} as of the last fetch
  | { op: 'resolve-file'; path: string; resolution?: ConflictResolution }   // run needs `resolution`
  | { op: 'rebase-continue' } | { op: 'rebase-abort' }
  | { op: 'worktree-add'; branch: string }           // local, or remote/name
  | { op: 'merge-branch'; branch: string; mode: 'squash' | 'merge' }
  | { op: 'merge-continue' } | { op: 'merge-abort' }
  | { op: 'remove-landed'; branch: string }
  | { op: 'rebase-branch'; branch: string }
  | { op: 'fetch-main-and-yours' } | { op: 'fetch-all-branches' }
  | { op: 'fetch-branch'; name: string }             // a branch on the remote; a leading `<remote>/` is dropped
```

`GIT_OP_TITLE: Record<GitOp, string>`; `opTitle(req)` (`Commit`, `Commit staged & push`, else the
table).

## Previews and results

Every preview carries `{ op, repo, token, blocked: GitBlock | null }` (`GitBlock { message, copy? }`)
plus its own fields: `CommitPushPreview { files, branch, push: PushTarget | null, pushes, pushCommits, behind }`
· `SyncPreview { push, local }` · `UndoPreview { mode: 'undo' | 'revert', commit, merge, push }` ·
`DiscardPreview { items: DiscardItem[], skipped: { path, reason: DiscardSkipReason }[] }` (an item's `copied` = the bytes
kept as copies, `fileOnly` = Document history does not show them) · `ConnectPreview { url, host, branches, name }` ·
`StagePreview { op, paths }` · `CommitStagedPreview { staged, others, branch, push, pushes, pushCommits }`
· `CreateBranchPreview { name, from, at, carried }` · `SwitchPreview { branch, branches: BranchChoice[],
local, carried, conflicts }` (blocked when the switch would replace uncommitted files) ·
`FetchPreview { remote, url, host }` · `PullPreview { push, local }` · `PublishPreview { push, commits }`
· `RebasePreview { onto, target, branch, theirs, mine }` · `ResolvePreview { path, others, stopped:
'rebase' | 'merge', pushes }` · `ContinuePreview { conflicts, commit, remaining, empty, pushes }` (`pushes`: where the
finished rebase is pushed — Get their changes, then push started it — else null) ·
`AbortPreview { branch, before, recorded }` · `WorktreeAddPreview { branch, local, path }` ·
`MergeBranchPreview { branch, mode, into, commits, subjects, files, worktree, agents /* its worktree's, then the busy ones in the own checkout */ }` ·
`MergeContinuePreview { branch, mode, conflicts }` · `MergeAbortPreview { branch, recorded }` ·
`RemoveLandedPreview { branch, worktree, landed: { by: 'reachable' } | { by: 'squash'; commit } | null,
remoteStays, remoteWhere }` · `RebaseBranchPreview { branch, target, theirs, mine, worktree }` ·
`FetchMainAndYoursPreview { remote, host, url, stays: { branch, why: 'main' | 'yours' | 'followed', by }[], goes }`
(`by`: the local branches following it) · `FetchAllBranchesPreview { remote, host, url }` ·
`FetchBranchPreview { remote, host, url, branch }`.

```ts
interface PushTarget { remote; branch; url; host: RemoteHost; setUpstream: boolean }
interface RemoteHost { kind: 'github' | 'gitlab' | 'other' | 'local'; name; ssh; sshTarget }
type GitOpResult =
  | { ok: true; message: string; commit?: string
      paused?: { files: string[] }     // stopped on a conflict: the renderer opens the conflict tab
      landed?: { branch: string }      // a local branch landed: the renderer offers remove-landed
      worktree?: string }              // the folder made
  | { ok: false; failure: GitFailure }
interface GitFailure { kind; message; copy?; detail?; committed?; restored? }
// kinds: auth · not-found · remote-moved · remote-refused · network · timeout · conflict · busy · locked · changed · identity · blocked · other
```

Wording: `previewSentence(preview) → Seg[]` (`Seg = string | { term, text }`) and the glossary
(`shared/git-glossary.ts`, `GIT_GLOSSARY`) are the only source of git words in the UI.
`classifyGitError(text, { action, host, url })` turns git's output into a `GitFailure`.

## Rails (`git-core/rails.ts`, re-exported with `stateOf` and `withRepoLock` by `main/git-run.ts`)

- Every mutating git call: `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`,
  `GIT_SSH_COMMAND=<the user's ssh command> -o BatchMode=yes`, `GIT_EDITOR` and
  `GIT_SEQUENCE_EDITOR=true`, stdin closed, time-bounded (`GIT_NET_TIMEOUT_MS` 60 s,
  `GIT_LOCAL_TIMEOUT_MS` 120 s; SIGTERM, SIGKILL after 2 s).
- **Never** `--force`, `reset --hard`, `branch -D`, `clean`, `stash`; `switch` without
  `--force` / `--merge`; an unmerged branch is never deleted.
- `discard` (`main/git-discard.ts`) keeps every discarded file first (`git-discard`, and `git-discard-staged`
  when the staged version differed, also of a file then deleted) — all or nothing. UTF-8 text up to
  `DISCARD_MAX_BYTES` (2 MB) is a draft (`recovery-store.keepDiscardedFiles`); anything else, and every raster
  picture, is a byte-exact copy (`discarded-copies.keepCopies`, [documents](./documents.md) "Copies of discarded files").
  Limits: `DISCARD_MAX_FILES` 500; for copies `DISCARD_COPY_MAX_BYTES` 100 MB a file, `DISCARD_TOTAL_MAX_BYTES`
  500 MB a discard, `DISCARD_SPACE_BYTES` 1 GB a workspace. What cannot be kept stays, with its `DiscardSkipReason`:
  `too-big`, `discard-full`, `space-full`, `link` (symbolic link), `folder` (a submodule or nested repository), `lfs`
  (its staged version is only a Git LFS pointer), `unreadable`.
- The discard token also holds each file's identity, permissions, size and modified time: a file written after the
  preview is `changed`. After keeping, every file is hashed again; one that differs drops the copies and discards
  nothing (`changed`, naming it). In the call before a file goes its state is compared once more; one written in that
  moment stays, and the result names it.
- Pull and Rebase need nothing uncommitted. Before a rebase starts, the repo's `fingerprint` is
  recorded (in memory, per repo) and `rebase-abort` is checked against it.
- A merge always starts `merge --no-ff --no-commit`; a squash finishes with `merge --quit` + `commit`.
  `remove-landed` only after a verified landing (tip reachable from main, or a squash recorded for
  exactly that tip whose commit is still on main): `worktree remove` without `--force`, then
  `update-ref -d refs/heads/<b> <tip>`. Merge, rebase and remove are blocked while an agent is live
  in the branch's worktree (any entry, idle included).
- **The repository's own checkout** (`agentsWorkingInCheckout`, git-core/branches.ts): the
  `agentsLiveIn(cwd)` entries that are busy (`isBusyAgent`: `state` not `idle`, absent included),
  minus those inside one of the repo's worktrees or inside a repository nested in it (the agent's
  folder's `rev-parse --show-toplevel` is another folder; a folder git cannot read counts). While any
  is, the operations that rewrite that checkout are blocked with `agentBlock(agents, cwd)` — "An agent
  is working here (<agent ids> in <cwd>) — this waits until it ends, so nothing changes under its
  feet.": `merge-branch` (it lands there), `pull`, `sync-push`, `rebase`, `switch-branch`. Their
  preview tokens include the count, so an agent starting between preview and run turns the run down
  (`changed`). Commit, push, publish, fetch, stage/unstage, `create-branch`, undo, discard,
  `worktree-add`, `rebase-branch` (a temporary worktree) and the Continue / Abort of a stopped
  operation do not wait.
- **Repo lock** (`git-core/lock.ts`): `<gitDir>/pomade-operation.lock` (JSON `{ pid, title, at,
  background? }`), stale after `REPO_LOCK_STALE_MS`. A non-background caller asks a background
  holder to give way (`<gitDir>/pomade-operation.yield`) and waits up to 5 s; the holder's
  `yielded` signal aborts within 100 ms and stops its git like a timeout. The panel and the
  `pomade-git` command take the same lock.

- **Squash record** (`git-core/landings.ts`): `<common git dir>/pomade-landings.json`, an array of
  `{ branch, tip, commit }` (full hashes), at most one per branch, written under the repo lock into a new
  file renamed into place, by the panel and `pomade-git`. A landing holds while the branch is at `tip` and
  `commit` is reachable from main. Unreadable or malformed = nothing landed. Removing the branch drops it.
- `GitBlock.why` (`'agents' | 'nothing'`) tells `pomade-git` an agent's block and nothing-to-do from the
  rest; `GitFailure.files` lists the conflicting files (repo-relative) of a branch operation put back.

## Conflicts (`shared/git-conflict.ts`)

```ts
type ConflictSide = { kind: 'text'; text } | { kind: 'absent' } | { kind: 'binary'; size } | { kind: 'too-big'; size }
type ConflictSegment = { kind: 'same'; text } | { kind: 'conflict'; theirs; base; yours }
interface ConflictFile { path; theirs: ConflictSide; base: ConflictSide; yours: ConflictSide; segments: ConflictSegment[] | null /* null = whole file */ }
interface RebaseState { repo; kind: 'rebase' | 'merge'; branch; onto; commit: { hash; subject } | null; step; total; conflicts: string[]; recorded }
type ConflictResolution = { kind: 'text'; content } | { kind: 'take'; side: 'theirs' | 'yours' }
```

**Theirs** = git's stage 2 (during a rebase, what the commits go on top of; in a merge, main);
**yours** = stage 3 (the commit being replayed; the branch landing). For a merge, `branch` = the
branch landing, `onto` = where it lands, `step`/`total` = 1; `resolve-file` on the last file commits
the merge. `CONFLICT_MARKER_SIZE` 31, `CONFLICT_MAX_BYTES` 2 MB.

## In progress and branches (`shared/git-branches.ts`)

```ts
interface InProgress { repo; main; checkout: LiveAgent[]; rows: InProgressRow[]; remote: RemoteBranches; fetch: RemoteFetch | null }
  // rows: local rows, then the listed remote rows — yours, then the others; each most recent first
interface InProgressRow { kind: 'worktree' | 'branch' | 'remote'; branch; tip; path; ahead; behind; activity; subject;
  uncommitted; current; agents: LiveAgent[]; upstream; pr: PullRequestLink | null; landed; session: BranchSession | null;
  yours: boolean }   // yours: a remote row whose tip's author or committer email is the repo's user.email
interface InProgressRequest { others?: { query: string } }   // the grouped others expanded, filtered by name
interface RemoteBranches { total; others; grouped; matched; query }
const OTHER_REMOTE_LIMIT = 50
interface RemoteFetch { remote; mode: FetchMode; branches }   // the remote Fetch uses; its branches main lacks
type FetchMode = 'all' | 'narrowed' | 'custom'
const NARROW_OFFER_MIN = 200
interface LiveAgent extends LiveAgentEntry { pids?: number[] }   // kit: { agentId; cwd; state?: LiveAgentState; terminalPids?: number[] }; pids: a session's root processes
interface BranchSession { id; agentId; agentName; name: string | null; live: SessionLiveState; cwd; projectId: string | null;
  reported: SessionReport | null }   // what the app that runs it said of it (ipc-terminal, `sessionReport`); null: no app is known to
interface BranchDetails { repo; branch; main; tip; base; commits: CommitSummary[]; more; files: CommitFile[] /* ws-relative */; totalFiles? }
```

- **Remote rows** (`readInProgress`, `pickRemoteBranches`): one `for-each-ref --no-merged=refs/heads/<main>
  refs/remotes` lists every branch only on a remote that main lacks (not a remote's HEAD, not main, not one
  with a same-named local branch) with its tip's author and committer email; `total` counts them. Yours are
  always listed. The others are listed whole up to OTHER_REMOTE_LIMIT; past it `grouped` is true and none is
  listed unless `request.others` is set — then the OTHER_REMOTE_LIMIT most recent whose name contains the
  query (any case), with `matched` counting every match. Ahead/behind and `pr` are read only for listed rows,
  up to 8 at a time; the remotes are read once per call. The renderer keeps the expansion and its query per
  repo for the session (`branches-store.others`).
- **Fetch** (`git-core/rails.ts` `fetchFrom`, `fetchArgs`): every fetch — the panel's Fetch and background
  fetch, the fetch inside Pull and Get their changes then push, `pomade git` — runs `fetch --prune
  --no-write-fetch-head <remote>`, which fetches what the remote's `remote.<name>.fetch` refspecs say:
  remote-tracking refs of branches deleted on the remote go; local branches are never touched. A one-by-one
  refspec whose branch was deleted there fails git's whole fetch ("couldn't find remote ref"): `fetchFrom`
  then lists the remote's branches (`ls-remote --heads`), removes each gone branch's refspec and its
  remote-tracking ref (`update-ref -d` at its tip), and fetches once more.
- **Which branches a remote fetches** (`main/git-fetch-scope.ts`; `fetchScopeOf(remote, refspecs)`,
  `branchRefspec`, `allRefspec` in `shared/git-branches.ts`): the state is git's own — the remote's
  `remote.<name>.fetch`. `all` = the wildcard `+refs/heads/*:refs/remotes/<name>/*`; `narrowed` = one
  `+refs/heads/<b>:refs/remotes/<name>/<b>` per branch, no wildcard; `custom` (a mapping elsewhere, a
  partial pattern, a negative refspec, no branch refspec) is left alone and blocks every op below.
  Refspecs outside `refs/heads/` count neither way. `InProgress.fetch` reads it on every In progress read,
  for the remote Fetch uses (`fetchRemoteOf`: the upstream's, else origin, else the only one); `branches`
  counts its remote branches main lacks (as `remote.total` does). The panel offers
  `fetch-main-and-yours` when the mode is `all`, `branches > NARROW_OFFER_MIN` and the repo is not in
  `WorkspaceUiState.keepAllBranches`.
  - `fetch-main-and-yours` (mode `all`): stays = main (`main`/`master` and the branch the remote's HEAD
    names), yours (`isYours`, over every remote-tracking ref of that remote) and every branch a local branch
    follows (`branch.<b>.remote` / `.merge`, read from config — a followed branch not fetched yet keeps a
    refspec too); the token covers the refspecs, every ref with its tip, the follows and `user.email`. Run:
    one `update-ref --stdin` transaction deletes every other ref at its previewed tip, then the kept
    refspecs are added and the wildcard removed (`config --unset-all` with a quoted value pattern).
  - `fetch-all-branches` (mode `narrowed`): the wildcard is added, the one-by-one refspecs removed, then
    `fetchFrom`; a failed fetch says the remote fetches every branch again and the next Fetch brings them.
  - `fetch-branch` (mode `narrowed`; blocked for an empty, invalid or already fetched name): `fetch
    --no-write-fetch-head <remote> <its refspec>` first — a name the remote lacks fails as `not-found` and
    adds nothing — then its refspec is added.
  - **A push covers its branch** (`pushTo` → `coverBranch`): on a `narrowed` remote, the pushed branch's
    refspec is added before the push, so the push leaves a remote-tracking ref (the upstream `-u` sets).
  None of them touches a local branch, a worktree, an upstream setting or an object: objects only the
  removed refs used stay until `git gc`.
- **Agents live** (`main/agents-live.ts`): agents in Pomade's terminals and the agents app's answer,
  each cut to the caller's rule by real path and joined by `joinLiveAgents` (shared/git-branches.ts).
  `agentsLiveIn(folder)` — launch folder `folder` or inside it (`isAtOrBelow`) — answers In progress
  and the merge/rebase/remove blocks; `agentsReaching(folder, workspace)` — also a launch folder that holds
  `folder` (`reaches`; the app is asked about `workspace`, the open root, when it holds `folder`) — answers the
  socket's `agents.liveIn`. A terminal's entry carries its shell's
  pid (`terminalPids`) and `readAgentState(scanner.state)` — `idle` only when the scanner reads idle,
  nothing while it reads `unknown` or has not read yet (the tab's dot starts idle; this does not). The
  join keeps one entry per agent and folder with the busiest state (working > not known > needs-you >
  idle), takes no `idle` from a run, and lets an app tab without `state` take the terminal's reading. A session of
  source `provider`, and any other but a tab's with `pids`, stays an entry of its own. A session that changes no
  folder (`cwd: null`) is no entry; `agentsReaching` answers `{ agents, noFolderPids }`, its root processes in the latter.
  A worktree's row and the blocks of rebase and remove count every entry regardless of `state`; the repository's own
  checkout counts only busy ones (`isBusyAgent`, the reading `pomade-git` uses): `InProgress.checkout`,
  which is also the `current` branch row's `agents`, and what a merge waits for.
- **Agent sessions** (`main/agent-sessions.ts`): through the broker as the platform client (1500 ms,
  only while `pomade-agents` serves; `app-not-responding` silences the app for 10 s, after `sessions.list` that call alone) —
  `sessions.liveIn` and `sessions.forRepo`, validated by the kit (`checkLiveIn`, `checkRepoSessions`);
  `pickBranchSession` prefers a live session, then the latest. Folders are sent real-pathed; remote
  rows get `session: null`. `reported` comes from `sessions.list` (`sessionReport`, [ipc-terminal](./ipc-terminal.md)); a row
  waits 1500 ms at most for both answers, and `git:sessions` fires when a first list comes later than that.
  A click on the row's session (`openUserSession`, `modules/agents/user-session.ts`): a live agent tab in a strip that
  shows it comes in front; else, for a reported session, asked again at the click, the page its app named opens
  (`openAppPage`), and with no page, or one that does not open, nothing starts and a toast gives the reason; else, while
  it runs outside agent tabs (`sessionRun`, asked at the click), nothing starts either; else
  `resumeAgentSession`. The words of the hover and of the link's accessible name are `sessionClick`
  (`session-click.ts`, pure). The first ask opens one watch for the whole panel: `pomade-agents` starting or
  stopping to serve (`app-broker.onServingChange`, which also lifts the 10 s silence) or publishing
  `pomade-agents:sessions.changed` or `pomade-agents:liveNow.changed` (a platform bus connection; no payload is
  read) fires `git:sessions` (`EV.gitSessions`, `window.pomade.git.onSessions`). The renderer's `branches-store`
  counts them in `sessionsEpoch` (`startBranchSessions()`, mounted once in `App`); `useAgentsKey()` carries it,
  so every In progress section and branch tab reads again.
- **Worktree folders** (`shared/worktree-folders.ts`): `<project>/.pomade/worktrees/<repo>/<worktreeSlug(branch)>`
  (`-2`, `-3` when taken). `<project>` = the innermost project (`configStore.projectRoots()`, injected as
  `setProjectRoots`) whose folder holds the repo root, else the workspace root; `<repo>` = the repo root relative
  to it, or the repo's folder name when they are one. Before `worktree add`, the repository holding the project
  folder (`rev-parse --show-toplevel` there) gets `/<project rel to it>/.pomade/worktrees/` in its
  `info/exclude` (`--git-path`), once; nothing committed changes. `isWorktreesPath` joins `isPomadeDataPath`
  (`shared/skipped-paths.ts`): the tree shows the folder only with ignored items, dimmed; the watcher and the
  name index skip it.
- `BRANCH_COMMITS_LIMIT` 200. `pullRequestUrl(remoteUrl, branch, base)` builds the GitHub / GitLab
  link.

## git-core and the `pomade-git` command

- Modules: `repo-state.ts` (discovery, status, remotes, `operationOf`), `rails.ts`, `lock.ts`,
  `branches.ts` (branch and worktree operations over a `BranchWorld { liveIn, projectRoots, unattended }`;
  `readLocalRows`), `landings.ts`, `live-agents.ts` (`AgentProbe`, `PomadeAgents`, `otherAgents`, `otherAgentsIn`),
  `commit.ts` (`commitAll`, `takeBackCommit`, index snapshot and restore), `sync.ts` (`catchUp`),
  `agent-processes.ts` (agent processes in a folder via `ps` + `lsof`, each with its ancestors' pids),
  `run-log.ts`,
  `command.ts` (`parseArgs`, `resolveRepos`, `main(argv, deps)`), `branch-command.ts` (`runBranchOp`), `pomade-git.ts` (entry).
- Build: electron-vite's main build has three entries, `out/main/index.js`, `out/main/pomade-git.js`
  and `out/main/pomade.js` (the `pomade` command). `bin/pomade-git` runs the built entry under Node and
  targets the dev Pomade unless `--stable`; the entry inside a packaged Pomade targets that Pomade. The command folder's `pomade-git` shim sets
  `POMADE_HOME`, `POMADE_USER_DATA`, `ELECTRON_RUN_AS_NODE=1` and execs `process.execPath` on it
  ([host-api-socket](./host-api-socket.md) §"Commands").
- A result's `GitRunStep` has an optional `commits: number`, set only on a `pull` step whose outcome is
  `done` (`pullStep` in `command.ts`), in a `pull` run and in a `commit-push` run: the commits got from
  the remote, `0` when up to date. Every other step, and a pull that was skipped or failed, has no
  `commits` key; `detail` keeps its sentence ("got 2 commits from origin/main"). The kit's `isGitRunResult`
  accepts it absent or as a non-negative integer.
- `worktree`, `rebase`, `merge`, `remove` and `list` print and log (`list` is not logged) the kit's
  `GitBranchResult`; the others `GitRunResult`. `unattended` makes `branches.ts` put a conflicting merge, a
  refused commit (`reset --merge` to the same HEAD, what `merge --abort` runs) and a failed `worktree add` back.
- The agent that runs the command is left out of both sources (`AgentProbe.self`: its process and ancestors,
  nearest first; the entry that names the nearest of them in `terminalPids` or `pids`; none when that nearest one is in
  `noFolderPids`).
- A process whose nearest named one, itself or an ancestor, is in `noFolderPids` is left out for every operation, with
  or without entries (`otherAgents`).
- The `agents` step (`agentCheck`; probe: `AgentProbe.pomade` = `agents.liveIn`'s answer, null with
  Pomade closed; `AgentProbe.processes` = `agentProcessesIn`, agent processes whose working directory
  is the repo, inside it or holds it — `reaches`), in `commit-push` and `pull`, first drops from both sources whoever
  is inside one of the repo's worktrees or in a repository nested in it (`agentsOnCheckout(cwd, agents)` in
  `branches.ts`, the rule of the panel's `agentsWorkingInCheckout` and of `merge` too; a folder git cannot read, or one
  that holds the repo — for a linked worktree, the main checkout above it — stays). It is skipped (`agent working: …`) for an
  entry whose `state` is not `idle` (absent included) and for an agent process unless the
  entry that names the nearest of it and its ancestors (`entriesOf`: `terminalPids`, `pids`) is `idle`, or names it in
  `pids` and was dropped (a session works where its entry says). Done: `no agent working here`, with
  `— idle: <agent> in <cwd> (per Pomade)` naming the idle entries that were not dropped. A needs-you entry reads
  `(per Pomade, waits for you)`.
- `commit-push` commits what the repo's state lists (`commitAll`), so never a worktree of the repo as a new
  gitlink ([git-state-and-history](./git-state-and-history.md)).
- Each run appends to the run log ([git-state-and-history](./git-state-and-history.md)
  §"pomade-git runs"); its commits carry the `Pomade-Job` trailer.

Tickets: E-039, E-040, E-041, E-042, E-043, T-225, T-386.
