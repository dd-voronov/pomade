---
doc: docs/modules/git/git-panel.md
audience: engineers, product
holds: the Git panel — repo lists and the repo view (head, Changes, Not pushed, Discarded, In progress, History with its ref chips and branch notes); scope, live updates, click rules; how it is built
kind: reference
---

# Git panel — repos, changes, landed work

**Module:** `git` · **UI:** the **Git** icon on the icon strip, under Files · **Code:**
`src/renderer/components/CheckToggle.tsx`, `src/renderer/modules/git/panel/` (`GitPanel.tsx`, `RepoList.tsx`, `RepoView.tsx`, `RepoStatus.tsx`,
`git-panel-store.ts`; `git.reveal` is served in `src/renderer/modules/apps/delegated-calls.ts`), `src/renderer/modules/git/repo-holders.ts` (which projects hold a repo) + `src/renderer/stores/marks-store.ts` (failure marks), `src/renderer/modules/git/RefChips.tsx` + `refs-store.ts` (chips and notes), `src/shared/git-history.ts` (`remoteLabel`, `parseRefs`, `chipRefs`, `mergedBranch`), `src/main/git-history.ts`; operations in
`src/renderer/modules/git/ops/`, In progress in `src/renderer/modules/git/branches/` · **e2e:** `git-panel.spec.ts`, `git-not-pushed.spec.ts`, `git-ops.spec.ts`, `git-operator.spec.ts`, `git-branches.spec.ts`, `git-history-refs.spec.ts`, `app-git-reveal.spec.ts`, `git-reveal-conflict.spec.ts`, `git-state-settle.spec.ts`, `git-failure-marks.spec.ts` · **Contract:** [contracts/git-state-and-history](../../contracts/git-state-and-history.md) "History", "Repo state"; [contracts/git-operations](../../contracts/git-operations.md) "Requests", "Rails", "Conflicts", "In progress and branches"

## What it does

Answers "is everything safe?", "what is not pushed yet?" and "what landed?" for the repos the Projects panel selection covers, and runs
the operations on them, each with a preview first: the reviewer's — Commit & push, Get their changes then push,
Undo last commit, Discard changes, Connect remote ([operations and safety rails](./operations-and-safety-rails.md))
— up front, and the operator's — staging, Commit staged, Fetch, Pull, Publish branch, New / Switch branch,
Rebase ([operator layer](./operator-layer.md)) — on a row's hover, in the head and one level down in `⋯`; and work
not landed yet in **In progress** ([branches and worktrees](./branches-and-worktrees.md)). While the panel is
shown, opening a repo view with a remote fetches in the background at most every 5 minutes; Fetch (or Pull)
fetches at once (every fetch passes `--prune`). Detail opens as tabs — a
[commit-details tab](./commit-details.md) for a commit, a [comparison tab](./comparison-tab.md) for a file, the
[conflict tab](./conflict-tab.md) for a stopped rebase or merge, a branch tab for an In progress row.

## Scope follows the Projects panel

| Projects panel selection | Panel shows |
|---|---|
| The Workspace row | **All repositories** — every discovered repo (nested ones included) |
| A project that is one repo, or inside one | that repo's view directly |
| A project folder holding 2+ repos | **Repositories in <project>** — the list limited to the project |

A project folder that is not itself a repo also counts the repo around it, unless that repo ignores
the folder (a workspace repo ignoring `Projects/`). That exception is the panel's own: an app's `git.read`
scope (`gitReposInScope`) always includes the enclosing repo — it reports the state around the
folder, while the panel lists what belongs to the project. From a list, a row opens the repo view; the back arrow
returns. Which repo a project drilled into is kept for the session. The shown panel itself (Files
or Git) is remembered like every side panel: per project, or one for all projects
([per-project state](../tabs/per-project-tab-state.md)). Before the first snapshot the body reads *Looking for
repositories…*; with nothing in scope, *No git repositories in this workspace.* (the Workspace project) or *This project is not
in a git repository.* The header carries **«** (*Collapse side panel (Cmd+Shift+B)*).

## Reveal a repo

