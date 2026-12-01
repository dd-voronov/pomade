// Pomade e2e — review screenshots. One variable for every spec: `POMADE_TEST_SHOTS=<folder>`.
// Unset, a spec takes no screenshot; set, each spec writes into `<folder>/<spec file name>/`, so one
// run of many specs fills one folder without clashes. A spec reads its folder once —
// `const SHOTS = shotsDir(__filename)` — and takes every picture through `saveShot(SHOTS, target, name)`.

import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

/** The one variable that turns screenshots on. */
export const SHOTS_ENV = "POMADE_TEST_SHOTS";

/** The spec's own screenshot folder (created), or undefined when `POMADE_TEST_SHOTS` is unset. */
export function shotsDir(specFile: string): string | undefined {
  const root = process.env[SHOTS_ENV];
  if (!root) return undefined;
  const dir = join(
    resolve(root),
    basename(specFile).replace(/\.spec\.ts$/, ""),
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Anything Playwright can photograph: a page or a locator. */
interface Shootable {
  screenshot(options: {
    path: string;
    [option: string]: unknown;
  }): Promise<unknown>;
}

/** Save `target`'s screenshot as `<dir>/<name>` (`.png` added when `name` has no extension);
 *  does nothing when `dir` is undefined. */
export async function saveShot(
  dir: string | undefined,
  target: Shootable,
  name: string,
  options: Record<string, unknown> = {},
): Promise<void> {
  if (!dir) return;
  await target.screenshot({
    ...options,
    path: join(dir, /\.\w+$/.test(name) ? name : `${name}.png`),
  });
}
