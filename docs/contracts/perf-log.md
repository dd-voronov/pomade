---
doc: docs/contracts/perf-log.md
audience: engineers; whoever reads a performance log
holds: the performance log — where it lives, its line format, runs, bounds, the profile capture, the `perf` IPC namespace, and how to read the logs with scripts/perf-report.mjs
kind: reference
---

# Performance log and profile capture

Pomade keeps a running log of its own typing delay, CPU and memory, one line a minute, so a slowdown
that builds up over days can be traced after the fact. It only measures: nothing in Pomade changes
because of it. Code: `src/main/perf-log.ts` (sampler, writes, capture), `src/main/perf-log-core.ts`
(the line, pure), `src/renderer/modules/perf/` (the window's half), `src/shared/perf-log.ts` (types
and pure decisions).

## Where the logs live

| Build | Folder |
|---|---|
| the installed (packaged) Pomade | `<workspace>/Apps/Pomade/perf/` |
| a dev build (`npm run dev`) | `<workspace>/Apps/Pomade/dev/perf/` |

`perfLogDir(flavor)`, flavor from `buildFlavor` (`POMADE_TEST_BUILD_FLAVOR` under test), so a dev run
never mixes into the stable log. The folder follows the active workspace; with no workspace open
nothing is written. It holds:

- `YYYY-MM-DD.jsonl` — one file per local day, append-only, one JSON object per line;
- `profile-YYYY-MM-DD-HHMMSS.json` — captured profiles (Chromium trace format);
- `.gitignore` (`*`) — nothing here is ever committed.

Both flavors' folders are skipped by path like the local-history stores
(`shared/skipped-paths.ts#isPomadeDataPath`): no watcher event, no index entry, no local-history
snapshot, and the tree shows them only with the ignored items.

**Bounds.** Logs and profiles older than 30 days (`PERF_KEEP_DAYS`, by the day in the file name) are
deleted at start and on the first write of each new day (`expiredPerfFiles`); nothing else in the
folder is touched. A day file stops growing at 32 MB (`PERF_DAY_FILE_MAX_BYTES`, a runaway guard; a
normal day is about 1.5 MB). A profile is tens of MB.

**Failure.** Every step is caught; a failure is logged once per kind on stderr and the next minute
tries again. A removed folder is recreated.

## The lines

Every line has `ev`, `run`, `t` (ISO time it was written), `v` (Pomade's version) and `up` (seconds
since Pomade started).

**`start`** — the first line of a run (one launch), written at launch (or at the first write into a
workspace opened later): `{ ev: 'start', run, t, v, up, pid, prevClean }`. `prevClean` is whether
the previous run in this folder ended with a `quit` line (`true` / `false`), `null` when there was
none. A run id is the launch time and pid, base 36 (`newRunId`).

**`minute`** — every minute (`PerfLogLine`):

| Field | Holds |
|---|---|
| `procs[]` | every Pomade process: `type` (`Browser` = main, `Tab` = the window, `GPU`, `Utility`), `name`, `cpu` (% averaged over the minute, `app.getAppMetrics`), `memMB` (working set) |
| `cpu`, `memMB` | sums over `procs` |
| `ptys` | `live` terminals in main, `ringKB` output their ring buffers hold |
| `macPtys` | the Mac's PTYs, every app's: `used` (the `/dev/ttys<N>` nodes) of `pool` (`kern.tty.ptmx_max`); `null` when `/dev` could not be read — below |
| `r` | the window's minute, below; `null` when it did not answer in time (or there is no window) |
| `costMs` | what writing the line cost main |

`r` (`PerfRendererLine`):

| Field | Holds |
|---|---|
| `keys` | `{ n, slow, p50, p95, max }` — key presses this minute; delay from key press to the next paint in ms. Event Timing reports only presses of ≥ 16 ms, so a faster one counts as 0: `p50: 0` means most presses painted within 16 ms. `n` is Chromium's own count (`performance.eventCounts`) |
| `slowKeys[]` | the slow presses by the tab active when they were reported: `tab` (a context, below; `null` when unknown), `n`, `max`, `meanMs` |
| `longTasks` | `{ n, ms, max }` — stretches of ≥ 50 ms the window's main thread was busy |
| `heap` | `{ usedMB, totalMB }` — the JS heap; `null` when Chromium does not report it |
| `domNodes` | elements in the document |
| `tabs`, `tabsTotal` | open tabs by kind over every loaded project, and their sum |
| `docs` | `{ open, bytes, largestBytes }` — distinct open documents and their sizes on disk |
| `terminals` | `{ views, lines }` — terminal views alive and the buffer lines they hold |
| `active` | the active tab's context, `null` when none |
| `costMs` | `{ observers, collect }` — what the window's half cost this minute |

A tab context is `{ kind, view?, ext?, bytes? }`: the tab kind; for a document its view (`raw`,
`live`, `rendered`), file extension and size on disk. **No path, file name or content is ever
written.**

