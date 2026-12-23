# Pomade

**P**roject **M**anagement + **A**gentic **D**evelopment **E**nvironment — a personal macOS desktop app for running AI agents (Claude Code, Codex, and your specialized instances) across many projects in one workspace.

## Run it

```bash
npm install        # first time (rebuilds node-pty for Electron)
npm run dev        # development with HMR
npm start          # production build + run
npm run dist:mac   # package a .dmg (unsigned, personal use)
```

First launch asks for your workspace folder. It's remembered afterwards.

## Check it

```bash
npm run typecheck
npm run lint:changed      # while you work: only the files whose content changed
npm run lint              # every file, no cache: before a merge or a release
npm run test:unit         # Vitest
npm run e2e               # build + every Playwright spec against the real app, then the times report
npm run e2e:affected      # the specs of the modules you touched
npm run e2e:times         # what each spec took in its last run (--all, --save)
npm run smoke:scale       # a synthetic 30k-folder workspace
```

- **Lint.** `lint:changed` looks at each file's own content: a type changed in one file can break a rule in another that did not change, and it misses that. The full `lint` is the one that counts. A cold run takes about 3.5 GB of memory, so never run two lints at once.
- **Some specs only:** build, then name them: `npx electron-vite build && npx playwright test e2e/git-ops.spec.ts e2e/revive.spec.ts`. Each spec belongs to one Playwright project, and the project knows how many run at once — `light` 4, `heavy` (real shells) 2, `heavy-serial` (terminals coming back after a restart) 1 — so no `--workers` is needed; the flag can only lower it. A new spec that opens a terminal goes into `HEAVY_ZSH_NAMES` in `playwright.config.ts`, which refuses to run without it.
- **A full run in parts:** `npx playwright test --project=light --shard=1/4` … `4/4`, the same for `--project=heavy`, then `--project=heavy-serial` as a pass of its own, then `npm run e2e:times`. `strictmode-caret-swallow` needs its own build, which `npm run e2e` makes.
- **The times report** adds up whatever ran last, so parts need nothing extra; only a run with its own `--reporter` or of part of a file is not counted. It shows the totals against a budget, what grew against `e2e/spec-times.json`, and new tests over 5 s. It never fails a run. After a change that is meant to cost time, `npm run e2e:times -- --save` after a full run on a quiet Mac, and commit the list.
- Tests, and the app they drive, run the developer folder's git directly instead of through Apple's slower launcher, and shells of their own: never your rc files or shell history. No test window shows on the screen.

## What it does

- **Projects & groups** in the Projects panel; the workspace root is always available as the Workspace project. Deleting a project/group only removes Pomade config — files are never touched.
- **Project switching** hides (never closes) the current project's tabs — terminals and agent sessions keep running while invisible. Open tabs are remembered across app restarts; terminals restore as dead panes with Relaunch/Resume.
- **File tree** re-roots to the active project's folder; create files/folders, live refresh.
- **Editor**: raw (CodeMirror) + rendered-editable markdown (Milkdown), CSV table view. A file the rich view can't parse opens raw (frontmatter is preserved verbatim either way).
- **Terminals & agents**: "+" opens a terminal or any agent visible to the project (roster = `claude`, `codex`, plus every folder in `<workspace>/Agents/` with a `CLAUDE.md`; unresolved commands get a mapping dialog). Session history per project with `--resume`.
- **Git**: status letters in the file tree and counts on project rows; a Git panel with every repo's state, uncommitted changes and history; a comparison tab where any change can be taken back; Cmd+Shift+G for a quick diff of the focused doc; Document history (Cmd+Shift+H) lists every version of a doc — unsaved, discarded, uncommitted and committed — to compare and restore. Pomade runs no git on a timer.
- **Disk is truth**: a file changed on disk under unsaved edits is never overwritten silently; unsaved edits survive a crash.
- **Apps**: Pomade is a platform — separately built apps open as tabs, side panels and overlays, may run a background process and ship commands, and talk to Pomade only through the Host API. Install with `bin/pomade apps install <path>`; Pomade works with zero apps installed.

State lives in `<workspace>/.pomade/` (`workspace.json` + `agents.json` are git-synced; `state/` is machine-local and gitignored).

## Docs

- `docs/PLATFORM.md` — platform vs apps, the rules, the registry of shared building blocks
- `docs/HOST-API.md` — the contract apps code against
- `docs/ARCHITECTURE.md` — stack, process model, data model, design tokens
- `docs/CONTRACTS.md` — IPC surface, types, stores, test hooks
- `docs/user-guide/` — how to use Pomade, with shortcuts
- `docs/modules/` — how each feature works
