---
doc: docs/modules/git/branches-and-worktrees.md
audience: engineers, product
holds: In progress (worktrees, branches, remote branches — yours first, the others grouped when many), which branches a remote fetches (the offer to fetch only main and yours, Fetch a branch, Fetch all branches), the branch tab, worktree checkout and where its folder goes, merge into main, landed cleanup, rebase, PR hand-off, agent-live checks and the agent session link
kind: reference
---

# Branches and worktrees — In progress, the branch tab, landing and cleaning up

**Module:** `git` · **UI:** the [Git panel](./git-panel.md)'s repo view — the **In progress** section above
History; the **branch tab** a row opens; the operation dialog · **Code:** `src/git-core/branches.ts` (the operations and the local rows; shared with `pomade-git`), `src/git-core/landings.ts` (the squash landing record), `src/main/git-branches.ts` (a thin wrapper:
the panel's list, the branch tab's reads, what this process injects), `src/main/git-fetch-scope.ts`
(Electron-free), `src/main/agents-live.ts`, `src/main/agent-sessions.ts`, `src/shared/git-branches.ts`, `src/shared/worktree-folders.ts`,
the UI in `src/renderer/modules/git/branches/` · **e2e:** `git-branches.spec.ts`, `git-branches-agent.spec.ts`,
`git-branch-session.spec.ts`, `git-app-sessions.spec.ts`, `git-remote-branches.spec.ts`, `git-fetch-scope.spec.ts`, `pomade-git-branches.spec.ts` (the same operations by `pomade-git`) · **Contract:** [contracts/git-operations](../../contracts/git-operations.md) "In progress and branches", "Rails", [HOST-API](../../HOST-API.md) §4 `apps` (Platform reads of app APIs)

## What it does

Work that has not landed is visible and workable: agents' worktrees, your own branches and colleagues'
branches on the remote show as **In progress**; each can be looked at, checked out without disturbing the
repository's own checkout, landed on main as one commit (or with a merge commit), cleaned up once it landed,
and handed to GitHub / GitLab for a pull request. Every operation runs on the same rails as the rest
([operations and safety rails](./operations-and-safety-rails.md)): a preview, a token, one operation per
repository, git that never prompts.

## In progress

