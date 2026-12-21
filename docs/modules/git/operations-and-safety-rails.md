---
doc: docs/modules/git/operations-and-safety-rails.md
audience: engineers, product
holds: the reviewer's git operations (commit & push, get their changes, undo, discard, connect remote, track with git) and the rails every operation runs on
kind: reference
---

# Git operations and safety rails — commit, push, undo, discard, connect

**Module:** `git` · **UI:** the [Git panel](./git-panel.md)'s repo view — **Commit & push…** in Changes, the
discard arrow on a change row, the `⋯` menu in the repo head, the **Discarded** section; **Track with git** in
the project dialog ([groups & projects](../projects/groups-and-projects.md)) · **Code:** `src/main/git-ops.ts`, `src/main/git-discard.ts` + `discarded-copies.ts` (Discard),
`src/main/git-run.ts` + `src/git-core/` (the rails, shared with [`pomade-git`](./pomade-git.md)), `src/shared/git-ops.ts`, `src/shared/git-glossary.ts`, `src/renderer/modules/git/ops/`,
`src/renderer/modules/git/GitTerm.tsx`, `src/renderer/modules/git/repo-holders.ts`, `src/renderer/stores/marks-store.ts` · **e2e:** `git-ops.spec.ts`, `git-discard-files.spec.ts`, `git-ops-new-project.spec.ts`, `git-failure-marks.spec.ts`, `git-reveal-conflict.spec.ts` ·
**Contract:** [contracts/git-operations](../../contracts/git-operations.md) "Entry points", "Requests", "Previews and results", "Rails"

## What it does

The operations that change a repository, built so a first-time committer cannot lose work: every operation says
what it will do before it runs, every one is undoable or previewable, nothing discarded is lost for 7 days (pictures and other binary files too),
failures are explained in plain words with a copy button, and a failure leaves a mark until it is seen. The
operator's operations — staging, branches, Fetch, Pull, Publish, Rebase and the conflict tab — run on the same
rails: [operator layer](./operator-layer.md).

## Preview, then run

