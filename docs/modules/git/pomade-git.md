---
doc: docs/modules/git/pomade-git.md
audience: engineers, product
holds: the pomade-git command (operations on repos, on branches and worktrees, rails, results, exit codes), its run log and how Pomade shows runs and scheduled jobs; the git-core module layout
kind: reference
---

# `pomade-git` — git operations as a command, and scheduled jobs in the Git panel

**Module:** `git` · **UI:** the [Git panel](./git-panel.md)'s repo rows (last run, Scheduled / Job line, badge) and History (automatic-commit wording) · **Code:** `src/git-core/` (the command and the git logic the
main process shares), `src/shared/git-runs.ts`, `src/main/git-runs.ts`, `src/renderer/modules/git/ops/git-runs-store.ts`,
`src/renderer/modules/git/panel/RepoList.tsx`, `src/renderer/modules/git/repo-holders.ts`, `bin/pomade-git` · **e2e:** `pomade-git.spec.ts`, `pomade-git-branches.spec.ts`, `git-failure-marks.spec.ts`, `git-reveal-conflict.spec.ts` · **Unit:**
`src/git-core/*.unit.test.ts`, `src/shared/git-runs.unit.test.ts` · **Contract:** [contracts/git-operations](../../contracts/git-operations.md) "git-core and the pomade-git command", [contracts/git-state-and-history](../../contracts/git-state-and-history.md) "pomade-git runs and Runner's jobs", [HOST-API](../../HOST-API.md) §4
"Platform reads of app APIs"

## What it does

