// Copied from Infinitary (MIT, see ../../LICENSE):
// tests/helpers/scratchDirs.ts at commit 205dcebba.
// Differs from the source: A folder is removed when its test file is done.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

/** A throwaway directory, removed once the test file that asked for it is done, pass or fail. */
const made: string[] = [];

afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

export function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