Every operation is two calls to main: **preview** reads the repository and returns exactly what will happen — or
`blocked`, why it cannot happen now — and **run** does it. The preview carries a token (HEAD, the branch, its
upstream and every uncommitted path with its status); run refuses with *"The repository changed since the
preview"* when the repository no longer matches, so an agent writing in between can never make an operation do
something other than what was shown. Previews reload whenever the repo's state changes. While a preview of the
same request reloads, its button stays clickable — the run's token check is the guard — so a click is never
dropped; only a preview of a different request (none shown yet, or Connect remote's "Asking the remote…")
keeps the button off (`usePreview`'s `loadingNew`).

| Operation | Where | What the preview says |
|---|---|---|
| **Commit & push** | Changes head → an inline box: message, preview line, **Push after committing**, one button | *This will commit 5 files and push 1 commit to GitHub (origin/main).* — Push after committing off (**Commit**): *This will commit 5 files. Nothing is pushed — the commit stays on this Mac until you push.* — local only: *This will commit 5 files. No remote — the commit stays on this Mac.* — nothing to commit: *This will push 2 commits to …*; a branch not on the remote yet adds *— a new branch there.* |
| **Get their changes, then push** | the failure of a rejected push, a blocked Push, the went-different-ways bar, and `⋯` (with commits to push) | *This will get the new commits from GitHub (origin/main), put your 1 unpushed commit on top of them (rebase), then push. If their changes conflict with yours, a conflict tab opens: combine them there, then it pushes — or abort, back to before.* |
| **Undo last commit** | `⋯` | not pushed: *Not pushed yet — this takes back “Fix typo”: the commit goes away and its changes are back as uncommitted.* · pushed: *Already on GitHub — this adds a commit that cancels “Fix typo” (revert) and pushes it. Nothing is rewritten.* |
| **Discard changes** | the arrow on a change row (one file), `⋯ › Discard all changes…` | *This will discard the changes to 2 files. What they hold now is kept for 7 days in Document history.* (*… under Discarded.* when Document history cannot show some of it) plus one line per file, per file that stays, and the bounds of byte copies when they matter |
| **Connect remote** | `⋯`, on a repo with no remote | after **Check**: *github.com/you/repo answered — it has 3 branches. This will add it as the remote “origin”; Commit & push then sends your commits there.* |

The host is named from the remote URL: GitHub, GitLab, a host name, or the path of a local remote.

**Push after committing.** On a repo with a remote, the commit box has a checkbox under its preview lines —
shown while there is something to commit, on each time the box opens. It decides whether a commit is pushed, for
both buttons: **Commit & push** / **Commit** and, while anything is staged, **Commit staged & push** / **Commit
staged**; the preview lines follow it. Off, the commit lands, the repo head shows it unpushed (↑1) and the repo
view lists it under **Not pushed** ([Git panel](./git-panel.md)); a later **Push…** sends it — with nothing to
commit the box takes no message, its one button is **Push**. The choice rides in the request (`push`), so the preview and the run agree. Without a remote
there is no checkbox: the commit stays on this Mac.

**The message gates every commit button.** While the message is empty (or only whitespace) **Commit & push** /
**Commit** and **Commit staged & push** / **Commit staged** are all disabled, in either state of **Push after
committing**, and a disabled button is drawn so — half opacity, a not-allowed cursor — whichever variant it is. Typing
a message enables them together. **Cmd+Enter** (Ctrl+Enter elsewhere) in the message box runs the staged commit while
anything is staged, else the all-changes one; **Esc** closes the box. A failed commit stays in the box with its copy
button. A box with nothing to commit has no message field; its **Push** is not gated.

## The rails

- **Never** force-push, `reset --hard`, `clean`, or `stash` (P-032), and never delete a branch that has not landed
  on main ([branches and worktrees](./branches-and-worktrees.md) "Landed — remove branch and worktree?").
- **One operation at a time per repository.** A second one, while the first runs, is refused: *“Commit & push”
  is still running in this repository — wait for it to finish, then try again.* Refused, not queued: what it
  previewed may not hold once the first is done. The lock is a file in the repo's git directory, so a
  [`pomade-git`](./pomade-git.md) run in the same repo holds it too.
- **The background fetch gives way.** The repo view's quiet fetch ([branches and
  worktrees](./branches-and-worktrees.md) "In progress") holds the lock as a *background* operation. Anything the
  user asks for meanwhile — a stage, a commit, Fetch itself, a `pomade-git` run — does not get refused because of
  it: it leaves a give-way request next to the lock (`pomade-operation.yield`), the fetch stops its git (SIGTERM,
  then SIGKILL after 2 s; a stopped fetch has changed nothing but remote-tracking refs, each updated whole) and
  lets go, and the operation runs. It waits for that at most 5 s; a background holder that still has not let go
  then refuses it as busy, like any other holder. A background operation itself never waits: on a busy repo it is
  skipped. Only Fetch runs in the background.
- **git never waits for a prompt.** Every mutating call runs with `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`,
  ssh in `BatchMode` (the user's own ssh command — `GIT_SSH_COMMAND`, else the repo's `core.sshCommand` — and
  `~/.ssh/config` are kept; only `-o BatchMode=yes` is added), editors set to `true`, stdin closed, and a time
  bound: 60 s for a network step (fetch, push, ls-remote), 120 s for a local one (a commit with its hooks, a
  rebase, a revert). **Pomade stores no credentials**: the system `git` uses whatever auth works in a terminal
  (SSH agent, credential helper, `gh auth`).
- **An agent busy in the checkout holds it.** While an agent works or waits for the person in the repository's own
  checkout (an idle one does not), the operations that rewrite its files — Merge into main, Pull, Get their changes
  then push, Rebase, Switch branch — are blocked in their preview and refused at run; commit, push, publish, fetch,
  stage, New branch, undo and discard are not ([branches and worktrees](./branches-and-worktrees.md) "Agent live here?"). `pomade-git` holds to the same rail, except that the agent that runs the command does not hold it ([pomade-git](./pomade-git.md) "Rails").