An app's Host API call `git.reveal { path, projectId? }` ([HOST-API](../../HOST-API.md) §4 "`git.read`") takes the
person to a repo: main resolves `path` (real paths) to a workspace-relative repo root, and the renderer
(`delegated-calls.ts`) matches it against the git-state snapshot — no such repo is `not-found`. The target project is
`projectId`, else the active one; a repo outside that project's scope is shown in the Workspace project instead. Pomade
switches to that project, expands a collapsed side panel, selects Git and drills the project into the repo
(`git-panel-store.ts` `revealRepo`, the same `drill` a click on its row makes), whatever the number of repos in
scope: the panel shows the repo's view, with the back arrow to the list when the project holds several. A project
that is one repo shows its view anyway. A drill into another repo is replaced.

## A repo's row and header

Name (the folder name), branch (or "rebasing" while a rebase is stopped, "detached HEAD", "no commits yet"), then the marks: **● n**
uncommitted files, **↑n** commits not pushed to the upstream, **↓n** commits on the upstream not
here — *as of the last fetch*: the panel reads the remote-tracking refs; only the Fetch button on the remote line fetches. Clean and
pushed shows no marks. The second line is the repo's remote (`remoteUrl`, see
[git in the tree](./git-in-the-tree.md)) as `github.com/owner/name` — a local remote shows its path,
cut from the front — or **"Local only — commits exist only on this Mac"** in a muted
amber, wrapping rather than truncating. A branch with no upstream on a repo that has a remote adds
"· branch not pushed". A repo git cannot read shows git's error in red. The branch, the remote line and
each count explain their git term on hover (the one glossary).

The remote line ends in **Fetch** (its hover says what it does) and the repo view's head in **`⋯`**: *Pull…*
(a branch with an upstream) and *Get their changes, then push…* (one with commits to push), *Publish branch…* (a branch not on the remote
yet) · *New branch…*, *Switch branch…*, *Rebase onto main…* (off main), *Rebase onto origin/…* (a branch with an
upstream) · *Undo last commit…* (a repo with commits), *Connect remote…* (no remote) · *Discard all changes…*
(anything uncommitted). The button (*More git actions*) is disabled when the repo has no item to offer. While a rebase or a merge is stopped the menu holds only *Resolve conflicts…* and *Abort, back to
before…*, and a bar under the head says so with the same two buttons ([conflict tab](./conflict-tab.md)); another
operation stopped half-way (a cherry-pick or revert from a terminal) gets a bar saying to finish it in a terminal.
A branch that went a different way from its upstream (commits on both sides, as of the last fetch) gets a bar: *Your
branch and origin/main went different ways — 3 commits yours, 1 theirs.* · **Get their changes, then push…**.
A failed operation puts a red dot before the repo's row name in the lists, until the repo's view is opened. The mark
is on the repo's row only; the **Git strip icon** of every project that holds the repo carries it (a count, red), and
so do those projects' rows in the Projects panel ([operations and safety rails](./operations-and-safety-rails.md)
"Failure marks"). A project holds the repos its own Git panel lists; the Workspace project holds every repo.

