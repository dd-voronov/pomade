// Copied from Infinitary (MIT, see ../LICENSE):
// src/core/platform.ts at commit 205dcebba.
// Only hostPlatform.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/** The sole reader of the process's platform; adapters can take an explicit profile in tests. */
export function hostPlatform(): NodeJS.Platform {
  return process.platform;
}
