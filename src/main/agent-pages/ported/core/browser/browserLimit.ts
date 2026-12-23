// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/browserLimit.ts at commit 205dcebba.
// Differs from the source: No stand-in size from the environment.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { availableParallelism, totalmem } from "node:os";

/**
 * How many task browsers a computer runs at once, worked out from the
 * computer itself as the app starts (docs/task-browser.md, "What a crewmate
 * has").
 */

/** What the limit reads of a computer. */
export type ComputerSize = {
  /** Installed memory, or the container's memory cap where one is set, in bytes. */
  memoryBytes: number;
  /** Logical processors the app may use. */
  processors: number;
};

const GIB = 1024 ** 3;
/**
 * Memory set aside per browser, together with the crewmate driving it: it
 * keeps four browsers on the common 16 GB computer, and a browser on
 * ordinary pages, a second page included, holds under 2 GB of it.
 */
const GIB_PER_BROWSER = 4;
const TASK_BROWSERS_FLOOR = 1;
const TASK_BROWSERS_CEILING = 16;

/**
 * Whole GB rounded to the nearest, since Linux reports a little less than
 * is installed (a 16 GB machine reads about 15.6), then one browser per
 * 4 GB, at most one per processor, and from 1 to 16.
 */
export function taskBrowserLimit(size: ComputerSize): number {
  const gib = Math.round(size.memoryBytes / GIB);
  const byMemory = Math.floor(gib / GIB_PER_BROWSER);
  const processors = Math.floor(size.processors);
  const limit = Math.min(byMemory, processors, TASK_BROWSERS_CEILING);
  // NaN from an unreadable reading falls to the floor too.
  return limit >= TASK_BROWSERS_FLOOR ? limit : TASK_BROWSERS_FLOOR;
}

/**
 * This computer's own size. A Linux container's memory cap counts where
 * one is set: `process.constrainedMemory()` answers 0 with none and on
 * other systems, and a value past the installed memory when the cap is
 * unlimited.
 */
export function thisComputerSize(): ComputerSize {
  const installed = totalmem();
  const cap = process.constrainedMemory();
  return {
    memoryBytes: cap > 0 && cap < installed ? cap : installed,
    processors: availableParallelism(),
  };
}
