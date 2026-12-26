---
doc: docs/user-guide/git.md
audience: users
holds: how to work with git in Pomade — marks, the Git panel, commit and push, history, comparison (also of pictures), discarding and getting work back, branches and worktrees, conflicts, the pomade-git command, shortcuts
kind: reference
---

# Git

Pomade shows whether your work is safe, lets you commit and push without a terminal, and keeps every earlier
version of a document within reach. It runs your system `git`, so whatever signs you in at a terminal
(SSH agent, credential helper, `gh auth login`) signs Pomade in; Pomade stores no credentials.

Every action that changes a repository **says what it will do before it runs**. A change is never lost
silently: what you discard is kept 7 days, and Pomade never force-pushes, hard-resets, cleans or stashes.

## What the marks mean

**In the file tree**

| Mark | Meaning |
|---|---|
| `M`, amber name | changed since the last commit |
| `U`, green name | new — in no commit yet |
| `C`, red name | conflict — a merge left both versions in the file |
| `R`, blue name | renamed (shown only when git recorded the rename: `git mv`, or both halves staged) |
| `D`, red struck-through row | deleted — gone from disk, still in the last commit; click it to view or restore |
| amber dot on a folder | something inside changed |
| dimmed row | ignored by git |

Hover any letter for its explanation. A rename made in Pomade's tree or Finder shows as `D` at the old name and `U`
at the new one until both are staged. To turn the marks off or on, open the tree's `⋯` menu and choose **Hide git
status** / **Show git status**.

To bring back a deleted file: click its `D` row (*&lt;name&gt; · deleted* opens its last committed version), then
**Restore file**. Esc or **×** closes the view. Restore refuses when something already exists at that path. A deleted
picture shows as the picture, with its size and a zoom button (**Fit** or a percentage); an SVG also has a **Rendered** /
**Raw** button.

**In the Projects panel.** A project row shows `● 5 ↑2` — 5 uncommitted files, 2 commits not yet pushed. Nothing is shown
when everything is committed and pushed. The Workspace row sums every repo; hover for the per-repo numbers. On the
collapsed rail a project gets a corner dot: amber when anything is uncommitted, blue when only unpushed.

**In the Git panel.** A repo row shows `● n` uncommitted files, `↑n` commits not pushed, `↓n` commits on the remote
you do not have — *as of the last fetch*. A red dot on a repo row
means the last git operation or a `pomade-git` run failed. The Git icon in the side strip shows a red number only in
a project that holds that repo (one whose Git panel lists it; the Workspace project holds every repo), and so does
that project's row in the Projects panel, added to its other counts (unread terminal tabs, app marks). Opening the
repo clears all of it, in every project.

## The Git panel

Click the **Git** icon in the icon strip (under Files).

| You select | The panel shows |
|---|---|
| The Workspace row | **All repositories** — every repo found in the workspace |
| A project that is one repo, or inside one | that repo directly |
| A project holding 2 or more repos | **Repositories in &lt;project&gt;** — click a row to open one; the back arrow returns |

An app can take you to a repo (for example from a failed job): Pomade switches to the project, opens the Git panel and
shows that repo's own view, also in a project with several repos.