Git operations run headless — from `pomade-runner`'s Git jobs, a terminal or an agent, with Pomade open or
closed — on the same rails as the Git panel, and report a structured result. An agent can also give work a
worktree of its own, land its branch on main and clean up ([Branches and worktrees](#branches-and-worktrees)). Runner owns *when*; git owns
*what*. Pomade shows each repo's last run on its row, marks a failed one until the user looks, words the
automatic commits in History, and — when Runner is installed and answers — shows which jobs target the repo.

## The command

```
pomade-git <commit-push | pull | push | fetch | list> <repo…> [options]
pomade-git <worktree | rebase | merge | remove> <repo> <branch> [options]

options: --json · --message <text> (commit-push, merge) · --new (worktree) · --merge-commit (merge)
         --job <name> · --wait <seconds> · --stable
```

- **Repo** — its name as the Git panel shows it (the folder name: `Knowledge`, `Pomade`; the workspace-root repo
  is the workspace folder's name), resolved by the same discovery the panel uses against the workspace Pomade
  recorded in its home (`<home>/workspace`, or `POMADE_WORKSPACE`); or a path (absolute, `./…`, `~/…`, or one that
  exists from the current folder). A name two repos share is refused with both paths; an argument that does not resolve is a **failed** result with the
reason and an empty `path` (it is not written to the run log).
- **Where it is.** A Pomade writes `pomade-git` into its command folder at start (`~/.pomade/bin`, a dev Pomade's
  `~/.pomade-dev/bin`): a shim that runs the built `out/main/pomade-git.js` with Pomade's own runtime
  (`ELECTRON_RUN_AS_NODE`), with that Pomade's home and user data. It works with Pomade closed. A source checkout
  also has `bin/pomade-git` (Node; needs `npm run build`), which targets the dev Pomade unless `--stable`.
- **Options.** `--json` prints the structured result; `--job "<name>"` (Runner passes it; one line, 1–100
  characters) words the automatic commit and adds a `Pomade-Job: <name>` trailer; `--message` (`-m`) replaces the
  default message (commit-push and merge); `--new` and `--merge-commit` are explained in
  [Branches and worktrees](#branches-and-worktrees); `--wait` is how long a busy repo is waited for (default 30 s, `0` = not at
  all); `--stable` picks the stable Pomade's workspace and user data instead of the dev Pomade's (only the source
  checkout's `bin/pomade-git` defaults to the dev one). `-h` / `--help` prints the usage and exits 0.

| Operation | Steps, in order |
|---|---|
| **commit-push** | agents → commit (if anything changed) → pull (fetch + rebase onto the upstream; skipped when the branch is not on the remote yet) → push |
| **pull** | agents → pull (fetch + rebase); only on a repository with nothing uncommitted |
| **push** | push this branch's commits (`-u` to its own name when it is not on the remote yet) |
| **fetch** | fetch the branch's remote (else `origin`, else the only remote), with `--prune`: remote-tracking branches deleted on the remote go |

commit-push, pull and push refuse a repo with a rebase, merge, cherry-pick or revert in progress and one on a
detached HEAD (**failed**, with what to do); commit-push also refuses a conflicted file, and commit-push and pull a
missing git identity when they would commit or replay commits.

**The automatic commit.** `Committed automatically · job "Knowledge twice daily" · 2026-11-09 13:00`, blank line,
`Pomade-Job: Knowledge twice daily`. Without `--job`: `Committed automatically · 2026-11-09 13:00`. It commits
every change the repo's state lists — nested repos' files stay theirs, as in the panel.

## Branches and worktrees

The Git panel's own operations ([branches and worktrees](./branches-and-worktrees.md)), by one implementation
(`git-core/branches.ts`). What the panel refuses is refused here, and no option forces it. From a branch to main:

```
pomade-git worktree QuizLab fix-login --new --json          # results[0].worktree is the folder: work and commit there
pomade-git rebase QuizLab fix-login --json                  # when main moved on: the branch on top of it
pomade-git merge QuizLab fix-login --message "Fix the login" --json
pomade-git remove QuizLab fix-login --json
```

| Operation | What it does | Panel's name |
|---|---|---|
| **worktree** `<repo> <branch>` | checks the branch out in a new folder, `<project>/.pomade/worktrees/<repo>/<branch>` (inside the repo when it is outside the workspace); this checkout stays as it is. `--new` makes the branch, at the local main's newest commit; `origin/<branch>` gets a local branch that follows it | Check out to a worktree |
| **rebase** `<repo> <branch>` | puts the branch on top of the **local** main, in its worktree (a temporary one when it has none). Run `pull` first for the remote's newest. Not for the branch the repo's own checkout is on | Rebase onto main |
| **merge** `<repo> <branch>` | lands the branch on main as one commit (squash), or with `--merge-commit` keeps its commits under a merge commit. Default message: the branch and its commits' subjects. It lands locally: `push` or `commit-push` sends it | Merge into main |
| **remove** `<repo> <branch>` | deletes a branch that has landed, and its worktree folder with the ignored files in it. A remote branch of that name stays | Remove branch and worktree |
| **list** `<repo…>` | reads every local branch and worktree; changes nothing, takes no lock and is not in the run log | In progress |

- **The repo's own checkout.** These operations work on it, also when `<repo>` is a path to one of its worktrees; the
  result's `repo` and `path` are the checkout's. merge needs it **on main with nothing uncommitted**.
- **Nothing to do is `done`**, with the step `skipped`: a rebase of a branch on top of main already, a merge of one
  main has already.
- **A conflict puts everything back and fails.** Where the panel stops for a person, the command aborts, checks HEAD,
  branch, index and status against the state before, and names the files in `conflicts` and in the reason. To go on:
  `git rebase main` in the branch's worktree, solve it there, then `merge` again. A commit that a hook refuses, or
  any other failure, is put back the same way; a worktree that could not be made leaves neither folder nor branch.
- **Landed** means the branch's tip is reachable from main, or a squash took exactly that tip and its commit is still
  on main. A squash is recorded in `pomade-landings.json` in the repo's common git directory
  (`git-core/landings.ts`), by the panel and the command alike, so each knows the other's. A commit made on the
  branch since, or a squash commit that was rewritten — amended, or replayed by a pull that rebases main before it
  was pushed — makes the branch not landed: **run `remove` right after `merge`**. A branch with no commit of its own
  counts as landed.
- **Agents.** Each waits for the folder it changes: rebase and remove are skipped while an agent is live in the
  branch's worktree, idle or not; merge while a busy one is in the repo's own checkout. Only agents in the folder or below it count, as in the panel.
- **remove refuses the folder you are in**: a worktree the command, or the agent that runs it, works in.
- **Locks.** All but list hold the repo's lock; merge, rebase and remove also the lock of the branch's worktree.
- **A stop** (Ctrl-C, SIGTERM) sent during one of them waits until it has finished or put everything back. A `SIGKILL`
  cannot be held: a merge it cuts shows in the Git panel as a stopped merge, with Abort.

**What each refuses.** `failed` unless it says skipped; the reason is the panel's sentence.

| Operation | Refusals |
|---|---|
| all | the repo is not found · not a git repository · a worktree of a repository with no checkout of its own · busy for longer than `--wait` (**skipped**, not for list) |
| worktree | no such branch (without `--new`) · the branch exists (with `--new`) · not a valid branch name · no main to start from · checked out here or in another worktree (it names the folder) · a local branch of the remote one's name exists |
| rebase | no main · no such local branch · main itself · the branch of the repo's own checkout · an agent in its worktree (**skipped**) · an operation in progress or uncommitted changes in its worktree · no git identity · it would overwrite ignored files · a conflict |
| merge | an operation in progress · no main · no such branch · main itself · the checkout is not on main · a busy agent in the checkout (**skipped**) · uncommitted changes in the branch's worktree or in the checkout · no git identity · it would overwrite ignored files · a conflict · a hook refuses the commit |
| remove | no such local branch · main itself · **not landed** · the checkout is on it · an agent in its worktree (**skipped**) · its worktree is locked, has uncommitted changes, or is the folder you work in |

## Rails

The panel's rails (`git-core/rails.ts`): no prompt can ever wait (`GIT_TERMINAL_PROMPT=0`, ssh in BatchMode, every
step bounded, stdin closed), never `--force`, `reset --hard`, `clean` or stash. On top:

- **One operation per repo** — the lock in the repo's git directory (`pomade-operation.lock`, `git-core/lock.ts`),
  shared with the Git panel's operations across processes. A busy repo is waited for, then **skipped** as busy. A
  holder whose process is gone, or a lock older than any operation can run, blocks nobody. The Git panel's
  background fetch is asked to give way and does (at most 5 s, whatever `--wait` says).
- **The agent that runs the command never holds it** (`git-core/live-agents.ts`), for every operation: a process is
  the caller's when the command descends from it; an entry of Pomade's when it names the nearest process above the
  command that any entry names — a terminal's shell (then the command must descend from every shell behind the
  entry) or a session's root process (`pids`) — or, for an entry that names none (a Runner run), when it has the
  folder and the name of the caller's process. Nearest counts because the sessions an app runs itself all descend from
  that app's backend. Any other agent holds it, one with the same name in the same folder included.
- **Agent live here?** commit-push and pull ask (push and fetch touch no file; branches and worktrees: above): Pomade over its socket
  (`agents.liveIn` — the agents in its terminals and, when `pomade-agents` answers, its agent tabs, Runner runs
  and apps' own sessions, each with its `state` when known and the shells of the Pomade terminals it runs in,
  `terminalPids`, or its root processes, `pids`; and, apart, the root processes of the sessions that change no
  folder, `noFolderPids`)
  **and** the `claude` / `codex` processes on this Mac whose
  working directory reaches the repo (`ps` + `lsof`, `git-core/agent-processes.ts`, each with its ancestors' pids) —
  an agent started in another terminal app counts too. **Reaches** = the repo's folder, inside it, **or a folder that
  holds it** (`reaches`; real paths): an agent working in a project can change a repo nested in that project, and one
  at the workspace root holds every repo. Both sources are cut to this rule (`agents-live.ts` `agentsReaching`, the
  socket's `agents.liveIn`). From both, whoever is inside one of the repo's worktrees or in a repository nested in it is
  then dropped: it works on another checkout (`agentsOnCheckout`, `git-core/branches.ts`, the rule of `merge` and the Git
  panel too). A folder git cannot read stays, and so does one that holds the repo: a commit in a linked worktree waits
  for a busy agent in the main checkout above it. The repo is **skipped**, reason `agent working`, for an
  agent that works or waits for the person: an entry whose `state` is `working` or `needs-you`, or has none
  (not known counts as working), and an agent process unless it runs under the terminal shell or the root process of an entry Pomade
  reports `idle`. An `idle` agent and its own process do not hold the repo; the step is done
  and names them (`no agent working here — idle: claude in <cwd> (per Pomade)`). A process whose nearest named root is
  one of `noFolderPids` holds nothing, working or idle, wherever it stands. Pomade closed → only the
  processes answer, and every one holds the repo. The same goes for the sessions of an app while `pomade-agents` is
  absent or left alone after a timeout: a `claude` or `codex` process holds the repo, working or idle, and a session
  whose program has another name is missed. The Git panel reads the repository's own checkout by the same busy / idle
  reading (`isBusyAgent`: Merge into main, Pull, Rebase and Switch branch wait for a busy agent, not an idle one), but
  counts only agents in the folder or below it, not above (`agentsLiveIn`); in a branch's worktree it counts every live
  agent, idle or not ([branches and worktrees](./branches-and-worktrees.md) "Agent live here?"). The run's `agents`
  step names an agent by its own folder (`agent working: claude in …/delta (per Pomade)`).
- **A repo's own worktrees are never committed** as new links: commit-push commits what the repo's state lists, and that leaves
  them out ([git-state-and-history](../../contracts/git-state-and-history.md)).
- **Nothing changes unless their changes can come in.** commit-push fetches first; a fetch that fails (network,
  auth) commits nothing. A rebase that conflicts is aborted, the commit this run made is taken back
  (`reset --soft` to the commit before + the index file restored byte for byte) and the repository is checked
  against the state before the run (HEAD, branch, index, full status): **failed**, *"Their changes conflict with
  yours in notes.md. Nothing was changed — the repository is exactly as before, and nothing was pushed."* — or, when
  the check finds a difference, it says so and what differs.
- **A push that fails keeps the commit** (and the changes that came in): the reason starts *"Committed a1b2c3d, but
  it was not pushed: …"*; the next run pushes it.

## The result

`--json` prints `GitRunOutput { op, job, at, results: GitRunResult[] }` (the type and its check `isGitRunOutput` are in
`pomade-kit/protocol`, for Runner), one result per repo argument:

```ts
interface GitRunResult {
  repo: string                    // the panel name
  path: string                    // absolute (real path); '' when the argument did not resolve
  op: 'commit-push' | 'pull' | 'push' | 'fetch'
  status: 'done' | 'skipped' | 'failed'
  reason: string | null           // null when done; 'agent working', 'busy — …', or the failure in words
  steps: GitRunStep[]             // { step: 'agents' | 'commit' | 'pull' | 'push' | 'fetch'; outcome: 'done' | 'skipped' | 'failed'; detail: string; commits?: number }
  commit: string | null           // the full hash of the commit this run made and kept
}
```

A `GitRunStep` is `{ step, outcome, detail, commits? }`: `commits` (a non-negative integer) is set only on a `pull`
step that is `done` — in a `pull` run and in a `commit-push` run — and counts the commits got from the remote,
`0` when up to date; `detail` keeps the sentence (*got 2 commits from origin/main*). Every other step has no
`commits` key.

**worktree, rebase, merge, remove and list** print `GitBranchOutput { op, job, at, results: GitBranchResult[] }`
(`isGitBranchOutput`):

```ts
interface GitBranchResult {
  repo: string; path: string      // the repo's own checkout; path '' when the argument did not resolve
  op: 'worktree' | 'rebase' | 'merge' | 'remove' | 'list'
  status: 'done' | 'skipped' | 'failed'
  reason: string | null           // null when done; 'agent working', 'busy — …', or the refusal in words
  steps: { step: 'agents' | 'worktree' | 'rebase' | 'merge' | 'branch' | 'list'; outcome; detail: string }[]
  commit: string | null           // merge: the commit on main (full hash); null when nothing was merged
  branch: string | null           // the local branch; null for list
  worktree: string | null         // the folder made, removed, or holding the branch
  conflicts: string[]             // the files that conflicted, relative to the repo's root
  list: {                         // list only, else null
    main: string | null
    checkout: { branch: string | null; uncommitted: number; agents: string[] }
    branches: { branch: string | null; tip: string; worktree: string | null; current: boolean; ahead: number;
                behind: number; uncommitted: number; landed: boolean; agents: string[] }[]   // most recent first
  } | null
}
```

`GIT_RUN_OPS` in the kit stays the four operations a scheduler can target; these are `GIT_BRANCH_OPS`.

Without `--json`, one block per repo: `Knowledge · Commit & push · done`, then a line per step.

**Exit codes:** `0` every repo done or skipped (a script that goes on must read `status`: skipped is not done) · `1` a repo failed · `2` the command line was wrong (nothing ran). The codes (`GIT_RUN_EXIT_OK`, `GIT_RUN_EXIT_FAILED`, `GIT_RUN_EXIT_USAGE`) and the job-name limit (`JOB_NAME_MAX_LENGTH`) are defined in `pomade-kit/protocol`, shared with Runner; `git-core/command.ts` and `src/shared/git-runs.ts` import them.

## In Pomade

- **The run log.** Every repo's result (but `list`'s) is appended to `<userData>/git/runs.jsonl` (machine-local; rotated to
  `runs.1.jsonl` past 1 MB), with Pomade open or closed. Pomade watches it.
- **The repo row** (All repositories / a project's repos) shows the last run under the remote line:
  `Commit & push done 13:00 · committed a1b2c3d`, `… skipped 13:00 · agent working`, or the failure in red, its
  reason on up to two lines. A run on a branch reads by the panel's name for it and its last step: `Merge into main done
  13:00 · landed “fix-login” on main as 1 commit (a1b2c3d)`. In progress and the branch tab read again after every run in the log (not `list`). Its hover (the shared `Tooltip`) lists the job, the reason and every step.
- **The badge.** A failed run marks the repo row (marks-store source `git-run:<root>`) — at once when Pomade is
  open, at the next launch when it was closed — until the repo is opened. The mark rolls up to the **Git strip icon**
  of every project that holds the repo (the repos its Git panel lists; the Workspace project holds every repo), not
  of the others, and to the **rows of those projects** in the Projects panel, where it is summed with the row's other
  marks ([operations and safety rails](./operations-and-safety-rails.md) "Failure marks"). Opening the repo clears
  every mark of the failure, in every project, and writes a `seen` line into the log, so the badge does not come back.
- **History** shows a commit carrying `Pomade-Job:` as *Committed automatically · job "<name>" · 13:00* (its full
  subject on hover).
- **Scheduled line (rule 7).** When `pomade-runner` is installed and serving, each row asks it "which jobs target
  this repo" (`jobs.forRepo`, HOST-API §4) and shows one line per job: *Scheduled: Commit & push · 13:00, 20:00 —
  edit in Runner*, or *Job: Pull · manual — edit in Runner* when Runner plans no run for the job (`jobLineLabel`:
  no `nextRun` — a manual job, or any job while Runner's switch is off). The hover is the shared `Tooltip` and always
  has three lines (`jobHoverLines`): `Job "Pull delta" in Runner`, `Next run 13:00` or `No run planned`, `Last run
  13:00 · done` or `Not run yet`. **edit in Runner** opens Runner's tab at the job's route. Runner absent, not answering within 1.5 s, or answering something else → no line. Asked when the row
  shows, when the window regains focus, and when Runner starts or stops serving or publishes `jobs.changed`
  (its jobs changed) or `runs.changed` (a run ended, moving a job's next and last run) — the panel listens once
  for all rows.
- **Reveal.** A repo's `path` from a run result is what an app passes to `git.reveal` to open that repo's view in
  the Git panel ([Git panel](./git-panel.md) "Reveal a repo").

## Module layout (git-core)

`src/git-core/` is the git logic with no Electron dependency (D4): the main process and the command use the same
code. Lint refuses an `electron`, main-process or renderer import there.

| File | What |
|---|---|
| `repo-state.ts` | discovery, a repo's state, remotes, read-only git calls (`main/git-state.ts` schedules and broadcasts them) |
| `rails.ts` | running git without prompts, steps, the token and fingerprint, push targets, explicit pushes, every fetch (`fetchFrom`, `--prune`) (`main/git-run.ts` re-exports them and adds `stateOf` / `withRepoLock`) |
| `lock.ts` | the cross-process repo lock |
| `commit.ts` | commit every listed change; take a commit back |
| `sync.ts` | rebase onto the upstream, aborting and checking a failure (the command's pull) |
| `branches.ts` | the operations on branches and worktrees, and the local rows of In progress; `BranchWorld` is what the caller supplies: live agents, project folders, and whether a person is there to finish a stopped merge (`main/git-branches.ts` for the panel) |
| `landings.ts` | the record of squashed branches |
| `live-agents.ts` | the agents the command waits for, the one that runs it left out |
| `agent-processes.ts` | agent processes whose folder reaches a folder (is it, is inside it, or holds it), each with its ancestors' pids; the path tests `isAtOrBelow` (the Git panel's) and `reaches` (`agents.liveIn`'s) |
| `run-log.ts` | the run log on disk |
| `command.ts` | the command: arguments, repo names, the whole-repo operations, locks, output |
| `branch-command.ts` | the command's operations on branches and worktrees |
| `pomade-git.ts` | the entry: environment, the socket probe; built to `out/main/pomade-git.js` |

Tickets: E-042, E-053, T-199, T-248, T-320, T-321, T-322, T-323, T-353, T-354, T-355, T-356, T-364, T-386, T-422.