Shown once the repository has a commit. One row per **linked worktree** (whatever its branch, or a detached one), per **local branch** that has commits
main does not have (except one a worktree holds — its worktree's row stands for it), then — under a *Remote*
label — per **branch only on a remote** with commits main does not have (a remote branch with a local branch of
the same name shows as that local branch; see [Remote branches](#remote-branches)). Main is the local `main`, else `master`. Each group is most recent
first. The section's count is the local rows plus every such remote branch, listed or not. Empty: *Nothing in progress — every branch is in main.*

A row: an icon (folder = worktree, branch mark = branch, cloud = remote), the branch name, an **agent** pill while
an agent is live there (in the repository's own checkout: while one is busy there), and a line `2 ahead · 1 behind · 4 uncommitted · 5 min ago` (*checked out ·* first when
the repository's own checkout is on it). **Last activity** is the newest commit, or a newer change to an
uncommitted file in a worktree. The hover says where the worktree is, what the counts mean, who is working
there, the agent session, and whether the work is in main.

**The agent session behind it.** With `pomade-agents` installed and answering, a local row gets a
third line — *agent · session name* (*unnamed session* in italics) — naming the session working on it: the one
live there, else the latest. A worktree is matched by its folder (`sessions.forRepo { folder }`), a branch by the
repository's folder and its name (`{ folder, branch }`); a remote row has none. A click (`openUserSession`) goes to the
first of these that holds:

1. the session's live agent tab;
2. for a session an app runs or ran itself (`reported`, HOST-API §4 `sessions.list`), the page that app named. With no page, or one
   that does not open, nothing starts: such a session is never resumed;
3. for a session that runs now outside agent tabs, such as a Runner run, nothing starts;
4. the session resumed in a new agent tab in its start folder, in its project (the Workspace project when it
   has none or that project is gone — PLATFORM rule 9), the same as `agentTabs.resume`.

Where nothing starts, a toast says why. The row's hover says what a click does (`session-click.ts`), and of a live session no agent tab holds that *it runs without a tab*. Without the app (absent, not
responding, a malformed answer) there is no line and nothing else changes.

The list is read when the repo view shows and again whenever the repo's git state moves, a `pomade-git` run in that repo ends (a run can check a branch out to a worktree without any change git state follows), an agent starts or
ends, an agent tab's session changes, or the Agents app starts or stops serving or says its sessions or what is
live changed (`sessions.changed`, `liveNow.changed` — the panel listens once for all repos). **Opening the repo view fetches in the background** (the remote the branch follows, else `origin`), at most
once every 5 minutes per repository, quietly: a failure or a busy repository is left to the Fetch button. It runs
as a background operation, so it never makes the user's own operations wait or refuses them — it gives way
([operations and safety rails](./operations-and-safety-rails.md) "The rails").

### Remote branches

One `git for-each-ref --no-merged=refs/heads/<main> refs/remotes` lists every branch only on a remote that main
does not have, with its tip's author and committer email; the *Remote* label's count is that total. Only the
rows that are listed read anything more (ahead / behind, the pull-request link), eight at a time.

- **Yours** are always listed, first: the tip commit's author or committer email equals the repository's
  `user.email` (any case; none set = nothing is yours). Their row has no mark of its own; the hover on the group's
  row explains the rule.
- **The others** are listed whole while there are at most 50 (`OTHER_REMOTE_LIMIT`). Past that they are **one row**,
  *N other remote branches*, none of them read. Clicking it expands a search box (*Search other remote branches…*;
  Esc clears it) and the 50 most recent branches whose name contains the text (any case); *and N more — search to
  narrow* or *No other remote branch matches “…”* follow. The expansion and its search are kept per repository for
  the session, and the list is read again with them.

### Which branches a remote fetches

The remote Fetch uses (the upstream's, else `origin`, else the only one) fetches what its `remote.<name>.fetch`
refspecs say — git's own setting, so a terminal's `git fetch` follows it too. Pomade reads three modes:
**every branch** (the wildcard `+refs/heads/*:refs/remotes/<name>/*`, what `git clone` sets), **main and yours**
(one refspec per kept branch, no wildcard), and **custom** (anything else — a mapping elsewhere, a negative
refspec, a partial pattern), which Pomade leaves alone: every operation below is blocked for it. Refspecs outside
`refs/heads/` (pull-request refs, tags) count neither way.

Every fetch Pomade runs passes `--prune`: remote-tracking branches of branches deleted on the remote go; a
local branch is never touched. A narrowed remote whose kept branch was deleted on the remote fails git's whole
fetch; Pomade then lists the remote's branches, drops each gone branch's refspec and remote-tracking ref, and
fetches once more.

- **The offer.** A remote fetching every branch with more than 200 remote branches main does not have
  (`NARROW_OFFER_MIN`) shows above the Remote rows *This repository has N remote branches. Fetch only main and
  yours?* with **Fetch only main and yours** and **Keep all**. Keep all is remembered per repository, in the
  workspace's `workspace-ui.json` (`keepAllBranches`); the offer does not return.
- **Fetch only main and yours** (`fetch-main-and-yours`): the preview lists what stays — main (the local main and
  the branch the remote's HEAD names), yours, and every branch a local branch (a worktree's included) follows,
  each with why — and how many go. The run deletes the other remote-tracking refs (one transaction, each at its
  previewed tip), adds the kept refspecs, then removes the wildcard. Local branches, worktrees, upstream settings
  and objects are untouched; with nothing to remove the preview is blocked (*Every remote branch here is main or yours — nothing to remove.*); disk space only the removed branches used is freed by git's own `gc`.
- **While narrowed** the Remote head says *Fetching main and yours* (shown even with no remote rows) with two links:
  **Fetch a branch…** (`fetch-branch`: a name box, a leading `<remote>/` dropped; fetched by name first — a name the
  remote lacks fails *has no branch “…” — nothing was changed* — then its refspec is added, so it stays) and
  **Fetch all branches…** (`fetch-all-branches`: the wildcard back, the one-by-one refspecs removed, a fetch;
  also answers the offer for good).
- **A push covers its branch.** Pushing a branch to a narrowed remote adds the branch's refspec first, so it
  leaves a remote-tracking branch (the upstream `-u` sets) and later fetches follow it.

After each of the three operations In progress is read again. The operations run on the
[rails](./operations-and-safety-rails.md) — preview, token, repository lock — like every other. Contract:
[contracts/git-operations](../../contracts/git-operations.md) "In progress and branches".

## The branch tab

A row opens it (single click: the [preview tab](../tabs/preview-tabs.md), like a commit; right-click ▸ Open in a new tab or Enter: a tab that stays; the same for its commit and file rows; a deleted file's row reads **Open the deletion in a new tab**). A detached worktree has no branch and does not open a tab. The tab reads *Loading branch…*, then shows the kind, the counts against main, the
worktree's folder and uncommitted changes, the live-agent note, then (the tab reads again when an agent starts or ends and after each `pomade-git` run in its repo):

- **Commits main doesn't have** — `main..branch`, newest first (200 at most, then *and N older.*); each opens its
  commit tab. Nothing there: *None — its work is in main.*
- **All its changes** — the total change against where it left main (the merge base); each file opens the
  comparison tab, that point ↔ the branch. Over 2000 files the list is cut (*Only the first 2000 files of N are
  listed.*). A worktree's uncommitted changes are not included, and the tab says so.

And the actions, each opening the operation dialog with its preview:

| Action | Shown for | What it does |
|---|---|---|
| **Merge into main…** | every row but the checkout's own branch; off when main already has all its commits | squash (default) or merge commit — below |
| **Rebase onto main…** | local rows; off when the branch is on top of main already | puts the branch on top of the local main |
| **Check out to a worktree…** | branches and remote rows | a new folder in the project's `.pomade/worktrees` — below |
| **Open folder** · **Open terminal there** | worktrees | the folder in Files when the tab's project tree shows it, else in Finder (a folder in `.pomade/worktrees` is hidden there, so Finder) · a terminal tab in the folder |
| **Open on GitHub / GitLab** | a remote on github.com or a GitLab host | the pull / merge request page in the browser; off (with the reason) until the branch is on that remote |
| **Remove branch and worktree…** (**Remove branch…** without a worktree) | a branch whose work is in main | below |

An operation waits only for the agents in the folder it changes. Rebase and Remove are **off while an agent is
live** in the worktree that holds the branch, and the note says so: *An agent is working here (claude) — Rebase and
Remove wait until it ends.* Merge leaves that worktree as it is and does not wait for it; Merge is **off
while an agent is busy in the repository's own checkout**, where it lands (the note: *An agent is working in this
repository's checkout (claude), where a merge lands — Merge waits until it ends.*). The operations refuse on their
own too.

## Agent live here?

`agents-live.ts` `agentsLiveIn(folder)` — the answer for the Git panel (these blocks; the rows' **agent** pill): agents
at or below the folder. An agent in the project above a worktree is not that worktree's. `pomade-git` asks the Host
API's `agents.liveIn`, which is `agentsReaching(folder)`: the same two sources cut to agents at or below the folder
**or in a folder that holds it** ([`pomade-git`](./pomade-git.md) "Rails"). Two sources, joined:

- agents running in Pomade's terminals whose **folder at launch** is the folder or inside it. An agent counts
  where it started, so the way to work in a worktree is to open a terminal there (**Open terminal there**) and
  start the agent in it;
- with `pomade-agents` installed and answering, its `sessions.liveIn` — agent tabs (also one not prompted yet),
  unattended Runner runs and the sessions apps run themselves, without a terminal (`source: "provider"`), there. It is
  asked afresh for every question, so a session reported as ended holds nothing from then on. An app that is absent, lets a call time out (then it is left alone
  for 10 s) or answers malformed adds nothing: for those 10 s the panel does not see an app's own sessions, at work
  or ended. A session that changes no folder (`cwd: null`) is no live agent here; `pomade-git` alone hears of it, by
  its root processes (`noFolderPids`), so as not to wait for them.

Each entry is `{ agentId, cwd, state?, terminalPids?, pids? }` (`LiveAgent`): `state` is `working`, `needs-you` or
`idle` when known, from the app for its sessions and from the terminal's agent scanner for Pomade's terminals
(`idle` only at the agent's empty prompt; nothing before the first reading); `terminalPids` are the shells of the
Pomade terminals the agent runs in, `pids` the root processes of a session outside them. `joinLiveAgents` (`shared/git-branches.ts`) keeps one entry per agent and folder
with the busiest state (working, not known, needs-you, idle), takes no `idle` from a run, and lets an app tab without
a `state` take the terminal's reading; an app's own session stays an entry of its own. `isBusyAgent` (`shared/git-branches.ts`) is the reading that tells a busy
agent from an idle one: `state` is not `idle` (an absent `state` is busy). Two places count differently:

- **A worktree** — its row's pill, the branch tab and the blocks of Rebase and Remove count **every** entry,
  idle or not. An agent in a branch's own worktree holds it however still it stands.
- **The repository's own checkout** (`agentsWorkingInCheckout(cwd)`, also `InProgress.checkout` and the pill of the
  row whose branch is checked out) counts only **busy** entries, the reading [`pomade-git`](./pomade-git.md) "Rails"
  uses too: an agent idle at its empty prompt does not hold the checkout. Agents inside one of the repository's
  worktrees (e.g. `.claude/worktrees/…`) and inside a repository nested in it (the folder's `rev-parse
  --show-toplevel` is another repository) do not count; an agent whose folder git cannot read does.

While any busy agent is in the checkout, the operations that rewrite its files are **blocked** in their preview:
*An agent is working here (claude in /path) — this waits until it ends, so nothing changes under its feet.* They
are **Merge into main** (it lands in the checkout), **Pull**, **Get their changes, then push**, **Rebase onto main /
onto origin/…** and **Switch branch**. The preview token includes the number of busy agents, so one that starts
between preview and run turns the run down (*The repository changed since the preview*). Commit, push, publish,
fetch, stage, New branch, undo, discard, Check out to a worktree, rebasing a branch in its own (or a temporary)
worktree and the Continue / Abort of a stopped operation do not wait ([operator
layer](./operator-layer.md), [operations and safety rails](./operations-and-safety-rails.md)).

## Check out to a worktree

`git worktree add <folder> <branch>`; a remote-only branch gets a local branch following it (`worktree add --track
-b <name> <folder> <remote>/<name>`). The folder is **`<project>/.pomade/worktrees/<repo>/<branch>`**
(`shared/worktree-folders.ts`; the branch as a folder-safe slug, `-2`, `-3`… when taken):

- `<project>` is the innermost project whose folder holds the repository, else the workspace root (the Workspace
  project).
- `<repo>` is the repository's path inside the project (`Projects/x` holding `libs/core` gives `libs/core`), or the
  repository's folder name when it is the project's folder — two repositories with one folder name never share a
  folder.
- The repository holding the project's folder (the repository itself, or an enclosing one such as the workspace's)
  gets `/<the project's folder relative to it>/.pomade/worktrees/` as one line in its local `info/exclude`, added once before the first
  checkout. Plain `git status` stays clean; nothing committed changes.
- The folder is Pomade's own data (`isWorktreesPath`, part of `isPomadeDataPath` in `shared/skipped-paths.ts`): the
  file tree shows it only with **Show ignored items**, dimmed, and the file watcher and the name index skip it. A
  worktree folder is a dot-folder, so the Git panel does not list it as a repository
  ([git in the tree](./git-in-the-tree.md)). **Open folder** takes it to Finder.

The preview line says so: *…check it out in a new worktree folder, /path — Files shows it only with ignored items,
and git status leaves it out. This checkout stays exactly as it is.* Refused when the branch is checked out already
(it names where) or a local branch of that name exists. Worktrees made elsewhere (an agent's `.claude/worktrees/…`)
are listed in In progress like any other.

## Merge into main

From the repository's own checkout, which must be **on main with nothing uncommitted**. Refused also when the
branch has nothing main lacks, its worktree has uncommitted changes (they would not land), an agent is live there or
busy in the checkout itself, git has no identity, or the landing would overwrite an ignored file. The dialog: **Squash into one commit**
(default) or **Merge commit**, a message box prefilled with the branch name and its commit subjects, and the
preview — *This lands 4 commits from “feature” as 1 commit on main (squash merge). If its changes conflict with
main's, a conflict tab opens…*

The run records the repository's fingerprint, then `git merge --no-ff --no-commit <branch>` — always a real merge
in progress, so a conflict stops it with git's own `merge --abort` behind Abort:

- **No conflict** — finished at once: a squash runs `merge --quit` (the index and files stay as combined) and
  commits them with one parent; a merge commit commits with both. Hooks run. The message is the one typed.
- **A conflict** — the [conflict tab](./conflict-tab.md) opens (main on the left, the branch on the right); the
  repo view's bar reads *A merge stopped on a conflict*. The last file resolved — or **Finish the merge** —
  commits it as above; **Abort, back to before** runs `merge --abort` and checks the fingerprint.
- **Any other failure** — `merge --abort` at once, checked the same way.
- A squash whose commit fails (a hook refusing) leaves the combined changes staged on main and says so: commit
  them, or discard them to go back. Nothing is lost.

The record (mode, message, fingerprint) is kept in memory until the merge ends; a merge stopped before a restart
— or started in a terminal — finishes as git's own merge commit. A squash that lands is written down: branch, the exact tip squashed and the
commit on main, in `pomade-landings.json` in the repository's common git directory (`git-core/landings.ts`), shared by the checkout and every
worktree. The Git panel and `pomade-git` ([pomade-git](./pomade-git.md)) both write it and both read it, so what one squashed the other can remove. A record that
cannot be written changes nothing about the landing; Remove then refuses.

## Landed — remove branch and worktree?

A merge that lands a local branch replaces the dialog with the offer. **Remove** is only possible after a
**verified landing**: the branch tip is reachable from main, or Pomade squash-merged exactly that tip and its
squash commit is still on main (the record `pomade-landings.json`, which outlives a restart; the record is dropped with the branch). Then `git worktree remove <folder>` — never
`--force`, so git also refuses a worktree with changes or untracked files — and the branch ref is deleted at that
exact tip (`update-ref -d refs/heads/<b> <tip>`: a branch that moved since is left alone), with its config
section. A remote branch of the same name stays, and the preview says so. Refused while an agent is live there,
while the worktree has uncommitted changes, is locked, or the repository's checkout is on the branch. **An
unmerged branch is never deleted** (P-032).

## Rebase onto main

A branch that is not the checkout's own: in its worktree, or — checked out nowhere — in a temporary worktree
outside the repository, removed afterwards. Needs nothing uncommitted there. The state before is recorded; a
conflict (or any failure) is aborted at once and checked: *main's changes conflict with “feature”'s in intro.md.
Nothing was changed — “feature” is exactly as before. Merge it into main instead (a merge conflict opens the
conflict tab), or rebase it in a terminal there.* The checkout's own branch uses the operator layer's
[Rebase onto main](./operator-layer.md), conflict tab included.

## Open on GitHub / GitLab

`pullRequestUrl(remoteUrl, branch, main)`: from an ssh (`git@host:owner/repo.git`, `ssh://`) or https remote —
GitHub `https://<host>/<owner>/<repo>/compare/<main>...<branch>?expand=1`, GitLab
`https://<host>/<group/…/project>/-/merge_requests/new?merge_request[source_branch]=…&merge_request[target_branch]=…`
(`<host>` is the remote's own host).
The remote is the branch's upstream's, else `origin`. Hidden for any other host or a local remote. No in-app
review (P-034).

Tickets: E-041, E-043, E-053, T-225, T-252, T-339, T-340, T-362, T-363, T-364, T-386, T-422, T-423.