**`quit`** — `{ ev: 'quit', run, t, v, up }`, on a clean quit: before the window closes
(`before-quit`, after the quit is confirmed) the minute in progress is written, then this line;
bounded to 2 s. A run without a `quit` line crashed, was killed or lost power.

## Sampler

Main ticks every minute (`POMADE_TEST_PERF_INTERVAL_MS` tunes it) and sends `perf:collect` with a
sequence number; the window answers `perf.report(seq, report)`. An answer later than a quarter of the
interval (at most 5 s) is dropped and the line is written with `r: null`. The window's half runs two
`PerformanceObserver`s for its life — `event` (`durationThreshold` 16, `keydown` only) and `longtask`
— and does no work per key press beyond their callbacks; once a minute it reads the stores and the
live terminal views. Main sizes the documents with one `stat` each. All writes go through one queue,
so lines land in order.

Measured cost (60 docs, one of them a 1 MB CSV, 6 terminals, ~860k DOM nodes): main ~1.3 ms a minute;
the window's observers ~0.1 ms and its collection ~0.2 ms a minute, up to ~20 ms in a minute whose DOM
changed (counting the elements walks the DOM once). Each line carries its own cost, and the script
prints it.

## The Mac's PTYs

macOS has one fixed pool of pseudo-terminals (PTYs) for the whole Mac; every terminal tab, agent
session and keeper job holds one, and when the pool runs out no app can open a terminal. Each minute
(`src/main/pty-pressure.ts`, pure parts in `pty-pressure-core.ts`) counts the `/dev/ttys<N>` nodes —
one per allocated PTY, one `readdir('/dev')` — against the pool size, read once per run from
`sysctl -n kern.tty.ptmx_max` (511 when that fails, `PTY_POOL_DEFAULT`). The sample goes into the
line as `macPtys` and is judged:

- More than `PTY_WARN_ABOVE` (350) in use posts one notice, source `pomade`, to the Workspace project
  ([events-and-notices](./events-and-notices.md) "The closed-Pomade queue"): "The Mac is running low on
  terminals", with the count, the pool, and the two processes holding the most PTY masters — from
  `lsof -n -w -F pcf /dev/ptmx` (one descriptor per master), left out when it fails or takes over 3 s.
- The warning then re-arms only once fewer than `PTY_REARM_BELOW` (300) are in use, so a count
  hovering around 350 warns once. A crossing with no window open is not spent: the next minute tries
  again.
- The sample runs with the line, so only while a workspace is open. Two Pomades (the installed and a
  dev build) each warn. Every step is caught like the rest of the log.

Under test `__pomadeMacPtySample` fakes the sample ([test-hooks](./test-hooks.md)).

## Profile capture

View ▸ **Capture Performance Profile** (`menu-capture-profile`) records 10 s
(`POMADE_TEST_PERF_PROFILE_MS` tunes it) of a Chromium trace of every Pomade process with the
DevTools timeline and the V8 sampling profiler (`contentTracing`), and saves
`profile-<local time of the start>.json` in the perf folder. The trace opens in Chrome DevTools ▸
Performance (Load profile…) or `chrome://tracing`, with JS call stacks. A capture while one runs is
refused.

## IPC

| Channel | Direction | Payload |
|---|---|---|
| `perf:collect` | main → window | `seq: number` — main wants the minute |
| `perf.report(seq, report)` | window → main (invoke) | `PerfRendererReport` (`shared/perf-log.ts`); doc paths travel here so main can size them, and are never written |
| `perf:profile` | main → window | `PerfProfileStatus`: `recording { seconds }` · `saved { file, path }` · `busy` · `failed { message }`; the window toasts each, `saved` with **Show in Finder** |

Preload: `window.pomade.perf.{ report, onCollect, onProfile }`.

## Reading the logs

```
node scripts/perf-report.mjs <perf-folder> [--days N] [--top N]
```

e.g. `node scripts/perf-report.mjs /Users/me/Workspace/Apps/Pomade/perf --days 7`. It prints:

- **Runs** — each launch from its `start` to its `quit` (or "no clean quit"), and for runs of 2 h or
  more the typing in the first hour against the last, and the rank correlation of each minute's p95
  with uptime inside the run.
- **1. Typing delay** — key presses and the share ≥ 16 ms; whether each minute's p95 grows with
  uptime, open tabs, terminal lines, terminal output in main, open docs' size, the active doc's size,
  the JS heap, DOM nodes and long tasks (Spearman ρ with the factor's quartiles); and the delay per
  active tab kind and document view.
- **2. Memory** — per run, the JS heap and the window's working set: start → end, MB per hour, and
  whether it is flat, levels off, or grows without bound so far.
- **3. Profiles** — per captured profile and process, the functions with the most self time.

A ρ needs 20 minutes of typing to count; ≥ 0.5 reads strong, 0.3–0.5 moderate.

Tickets: T-334, T-342.