A row shows the repo name, branch, the marks above, and the remote on the second line as `github.com/owner/name`.
**Local only — commits exist only on this Mac** means no remote: losing the disk loses the history (see
[Connect a remote](#connect-a-remote)). **· branch not pushed** means the branch is not on the remote yet.

The repo view stacks: the head (name, branch, marks, remote line with **Fetch**, and **`⋯`**), **Changes**,
**Not pushed**, **Discarded**, **In progress** and **History**. Each section folds. The panel updates by itself when
files, commits or the remote change — there is nothing to refresh.

## Commit and push

**To commit and push everything:** open the repo, click **Commit & push…** in the Changes head, type what changed
(e.g. *Fix the typo in the login page*), read the preview line (*This will commit 5 files and push 1 commit to
GitHub (origin/main).*), click **Commit & push**. The buttons stay disabled while the message is empty. Cmd+Enter in the
message box commits; Esc closes the box.

**To commit without pushing:** uncheck **Push after committing** (shown when the repo has a remote) — the button
becomes **Commit**. The commit appears under **Not pushed** and the head shows `↑1`.

**To push commits you already made:** click **Push…** in the Changes head, then **Push**. With nothing left to
commit there is no message box.

**To commit only some files:** hover a row in Changes and click **+** (*Stage*). Changes then splits into **Staged**
and **Unstaged**; **−** (*Unstage*) takes a file back out. In the commit box click **Commit staged** (or **Commit
staged & push**). Files are staged whole, never in parts. Unstaged changes stay uncommitted.

**If the push is rejected** (someone pushed first), the box says so and offers **Get their changes, then push…**:
Pomade fetches, puts your commits on top of theirs, and pushes. If their changes conflict with yours, the conflict
tab opens: combine them there and Pomade pushes once the rebase finishes — or **Abort, back to before** (see
[Conflicts](#conflicts)). It needs nothing uncommitted. The same action is in `⋯` while you have commits to push.

Pomade often knows before you push: when the remote has commits you don't have (↓ in the repo head), the Push box
says the push would be turned down and offers **Get their changes, then push…**, and when your branch has commits of
its own too, a bar under the repo head says *Your branch and origin/main went different ways — 3 commits yours, 1
theirs.* with the same button.

**If git does not know who you are,** Pomade says so and shows the two `git config --global` lines to run; **Copy**
copies them.

**To undo the last commit:** `⋯` ▸ **Undo last commit…**. Not pushed yet: the commit goes away and its changes come
back as uncommitted. Already pushed: Pomade adds a commit that cancels it and pushes that (**Add cancelling commit
& push**) — nothing is rewritten. The very first commit of a repo cannot be undone.

**To throw changes away:** hover a row and click the arrow (*Discard changes…*) for one file, or `⋯` ▸
**Discard all changes…**. The dialog lists each file and what happens to it; **Discard N files** runs it. What the
files held is kept 7 days: see [Get back discarded work](#get-back-discarded-work). Pictures, other binary files,
large files and text that is not UTF-8 are discarded too, and come back byte for byte. A few files stay as they are, and
the dialog says why for each: more than 100 MB, a symbolic link, a submodule or another repository, a file Pomade may not
read, a staged version that is only a Git LFS pointer, and files that would not fit the room for copies. More than 500 files
at once are not discarded.

### Connect a remote

For a repo showing **Local only**: `⋯` ▸ **Connect remote…**, paste the address of a repository you created on
GitHub or GitLab (`git@github.com:you/repo.git` or `https://…`), **Check** — Pomade asks the remote before adding
it — then **Connect**. The next **Commit & push…** publishes the branch there.

### Start a repo for a new project

In **New project** (the project dialog), a project from **New from template**, or from a folder that does not exist
yet, has **Track with git** checked: **Create project** runs `git init` and a first commit named *Start &lt;name&gt;*.
An existing folder without git has the box unchecked. A folder that is already a repo shows its remote; a folder
inside another repo says *Tracked by the &lt;name&gt; repository*.

## Fetch, pull, publish, switch

All from the repo view; each opens a dialog with its preview and a confirm button.

- **Fetch** (the button after the remote line) looks at the remote and updates `↓n`. It changes none of your files.
  Opening a repo also fetches quietly at most every 5 minutes. A branch deleted on the remote disappears from the
  Remote list on the next fetch; your own local branch of that name stays.
- **Pull…** (`⋯`, a branch with a remote branch) gets their commits and puts yours on top. It needs nothing
  uncommitted.
- **Publish branch…** (`⋯`, a branch not on the remote yet) pushes it for the first time and makes it follow the
  remote branch.
- **New branch…** (`⋯`) asks a name, creates the branch from where you are and switches to it; your uncommitted
  changes come along.
- **Switch branch…** (`⋯`) lists local branches, then those only on the remote. If an uncommitted file would be
  replaced, the switch is blocked and the dialog offers **Commit first…** or **Discard it first…** — Pomade never
  hides changes away.
- **Rebase onto main…** / **Rebase onto origin/…** (`⋯`) puts your commits on top of main's (or the remote
  branch's) newer ones.

Only one operation runs in a repo at a time; a second is refused, not queued.

**While an agent is working in the repo's own folder** — one that is busy, not one idle at its prompt — **Pull…**,
**Get their changes, then push…**, **Rebase…**, **Switch branch…** and **Merge into main…** wait: their dialog says *An
agent is working here (claude in …) — this waits until it ends, so nothing changes under its feet.* Commit, push,
fetch, publish and new branch are not held.

## Look at what happened

**History** lists the branch's landed work, one row per piece: subject, how long ago, author. A merge row has a
chevron (or press Right) that shows the commits it brought in. Tick **Every commit** (the small checkbox in the History heading) to see every commit.

Rows also name branches and tags:

- **Chips** at the end of the subject — other branches at that commit (outlined), remote branches such as `origin/feat`
  (dashed) and tags (grey). The branch you are on has none: the repo head names it. Hover a chip for what it is.
- A **Merge** tag before the subject of a merge.
- **`feat → main`** at the start of a merge's second line: the branch it brought in and where it went.
- **`on feat`** at the start of the second line of a commit that a merge brought in (in **Every commit** and in a
  merge's expanded commits).

Not pushed and **Document history** show the same chips. A branch or tag you make in a terminal appears at once. Commits made
by a scheduled job read *Committed automatically · job "&lt;name&gt;" · 13:00*.

**Not pushed** lists the commits the remote lacks, newest first; it appears only while there are any.

**To open a commit:** click a row in History or Not pushed. The tab shows the subject, author, date, the branch it is
on (`main`, or `main · via feat` when a merge of `feat` brought it in), a short hash
(click it to copy the full hash), the message rendered as markdown, and **Files changed** with `A` `M` `D` `R` and
`+added −removed`. Click a file to compare its version before and after.

**Single click opens a preview tab** (its title in italics) that the next click replaces, so skimming leaves one tab.
Using the tab keeps it. To keep one at once, right-click the row ▸ **Open in a new tab**, or press Enter on it.
The setting is **Settings ▸ General ▸ Moving around ▸ Single click opens a preview tab**.

**To compare a changed file with its last commit:** click its row in **Changes**. The comparison tab shows the last
commit on the left, your document on the right.

## Document history

Every version of one document, with or without git.

**To open it:** click **History** in the editor header, right-click a file in the tree ▸ **Show history**, or press
Cmd+Shift+H (Ctrl+Shift+H elsewhere; pressed again it closes). The panel opens at the right of the document.

Rows come in foldable groups:

| Group | Rows |
|---|---|
| **Current** | **Unsaved edits** (while the document has unsaved changes); **Saved · Nov 11 11:42** — the file as it is on disk. A small `current` mark shows which of the two is what the editor holds. |
| **Discarded** | **Discarded draft** (text you closed or replaced without saving); **Discarded change** (discarded in the Git panel) — both kept 7 days. A picture has only discarded changes. |
| **Local versions** | every version Pomade saw on disk in the last 7 days, e.g. *Nov 11 11:00 · changed on disk* (another program wrote it) or *· saved in Pomade*; the newest one is shown as the **Saved** row when it matches the file on disk |
| **Commits** | the commits that touched the file, following it across renames; **Show all commits** lists every one, **Show older** pages |

The **Saved** row's second line says where git stands: `not committed` (the file differs from the last commit),
`new file · not committed`, `renamed from old.md · not committed`, `same as 0b8e744` (it equals the last commit
that touched it) or, outside a repository, `local version · 1.2 KB`.

**To bring yesterday's version back:** click its **Restore**. The whole version goes into the editor as **one
unsaved edit**: Cmd+Z undoes it, and nothing is final until you save. A version kept under an earlier file name asks
*Restore … under its earlier name …?* and renames the file back first (**Rename back and restore**).

**To see what changed:** click a row — a comparison tab opens with that version on the left and your document on the
right. To compare two versions, tick two rows (the box shows on hover; Cmd+click, or Space on a focused row), then
click **Compare** in the bar. **Clear** drops the ticks.

**To edit an old version or make it the document:** right-click the row ▸ **Open this version in a tab**. The tab is
titled like `notes.md @ 0b8e744` and carries a **Version 0b8e744** chip. **Save** asks *Replace notes.md with this
version? The current text stays in History.* — **Replace** keeps what the file holds now as a local version first.
Other tabs of the file take the new text.

The right-click menu also has **Compare with your document**, **Restore** and, on a commit, **Copy hash**.

**To compare two files:** select both in the tree, right-click ▸ **Compare**. The first is the left side as on
disk; the second is the right side, editable.

**A picture's History** has the same groups, with no *Unsaved edits*. A click opens the two versions [as
pictures](#compare-and-quick-peek). **Restore** is different, because a picture has no editor: it puts that version on
disk **at once**, with no question and no undo, and the picture it replaces is first kept as a **Local version** — the toast says
so (*Restored “Nov 11 11:00”. The picture it replaced is in Local versions.*) — so Restore on that row brings it back.
Restore refuses, and changes nothing, when it cannot keep the picture that is there (over 32 MB, or no room in the pictures'
space), when a version is no longer kept, or when another program keeps writing the file. A version kept under the picture's earlier name asks
before going back under that name. Clicking a **Saved** row that is the committed picture says *This is the picture
as it is now.* An SVG is text, so its History works as a document's.

A document outside any repo shows only its unsaved, discarded and local versions, and *Git history appears when this
file is in a repository.*

### Local versions

Pomade keeps a copy of a text file or picture in the workspace each time its content changes — written by an agent, git,
an app or Pomade itself — for 7 days. It sees changes only while Pomade is open. Texts over 2 MB, pictures over 32 MB,
other binary files, empty files and files git ignores are not kept. A rename or move in Pomade carries the history along.
A picture you open in Pomade is kept as it is (unless git has it as it is, or git ignores it), because a picture another
program overwrites has no other copy; a picture that was never committed and never open in Pomade loses its first
version to an overwrite, as a text does.

Every change is kept for a document open in Pomade, for your saves, and for files ending in `.md` or `.txt`. Any
other text file keeps getting versions unless its content changes constantly — more than 12 times within an
hour, like a build output or a script's scratch file. Saving the same text again does not count. It then gets no
new versions until it has been quiet for an hour; the versions it already has stay. Files ending in `.log`, `.jsonl` or `.ndjson` get no versions at all. Both lists of
extensions are in **Settings ▸ Local history** ([settings.md](./settings.md#local-history)).

Versions are stored in the workspace, in `Apps/Pomade/local-history/` (git ignores it), so they travel with the
workspace folder to another Mac. Texts take up to 256 MB per workspace and pictures another 256 MB; the oldest of that kind
go first beyond that. **Settings ▸
Local history** has **Space for local versions** and **Space for local versions of pictures** (64 MB to 2 GB each) and **Delete versions now** — pick a group
(**Local versions** or **Discarded**) and an age (**Any age**, or older than 1–6 days); Pomade shows how many versions
and how much space go before **Delete…** asks you to confirm. It cannot be undone. On another Mac that
shares the workspace folder, the space is freed when Pomade next runs there.

### Get back discarded work

Open the repo in the Git panel; **Discarded** lists the files discarded in the last 7 days that are not back, newest
first. Every discarded file is kept 7 days: a text as a discarded change in Document history, anything else — pictures,
other binary files, files over 2 MB — as an exact copy of its bytes, in this Mac's user data beside the discarded drafts (not in
the workspace). Pomade keeps up to 100 MB a file, 500 MB a discard and 1 GB of copies in all; when the 1 GB is full, files
stay until copies are 7 days old or you delete some under **Settings ▸ Local history ▸ Delete versions now ▸
Discarded**.

- **A text, or a picture up to 32 MB:** click the row. The document opens (even if its file is gone) with its Document
  history showing the *Discarded change* row — compare it or **Restore** it (a text goes into the editor as an unsaved edit: save it; a picture goes on disk at once).
- **Any other file:** the row opens nothing. Point at it: **Restore file** and **Forget** take the place of the time.
  **Restore file** writes the exact bytes back where the file was and never over a file. When a file is there now it asks:
  *photo.png is there now and stays as it is. Restore the discarded one beside it, as photo (discarded).png?* —
  **Restore** writes that name, **Cancel** changes nothing. With several kept copies it opens a menu of them, by time and size.
  A picture has **Restore file** too.

Once the file holds the discarded content again, or you restored a version from Document history and saved, the row
hides; if the file is deleted later, it shows again. **Forget** (the icon after **Restore file**) asks once, in the row, then
deletes the kept copies for good.

## Compare and quick peek

**The comparison tab** shows two versions side by side: old lines red, new lines green. Labels over each side name the
version (`HEAD · c60bfe4 · Oct 17`, *Now*, *On disk now*). When the right side is your document it is editable, in
sync with the document's own tab; Cmd+S or **Save** saves it, **Open in editor** goes to the document's tab. The
arrow between the sides (**Take old**) copies that one change's old text into your document as an unsaved edit; Cmd+Z
undoes it. A side that is a fixed version has **Open in tab** to edit it separately. Text files over 2 MB and other
binary files are not compared.

**Pictures** compare as pictures: the old version on the left, the new on the right, each with its size in its label,
on the picture checkerboard. They have **one zoom** and scroll together: **Fit** draws both at the same scale, so a picture that
doubled in size looks twice as large; the zoom button, a double click, a pinch and **Cmd+Plus**, **Cmd+Minus** and **Cmd+0**
zoom both, and scrolling one scrolls the other by the same part of its way. **Cmd+C** or right-click ▸ **Copy image** copies
the picture you point at. A side with no picture keeps its half and says why — *No picture on this side* for a picture that was added or
deleted, *This version is no longer kept.*, or *<name> is larger than 32 MB.* (a version over 32 MB is not drawn). When the picture on disk changes
under the open comparison, the note *This file changed on disk outside Pomade.* waits for **Reload**. **Open in tab** over a version opens
it as a picture in its own tab; in the header it opens the picture itself. An SVG has the button **Rendered** (the pictures) / **Raw**
(the two texts, with **Take old**); a comparison of the file on disk with your unsaved edits opens as text. The same two
pictures appear for a picture in the Git panel's Changes, in a commit or branch tab, and for a version from History.

**Changes only** (checkbox in the tab's header, left of **Open in editor**) hides the unchanged lines and keeps 3
lines around each change. Each hidden stretch shows as one band across both sides, `⦚ 12 unchanged lines ⦚`;
click it to show those lines. The choice is one for all comparison tabs, open and future, and stays after a restart.

**When the file changed on disk under your unsaved edits,** the editor shows *File changed since your edits.* Click
**Compare**: the tab opens disk ↔ your edits with **Keep mine** (the next save writes your edits) and **Use disk
version** (your edits are kept as a discarded draft).

**Quick peek:** Cmd+Shift+G on a document opens a read-only overlay with three comparisons — **Saved ↔ Unsaved**,
**Working vs HEAD** and **HEAD vs Previous** (the last two when the file is in a repo). Esc, **×** or a click outside
closes it. The *Recovered unsaved edits* banner's **Compare** opens it too.

## In progress: branches and worktrees

**In progress** lists work that has not landed on main: a row per **worktree** (a second folder an agent works in),
per local branch main lacks, and under **Remote** per branch only on the remote (see
[Many remote branches](#many-remote-branches)). The count next to **In progress** includes every remote branch, listed or not. A row shows the name, an **agent**
tag while an agent works there, and `2 ahead · 1 behind · 4 uncommitted · 5 min ago`. On the row of the branch your own folder is on, the tag shows only
while the agent is busy. With the agents app installed,
a row also names the agent session behind it; click it to go to that session or resume it. A session that an app runs itself
opens on that app's page and is never resumed; point at it to see what a click does.

**To inspect a branch:** click its row. The branch tab lists **Commits main doesn't have** and **All its changes**
(click a file to compare the version where the branch left main with the branch).

The actions in the branch tab, each with a preview:

- **To land a branch on main:** from the repo's own checkout, on main with nothing uncommitted, click **Merge into
  main…**, choose **Squash into one commit** (the usual choice) or **Merge commit**, edit the message, click **Squash
  & merge** (or **Merge**). If the changes conflict, a [conflict tab](#conflicts) opens.
- **To clean up after landing:** the dialog then offers **Landed — remove branch and worktree?** → **Remove**. Only a
  branch whose work is in main can be removed, never one with uncommitted changes in its worktree; a branch of the
  same name on the remote stays. Later: **Remove branch and worktree…** in the branch tab.
- **To put a branch on top of main:** **Rebase onto main…** (off when it already is).
- **To work on a branch without touching your checkout:** **Check out to a worktree…** — a new folder in the project,
  `<project>/.pomade/worktrees/<repo>/<branch>` (a repo outside every project: the Workspace's `.pomade/worktrees`).
  git status leaves it out, and Files hides it (it shows, dimmed, under **Show ignored items**). **Open folder**
  shows it in Finder; **Open terminal there** opens a terminal in it. Start an agent in that terminal.
- **To open a pull request:** **Open on GitHub** / **Open on GitLab** opens the page in your browser (off until the
  branch is on the remote).

While an agent is working in a branch's worktree, **Rebase** and **Remove** wait: the note says
*An agent is working here (claude) — Rebase and Remove wait until it ends.* **Merge into main…** waits
while an agent is busy in your repo's own folder, where it lands: *An agent is working in this repository's checkout
(claude), where a merge lands — Merge waits until it ends.*

### Many remote branches

Under **Remote**, **your** branches come first — those whose newest commit is by your git email (`user.email`) —
then everyone else's. Up to 50 of the others are listed; more than that and they fold into one row, *N other
remote branches*. Click it to search them by part of a name (Esc clears the search) and list the 50 most recent
matches. It stays open for the session.

**To fetch less:** a repository that fetches every branch and has more than 200 remote branches shows, above the
Remote rows, *This repository has N remote branches. Fetch only main and yours?*

- **Fetch only main and yours** opens a preview listing the branches that stay — main, yours, and any branch one of
  your local branches follows — and how many go. Your local branches, worktrees and commits are not touched. Confirm
  to remove the other remote branches from this Mac; the disk space only they used is freed when git next cleans up
  (`git gc`).
- **Keep all** keeps fetching every branch and does not ask again for this repository.

While a repository fetches only main and yours, the Remote head reads **Fetching main and yours**, with:

- **Fetch a branch…** — type a branch name on the remote (for example `fix/login-typo`); it is fetched now and with
  main and yours from then on. A name the remote does not have changes nothing.
- **Fetch all branches…** — every branch comes back, and the question does not return.

Publishing a branch from Pomade keeps it fetched. If a branch you kept is deleted on the remote, the next Fetch drops
it quietly.

## Conflicts

When **Pull**, **Rebase** or **Merge into main** meets changes it cannot combine, a **Conflict · &lt;repo&gt;** tab
opens (also from **Resolve conflicts…** in the repo head's bar or `⋯`). In a rebase the left column is **Theirs**
(main, origin/main), the right **Yours** (your commit being replayed); in a merge they are **Main** and **Landing**.

1. Pick a file chip, if there are several.
2. For each conflict, click **→** to take the left version into the result, **←** to take the right one; click both to
   keep both, or type the result yourself. **Start over** empties it. A file that cannot be combined line by line
   (deleted, binary or over 2 MB) shows two cards: **Take theirs** / **Take yours**. For a picture each card shows its
   picture, and the two zoom and scroll together.
3. When every conflict is decided, click **Mark resolved & continue**. The last file continues the rebase
   (**Continue the rebase**) or finishes the merge (**Finish the merge**).

**To give up:** **Abort, back to before** puts everything back exactly as before and checks it. Edits made during
the stop go with it.

## The `pomade-git` command

Git operations without opening the Git panel, with Pomade open or closed — for scheduled jobs (Runner) and agents.
Pomade's own terminals have it on PATH; for other terminals press **Add line** under **Settings ▸ Terminal ▸ Commands in other terminals**.

```
pomade-git <commit-push | pull | push | fetch | list> <repo…> [--json] [--job <name>] [--message <text>] [--wait <seconds>]
pomade-git <worktree | rebase | merge | remove> <repo> <branch> [--new] [--merge-commit] [--message <text>] [--json] [--wait <seconds>]
```

A repo is its name in the Git panel (`Knowledge`, `Pomade`) or a path. `pomade-git --help` prints the usage.

- **commit-push** commits every change (*Committed automatically · &lt;date time&gt;*), gets their changes, pushes.
- **pull**, **push**, **fetch** do what they say. pull only on a repo with nothing uncommitted.
- **list** shows the repo's branches and worktrees: commits ahead of and behind main, uncommitted changes, whether each has landed, which agents work there. It changes nothing.
- **worktree** checks a branch out in a new folder, as **Check out to a worktree…** does, and prints the folder; `--new` makes the branch from main. **rebase** puts the branch on top of main. **merge** lands the
  branch on main as one commit (`--merge-commit` keeps its commits under a merge commit; `--message` sets the message) and needs the repo's checkout on main with nothing uncommitted. **remove** deletes a branch that has
  landed and its worktree. These are the Git panel's own operations with its own rules, and nothing forces them: **remove** refuses a branch that has not landed, so run it right after **merge**; it refuses the worktree you work in.
- A **conflict** in rebase or merge puts everything back and fails, naming the files.
- It **skips** a repo where an agent is working or waiting for you (`agent working`) — in the repo's folder, below
  it, or in a folder that holds it, such as the project's — or another operation holds it
  for longer than `--wait` (default 30 s). An agent that Pomade sees idle at its prompt, and the process in its
  terminal, do not hold the repo. Nor does an agent at work in one of the repo's worktrees. With Pomade closed, any `claude` or `codex` running in the repo's folder or one that holds it holds the repo. The agent that runs the command never holds the repo against itself.
- It **fails** without changing anything if their changes conflict — the repo ends exactly as before. A push that
  fails keeps the commit; the next run pushes it.
- Exit code: 0 done or skipped, 1 a repo failed, 2 bad command line. `--json` prints the structured result.

The Git panel shows each repo's last run under its remote line (*Commit & push done 13:00 · committed a1b2c3d*), marks
a failed run until you open the repo, and — when Runner is installed — lists the jobs that target it (*Scheduled:
Commit & push · 13:00, 20:00 — edit in Runner*; a job Runner plans no run for, such as a manual one, reads *Job: Pull ·
manual — edit in Runner*). Hover a job line to see its next and last run (*No run planned* · *Not run yet*), and a run
line to see each step.

## Explanations in the interface

Every git term explains itself on hover: a one-line definition and an example. Terms inside sentences (commit, push,
rebase, conflict, upstream, worktree…) are underlined with dots; the controls — `●`/`↑`/`↓` counts, the branch, the
remote line, **Fetch**, **+**, the discard arrow, `⋯` items, **Track with git**, **In progress** — carry the same
hover. Every operation's preview line is the sentence of what is about to happen.

| Term | In short |
|---|---|
| repository | a folder whose every saved version git keeps |
| commit | a saved snapshot of the files, with a message |
| uncommitted | changes on disk no commit holds yet |
| push / pull / fetch | send your commits · bring theirs in · look at the remote without changing files |
| remote / upstream | the server copy (e.g. GitHub) · the remote branch yours sends to |
| branch | a named line of commits |
| merge / squash | join a branch into this one · land it as one commit |
| rebase | replay your commits on top of newer ones |
| revert | a new commit that cancels an earlier one |
| stage | pick what goes into the next commit |
| worktree | a second folder checked out from the same repo |
| conflict | two changes to the same lines git cannot combine |
| publish | the first push of a branch |
| abort | stop a half-done operation and put everything back |
| in progress | work not on main yet |

When something fails, the message says it in plain words (*GitHub refused the push — not signed in. Run `gh auth
login` in a terminal.*) with git's own last line under it and a **Copy** button for the command to run.

## Shortcuts

| Keys | Does |
|---|---|
| Cmd+Shift+H (Ctrl+Shift+H) | open or close Document history; on a comparison or version tab, open its document's Document history |
| Cmd+Shift+G (Ctrl+Shift+G) | quick peek of the active document |
| Cmd+Enter (Ctrl+Enter) in the commit box | commit (staged files when any are staged) |
| Esc | close the commit box (while typing in it) · the quick peek · the deleted-file view · the Document history panel (inside it) |
| Cmd+S in a comparison tab | save the document |
| Cmd+Z | undo a Restore or a Take old (a picture's Restore is not undone: the picture it replaced is in Local versions) |
| Cmd+Plus, Cmd+Minus, Cmd+0 | zoom both pictures of a picture comparison |
| Enter on a row | open it in a tab that stays (change, commit, branch, branch file, Document history version); on a Discarded row, open its Document history |
| Right / Left on a merge row | show / hide the commits it brought in |
| Cmd+click (Ctrl+click), Space on a Document history row | tick it for comparing |
| Cmd+Shift+B | collapse or expand the side panel |