A repo a [`pomade-git`](./pomade-git.md) run touched shows that run under the remote line (*Commit & push done
13:00 · committed a1b2c3d*; a failure in red, also marking the row, the Git icon and the rows of the projects holding
the repo — even when it ran while Pomade was closed). When `pomade-runner` answers, a line per job that targets the
repo follows: *Scheduled: Commit & push · 13:00, 20:00 — edit in Runner*, or *Job: Pull · manual — edit in Runner*
for a job Runner plans no run for (a manual one, or any job while Runner's switch is off); it is asked again when
Runner's jobs change or one of its runs ends, so the next and last run stay current. The job line's hover and the
run line's hover are the shared `Tooltip` box (white, at once on hover) — the job line's names the job, then
*Next run …* or *No run planned*, then *Last run … · done* or *Not run yet*; the run line's lists the job, the reason and
each step.

## Changes

The uncommitted files, sorted by path, with the tree's letters and tints (`M` `U` `C` `R` `D`) and
the folder after the name. A click opens the [comparison tab](./comparison-tab.md) last commit
(HEAD) ↔ the current document — a renamed file from its old name, a new file against nothing, a picture as [two pictures](./comparison-tab.md#pictures); a
deleted file opens its last committed version (with Restore file); an untracked folder is revealed
in Files. The first 500 rows are drawn, then "and N more"; an empty list reads *Nothing uncommitted.* On hover a row
shows **Stage** (+) and a discard arrow (*Discard changes…* for that file, with its preview); a conflicted file's row
has neither, and neither does any row while a rebase, merge, cherry-pick or revert is stopped. While anything is staged, Changes splits into **Staged** (rows
with **Unstage**, −) and **Unstaged**; a file staged and edited again is in both. The Changes head carries
**Commit & push…** (**Commit…** without a remote, **Push…** with only commits to send), which opens the commit
box under it — with **Commit staged** beside it while anything is staged ([operator layer](./operator-layer.md)) and,
on a repo with a remote, **Push after committing** to keep a commit local
([operations and safety rails](./operations-and-safety-rails.md)). The head button is offered on a branch (not a
detached HEAD) when there is something to commit or push, or a branch not on its remote yet.

## Not pushed

The commits on the branch that its upstream does not have yet — the head's **↑n**, with that count — newest
first, rows like History's: a click opens the commit's details, right-click ▸ **Open in a new tab**. Every
commit is listed (a merge made here and its own commits are rows of their own; a merge row has no chevron), up
to 200, then "Only the newest 200 are listed." Shown only while the branch has an upstream and is ahead of it:
a repo with no remote, a branch not on the remote yet, or a branch that is pushed shows no group. Foldable like
the other sections (every section's fold state is kept per repo for the session). After a push the commits are in
History.

## Discarded

Files whose changes were discarded in this repo, kept 7 days, newest first, with when — only those whose content is
not back. Shown only when there are any. A row whose content Document history can show (a text, or a picture up to 32 MB)
opens the document — present or gone — with its Document history, where the discarded content can be compared or
restored; a row of any other kept file (another binary file, a file over 2 MB, a text that is not UTF-8, a picture over 32 MB)
opens nothing. Pointing at a row (or focusing it) puts two icons in the place of its time: **Restore file** (a file with a
byte-exact copy) and **Forget**. What is kept and how: [operations](./operations-and-safety-rails.md#discard-changes).

**Back** (`discardedRowShown`, decided in main by `recovery.discardedFiles`): the file holds the newest kept copy
exactly (a text compared by its text, a byte copy by its SHA-256), or it was restored from Document history (any version — the restore stamps `restoredAt` on the file's
kept copies) after the newest discard and saved since (its mtime is later). A file that is gone is never back; a newer
discard makes the row show again. The section re-asks whenever the repo's changes or the kept drafts and copies change (a discard, a restore, a Forget, a deletion in Settings).

**Restore file** (the icon *Restore file*, `RestoreFileGlyph`) writes the copy's exact bytes back where the file was and
never over a file: with a file there, the row becomes *photo.png is there now and stays as it is. Restore the discarded
one beside it, as photo (discarded).png?* · **Restore** · **Cancel** (Esc cancels). A row with several kept copies opens a
menu of them (time, `· staged version`, size). A toast says `Restored photo.png.`.

**Forget** — the icon after Restore file — turns the row into *Forget the kept copy of notes.md?* (*copies* when
several) · **Forget** · **Keep** (Esc keeps); Forget deletes every kept git-discard draft and copy of the file, so its
Document history loses the *Discarded change* rows too.

## In progress

Above History, shown once the repo has a commit: one row per worktree, per local branch main lacks, then per branch
only on a remote — kind, commits ahead / behind main, uncommitted changes, a live agent (on the row of the checked-out
branch only a busy one), last activity; a row opens its branch tab. Remote branches are yours first, then the others
(past 50 of those, one *N other remote branches* row that expands into a search); a repo fetching more than 200
remote branches is offered to fetch only main and yours. Empty: *Nothing in progress — every branch is in main.* Detail:
[branches and worktrees](./branches-and-worktrees.md).

## History

The branch's own line (`git log --first-parent`) as far as its upstream has it — commits not pushed yet are
under Not pushed, not here; for a branch with an upstream History starts where the two meet (`git merge-base`),
so after a merge from the remote that is not pushed yet, the remote's commits head History. One row per landed
piece of work — subject (a commit
a Runner job made, carrying `Pomade-Job:`, reads *Committed automatically · job "<name>" · 13:00*),
relative date ("3 h ago", "yesterday", "Oct 12"), author, and the branch names below. A merge row has a chevron (or Right / Left arrow on the focused row) that expands it
to the commits it brought in (up to 200, newest first). **Every commit** (the shared `CheckToggle` — `src/renderer/components/CheckToggle.tsx`, the same switch as the
History panel's *Show all commits* and the comparison tab's *Changes only*; accessible name "Show every commit"; the
box shows its state, `aria-pressed`; its tooltip names the mode on screen) swaps in the full log; its merge rows have no chevron, since the commits they brought in are rows of their own. A row click opens the commit's
details; the row whose details tab is active is highlighted.

**Branch names on a row** (`RefChips.tsx`; the same in Not pushed, a merge's expanded commits and
[Document history](./document-history.md)'s commit rows):

- **Ref chips** at the right end of the subject line — the other local branches at that commit (outlined, branch mark),
  remote-tracking branches (dashed; `origin/feat`) and tags (grey, tag mark), in that order, each with a hover
  (*Branch feat*, *Remote branch origin/feat*, *Tag v1.0*). Never the checked-out branch — the repo head names it — and
  never the branch the row's *on* note names. A remote-tracking branch at the same commit as the local branch of its
  name is left out. The subject gives way to the chips; only a chip whose name is over 12 characters shrinks (ellipsis,
  hover names it) when the row is too narrow for every chip whole.
- **Merge tag** before the subject of a merge commit (hover: *A merge: it brought in the commits of another branch*).
- **`feat → main`** leading the second line of a merge whose message names the branch it brought in — git's `Merge
  branch 'feat'` (with its `into main`), `Merge remote-tracking branch 'origin/feat'`, GitHub's `Merge pull request
  #12 from owner/feat`, and Pomade's own Merge into main messages (the branch name, or `Merge feat`). The target is the
  message's `into`, else the branch the merge sits on. A merge whose message names no branch shows no such note.
- **`on feat`** leading the second line of a commit that such a merge brought onto the branch's line: shown where the
  list holds those commits — Every commit, a merge's expanded commits, Not pushed — and omitted for the branch's own
  commits. It is worked out from the merge's message (`git name-rev` against the checked-out branch, one call per
  page); a detached HEAD has none.

The names are read apart from the History pages (`git.refs`: local branches, remote-tracking branches and tags, the
newest 1000, an annotated tag at its commit) and re-read, 150 ms after the last change, whenever the repo's state
moves while the panel is shown — a branch or tag made in a terminal appears without reloading History.

A repo with no commit reads *No commits yet.*; a branch whose upstream shares no commit with it, *Nothing pushed yet.*
History loads 50 rows at a time; the next page loads when the end of the list scrolls into view.
Nothing is fetched while the panel is hidden. The pages — and the Not pushed list — are cached per repo
and mode against where the branch stood when they were read (HEAD, the upstream and the ↑ / ↓ counts): when
that moves (a commit from a terminal, an agent, a push, a fetch, a pull), the shown lists reload.

## Live

Repos, marks, Changes and whether Not pushed shows come from the git-state snapshot ([git in the tree](./git-in-the-tree.md)),
which main refreshes on watcher and git-metadata changes — the panel never polls. A git-metadata change also
re-reads the repos it named at bounded delays (the settle, [git in the tree](./git-in-the-tree.md) "Freshness"), so
the panel does not keep a state the disk has left — *rebasing* after a rebase that was aborted. Relative dates
re-render once a minute while the panel is shown.

## Single click, right-click

A single click on a change, a branch in progress or a commit (Not pushed or History) opens its tab through the project's
[preview tab](../tabs/preview-tabs.md) (Settings ▸ General ▸ Moving around ▸ "Single click opens a preview
tab", shared with the tree), so skimming History leaves one tab, its title in italics. Using the tab
keeps it — a click into its pane, an edit, switching away. Right-click a row ▸ **Open in a new tab**,
or Enter on a focused row, opens a tab that stays. A double click does nothing more than a click.
A deleted file's row says what opens: in a commit or branch tab **Open the deletion in a new tab**
(the comparison, a tab that stays); in Changes **View last committed version** (the deleted-file
view with Restore file, which is an overlay, not a tab). An untracked folder's row in Changes reads
**Show in file tree**: it reveals the folder in the file tree.

## Width

The panel takes the side panel's width (160–560 px). Below 200 px the "Every commit" label drops
and the box stays (its tooltip names it; the head's container query hides the label through `labelClassName`); repo names keep at least three characters while the
branch gives way first.

Tickets: E-053, E-055, T-204, T-276, T-320, T-322, T-338, T-353, T-355, T-356, T-362, T-363.