- **A commit takes exactly the previewed files** (`git add -A` on those paths, literal pathspecs, nested
  repositories left out), the message as typed (`--cleanup=whitespace`: a line starting with `#` stays). Hooks
  run. When the commit fails, the index is put back as it was before the files were added.
- **Pushes are explicit**: `git push --porcelain <remote> refs/heads/<branch>:refs/heads/<upstream branch>`,
  with `-u` when the branch has no upstream (it then goes to `origin`, or the only remote, under its own name).
  A remote that fetches only main and yours gets the pushed branch's refspec first, so the push leaves a
  remote-tracking branch ([branches and worktrees](./branches-and-worktrees.md) "Which branches a remote fetches").
- **Every fetch is `git fetch --prune --no-write-fetch-head <remote>`** (`fetchFrom` in `git-core/rails.ts`): the
  panel's Fetch and background fetch, the fetch inside Pull and Get their changes then push, and
  `pomade-git`. Prune touches `refs/remotes/<remote>/` only.
- **Git identity.** No `user.name`/`user.email` (config or the `GIT_AUTHOR_*` env) blocks a commit up front with
  *Git doesn’t know your name and email yet…* and the two `git config --global` lines to run (the copy button
  copies them). Never a silent failure.
- **A half-done git operation** (a rebase, merge, cherry-pick or revert in progress) blocks every operation with
  what is going on; a detached HEAD blocks committing and undoing.

### Get their changes, then push

