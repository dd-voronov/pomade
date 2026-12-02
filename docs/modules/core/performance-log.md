---
doc: docs/modules/core/performance-log.md
audience: engineers, product
holds: the performance log and profile capture — what is sampled, runs, where the files live, bounds and pruning, why the folder is kept out of watchers, indexes and local history, the profile capture, the analysis script, overhead, tests, known limits; how it is built
kind: reference
---

# Performance log and profile capture

**Module:** `core` · **UI:** It also counts the Mac's terminals (PTYs) in use against the Mac-wide pool (`macPtys`, from
`/dev/ttys<N>` nodes and `kern.tty.ptmx_max`), and hands each sample to `pty-pressure.ts`: over
`PTY_WARN_ABOVE` (350) in use, it posts one Workspace notice ("The Mac is running low on terminals")
naming the two biggest holders from `lsof /dev/ptmx`; it warns again only after the count has fallen
below `PTY_REARM_BELOW` (300) ([notices](./notices.md) "Pomade's own notices").

View ▸ **Capture Performance Profile** (`menu-capture-profile`), a toast ·
**Code:** `src/main/perf-log.ts` (sampler, writes, pruning, capture), `src/main/perf-log-core.ts` (the
minute line, pure), `src/shared/perf-log.ts` (types, folder names, pruning and path decisions),
`src/renderer/modules/perf/` (`perf-sampler.ts` the window's half, `live-terminals.ts`), the menu item in
`src/main/index.ts`, `scripts/perf-report.mjs` · **unit:** `perf-log-core.unit.test.ts`,
`perf-log.unit.test.ts` (shared), `perf-report-script.unit.test.ts` · **e2e:** `perf-log.spec.ts` ·
**Contract:** [perf-log](../../contracts/perf-log.md) (lines, fields, IPC, script output)

## What it does

Pomade measures itself. About once a minute it appends one line to a local file: how long key presses
took to reach the screen, how busy the window's main thread was, CPU and memory of every Pomade process,
the JS heap, and the context that explains them (open tabs by kind, open document sizes, terminal lines
held). A slowdown that builds over days of uptime can then be traced after a restart has cleared it. It only
measures; nothing in Pomade changes because of it. No path, file name or content is written
([perf-log](../../contracts/perf-log.md) "The lines").

A run is one launch. It starts with a `start` line (version, pid, whether the previous run ended with a
`quit` line) and ends with a `quit` line on a clean quit; a run without one crashed or was killed. Every
line carries the run id, so the analysis script lists runs and compares the early and late minutes of long
ones.

View ▸ **Capture Performance Profile** records 10 s of a Chromium trace with JS call stacks and saves it
beside the log, for the moment the lag is happening.

## Where the files live

`<workspace>/Apps/Pomade/perf/` for the installed Pomade, `<workspace>/Apps/Pomade/dev/perf/` for a dev
build, so a dev run never mixes into the stable log (`perfLogDir`). The folder follows the active
workspace; with none open nothing is written. It holds one `YYYY-MM-DD.jsonl` per local day, the captured
`profile-YYYY-MM-DD-HHMMSS.json` files, and a `.gitignore` (`*`), so git never sees it.

The folder is Pomade's own data and is kept out of everything that reacts to workspace files, because a
line appended every minute must reach none of them (`isPerfLogPath`, joined with the local-history stores
in `isPomadeDataPath` / `isSkippedPath`):

- watchers and the name index and workspace walks skip it by path ([scale-and-reliability](./scale-and-reliability.md) "One recursive watcher per root");
- local history never snapshots it (`isTrackablePath`, [local history](../git/local-history.md));
- the file tree hides it and shows it dimmed only with the ignored items (`buildTree`).

## Bounds and failure

Files older than 30 days (`PERF_KEEP_DAYS`, by the day in the name, logs and profiles alike) are deleted at
start and on the first write of each new day; nothing else in the folder is touched. A day file stops
growing at 32 MB (`PERF_DAY_FILE_MAX_BYTES`), a runaway guard: a normal day is about 1.5 MB. A profile is
tens of MB. Every step is caught; a failure is reported once per kind on stderr and the next minute tries
again; a removed folder is recreated.

## How it is built

Main ticks every minute (`POMADE_TEST_PERF_INTERVAL_MS` tunes it) and sends `perf:collect`; the window
answers with its half (`perf.report`). An answer later than a quarter of the interval, at most 5 s, is
dropped and the line is written with `r: null`. The window's half keeps two `PerformanceObserver`s for its
life (key-press Event Timing at 16 ms, long tasks) and does nothing per key press beyond their callbacks;
once a minute it reads the stores and the live terminal views. Main adds the process metrics
(`app.getAppMetrics`), the terminal ring-buffer sizes, and one `stat` per open document for its size. One
write queue keeps lines in order. Event Timing reports only presses of 16 ms or more, so a faster press
counts as 0 and `p50: 0` means most presses painted within 16 ms.

On quit, `before-quit` waits for `finishPerfLog` alongside the renderer flush, which writes the minute in
progress and the `quit` line, bounded to 2 s; `will-quit` calls it again as a backstop
(`src/main/index.ts`).

The profile capture uses `contentTracing` with the DevTools timeline and the V8 sampling profiler across
every Pomade process (`POMADE_TEST_PERF_PROFILE_MS` tunes the 10 s). The window toasts the outcome, with
**Show in Finder** when saved; a capture during a capture is refused (`busy`). The file opens in Chrome
DevTools ▸ Performance (Load profile…) or `chrome://tracing`.

## Reading the logs

`node scripts/perf-report.mjs <perf-folder> [--days N] [--top N]` prints the runs, whether typing delay
grows with uptime, open tabs, terminal output, document size or view, whether the heap grows without
bound, and the functions with the most self time in each captured profile. How to read each section and
the correlation thresholds: [perf-log](../../contracts/perf-log.md) "Reading the logs". Each line carries
the cost of writing it, and the script prints it.

## Overhead

Measured on 60 open documents (one a 1 MB CSV), 6 terminals and about 860k DOM nodes: main about 1.3 ms a
minute; the window's observers about 0.1 ms and its collection about 0.2 ms a minute, up to about 20 ms in a
minute whose DOM changed (counting elements walks the DOM once).

## Invariants

- Nothing in the perf folder reaches a watcher event, index entry, local-history snapshot or git.
- Only the `start`, `minute` and `quit` lines are written, and no line holds a path, file name or content.
- The sampler never blocks the window or the quit: a late answer is dropped, the quit wait is bounded.

## Tests

`perf-log.spec.ts` covers: a run starts with a `start` line in the stable folder, kept out of git; each
minute logs the typing in the active document, its view and size, and the processes; the menu item saves a
trace with JS samples and toasts it; a clean quit writes the minute in progress and a `quit` line, and the
next start knows; a killed run has no `quit` line and the next start says so; the script reads a folder.
Unit tests pin the line, pruning, path decisions and the script's statistics.

## Known limits

- Typing delay is measured from the key press to the next paint, only for presses of 16 ms or more; shorter
  ones are not resolved.
- The heap is `null` when Chromium does not report it.
- The sample is once a minute: a stall shorter than that shows only through its key and long-task counts.
- A day file is capped at 32 MB; later lines that day are dropped.
- A crash loses the minute in progress.

Tickets: T-334.