Runs only when nothing is uncommitted (untracked files included) — refused up front otherwise — so a conflict can
always be undone exactly, without stashing — only with commits of its own to push (else it is Pull), and not while an
agent is busy in the checkout. Steps:
`fetch <remote>` → nothing new: push → else Pull's rebase onto `@{u}` ([operator layer](./operator-layer.md) "Fetch,
Pull, Rebase": the fingerprint recorded, the ignored-file check, `rebase --rebase-merges --no-autostash
--no-update-refs`) → push. **A conflict** stops the rebase and opens the [conflict tab](./conflict-tab.md), with the
push remembered: when the rebase finishes there, the branch is pushed (*Rebase finished — “main” is on top of
origin/main — and pushed to …*); the last file's preview says so. A push that then fails says the rebase finished
and the commits are on this Mac. **Abort, back to before** drops the push and is checked against the fingerprint.
Any other rebase failure is aborted and checked as for Pull. The remembered push lives in memory: after a restart the
rebase still finishes, unpushed.

**Seen before pushing.** The Push box (nothing to commit) is blocked while the upstream has commits this branch
lacks as of the last fetch — *origin/main has 1 commit you don’t have yet — get their changes first, or the push is
turned down.* — and offers **Get their changes, then push…**; with something to commit, the preview says the push
would be turned down.

### Undo last commit

**Pushed** means a remote-tracking branch holds the commit (`git branch -r --contains`): a commit made here reaches
a remote only by a push from this clone, which moves the tracking ref, so no fetch is needed to know.

- **Not pushed → `git reset --soft <commit>^1`.** Only the branch pointer moves; the index and every file stay
  byte-identical, so the commit's changes show as uncommitted and nothing else moves. `--soft` rather than
  `--mixed`: `--mixed` would also reset the index, dropping anything staged before the commit — `--soft` touches
  nothing but the pointer — what was staged stays staged. An
  unpushed merge goes back to its first parent; what it brought in is uncommitted.
- **Pushed → `git revert --no-edit [-m 1] <commit>`, then push.** A merge is reverted against its first parent.
  Needs nothing uncommitted (the cancelling commit holds only the undo). A failed revert is aborted.
- **The repository's first commit cannot be undone** — there is no earlier state to return to, and reverting it
  would be a commit that deletes everything. The preview says so.

### Discard changes

Per file and for all. Nothing goes before what it holds is safely kept for **7 days**, in one of two forms:

- a **discarded change** in [E-035](../editor/save-and-file-lifecycle.md)'s drafts store (reason `git-discard`) for a text — valid UTF-8 that round-trips exactly, no NUL byte, at most **2 MB**, not a picture — which [Document history](./document-history.md) shows and restores;
- a **discarded copy** (`discarded-copies.ts`) for anything else: every raster picture, other binary files, files over 2 MB and text that is not UTF-8. It is the file's exact bytes and permission bits (not Finder tags or dates), in `<user data>/recovery/discarded/` beside the drafts — on this Mac, not in the workspace. Each copy is streamed to a temporary file, flushed, read back and compared by SHA-256 before it is named; its record is written last, so a copy without one is none.

A file whose staged version differs from both the last commit and the file keeps that staged version too (`git-discard-staged`), in the same two forms. The steps (`git-discard.ts`):

1. **Plan.** Read every file the discard will remove or replace (a modified file, a new file, a renamed file and the name it goes back to), say how each is kept, and put each file's state (identity, size, permissions, modified time) in the preview's token — a file written after the preview turns the run down (*The repository changed since the preview*). A file that cannot be kept **stays**, with its reason (below).
2. **Keep everything, or discard nothing.** All drafts and copies are written and checked; when one fails the ones written are removed and nothing is discarded.
3. **Read again.** Every file is hashed once more; one that is not what was kept (an agent writing now) drops the kept copies and nothing is discarded (*X changed while Pomade was keeping a copy of it … Nothing was discarded — look at the preview again.*).
4. **Discard.** Each file is compared with its planned state once more in the call before it goes; one that another program wrote in that moment stays, and the result names it (*X changed meanwhile and was not discarded.*). New files are untracked (`git rm --cached`) and deleted, tracked ones restored from the last commit (`git restore --source=HEAD --staged --worktree`), a deleted file comes back, a rename goes back. Never `clean`. An untracked folder is discarded file by file; folders left empty go.

**The bounds.** At most **500 files** per discard (more: the whole discard is blocked). For copies: **100 MB** a file, **500 MB** a discard, **1 GB** in all for a workspace (`DISCARD_COPY_MAX_BYTES`, `DISCARD_TOTAL_MAX_BYTES`, `DISCARD_SPACE_BYTES`); not settings. When the 1 GB is full, files stay until copies pass their 7 days or are deleted in Settings; no copy younger than that is removed to make room. The dialog says them under the list (*Pomade keeps up to 100 MB a file, 500 MB a discard, 1 GB in all.*) whenever a copy is made or a file stays for size. A file that stays says why, line by line: over 100 MB; *the copies of one discard come to at most 500 MB. Discard it on its own*; no room for its copy (*Settings › Local history › Delete versions now makes room*); a symbolic link; a submodule or another repository; a staged version that is only a Git LFS pointer; a file Pomade may not read. Nothing is ever lost silently.

**Getting it back.** The **Discarded** section lists the files whose kept copies are not back ([Git panel](./git-panel.md) "Discarded"). A row that Document history can show (a text, or a picture up to 32 MB) opens the document — even when the file is gone — with its Document history showing the *Discarded change · Nov 10 19:32* row: compare it, or **Restore** it (a text into the editor as an unsaved edit, a picture [onto the disk at once](./document-history.md#pictures)). Every other copy is *file only*: its row opens nothing and has only **Restore file** and **Forget**.

**Restore file** (`recovery.restoreDiscarded`) writes a copy's exact bytes back to the path it had, recreating its folder, with its permission bits; it checks the hash first and writes nothing for a damaged copy (*The kept copy is damaged. Nothing was written.*). It **never writes over a file**: the copy is linked into place, which fails where anything exists. When a file is there the row asks *photo.png is there now and stays as it is. Restore the discarded one beside it, as photo (discarded).png?* — **Restore** writes `photo (discarded).png` (then `photo (discarded 2).png`), **Cancel** changes nothing. A row with several kept copies opens a menu naming each by its time, `· staged version` and size. A restore to the file's own path hides the row once the file holds it, and a picture's open tab shows it as Pomade's own change.

**Forget** deletes every kept draft and copy of the file, so its History loses the *Discarded change* rows too. The copies leave after 7 days (at launch and before another copy is kept) and by Settings ▸ General ▸ Local history ▸ **Delete versions now** ▸ **Discarded**, which counts and deletes drafts and copies together ([settings](../core/settings.md)).

### Connect remote

`⋯ › Connect remote…` on a repo with no remote. Paste an address, **Check**: `git ls-remote --heads <url>` must
answer before anything is added (an option-like or spaced address is refused before git sees it). Then **Connect**
runs `git remote add origin <url>`. Pomade does not create remote repositories; the next Commit & push publishes
the branch there (`-u`).

## Failures in plain words

git's output is mapped to a sentence (`classifyGitError`): auth (*GitHub refused the push — not signed in. Run `gh
auth login` in a terminal.*; over ssh: *your SSH key was not accepted. Check it with `ssh -T git@github.com`*;
GitLab: `glab auth login`; another host: make `git push` work in a terminal), a missing repository, the remote
moved on, a hook or protected branch refusing (*GitHub refused the push: protected branch hook declined.*), the
network, a lock held by another git program, a timeout, a missing identity. Anything else shows **git's last
error line** (the last `fatal:`/`error:` line, else the last line). Pomade's own sentences show git's line under
them. The **copy button** copies the command to run, or git's line.

A commit that landed before a failing push says so first: *Committed 9da208b, but it was not pushed. …* — the
commit stays; the box then offers **Push**, or **Get their changes, then push…** when the remote moved on.

## Failure marks

A failed operation shows a toast, stays in the box or dialog where it was started, and marks the **repo's row**
in the repo lists (`marks-store`, source `git:<root>`, target `row:repo:<root>`; a failed
[`pomade-git`](./pomade-git.md) run marks the same row, source `git-run:<root>`). The mark is a count of one per source
and rolls up, derived and never stored per project, to:

- the **Git strip icon** of every project that holds the repo — a project holds the repos its Git panel lists
  (`reposInScope`), the Workspace project every repo; one repo may be held by several projects, and a project that does
  not hold it shows no mark;
- the **rows of those projects** in the Projects panel (and their launchers on the collapsed rail), summed with the row's other reasons
  — unread terminal tabs, app marks, other failed repos — never one replacing another.

A repo with both a failed operation and a failed run counts 2. Opening that repository's view clears every mark of
the failure, in every project. Projects added, removed or re-rooted, and repos discovered later, re-evaluate the
marks. A refusal Pomade made before touching anything (a stale preview, another operation running, a blocked
preview) marks nothing. See [events and notices](../../contracts/events-and-notices.md) "Marks and badges".

**One outcome toast per repo.** The operation's outcome toasts carry the tag `git-op:<repo>`: a newer outcome for the
same repo replaces the older one, so a failure the next operation has moved past (a turned-down push, then **Get their
changes, then push…**) does not stay beside the conflict tab it led to.

## Explanations

Every git term in the UI — in previews, the dialogs, the repo head (branch, remote, Local only), the counts
(uncommitted, push, fetch), the `⋯` items, Track with git — explains itself on hover in one line with an example.
One source: `shared/git-glossary.ts` (`GIT_GLOSSARY`: repository, commit, uncommitted, push, pull, fetch, remote,
upstream, branch, merge, rebase, revert, undo-commit, discard, stage, worktree, local-only, conflict, publish, abort, squash, in-progress); a term in
text is a `<GitTerm>` (dotted underline), a control gets `glossaryLines(term)` as its tooltip.

## Track with git (new projects)

In the project dialog: **New from template**, or **From existing folder** on a folder that does not exist yet
(it is created — a project from scratch) → **Track with git** is checked; Create runs `git init` and a first
commit of everything, *Start <name>*. An existing folder without git → offered unchecked. A folder that is a
repository → its remote, or *Local only — commits exist only on this Mac*, and no checkbox; a folder another
repository tracks → *Tracked by the <name> repository*. When the first commit cannot be made (no identity), the
project is still created and the dialog stays open with the reason and what to run.

Tickets: E-039, E-053, E-055, T-204, T-221, T-225, T-232, T-308, T-309, T-310, T-339, T-353, T-356, T-364.
