// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/connectionGuard.ts at commit 205dcebba.
// Only GUARD_SIGN_IN_HOST.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/**
 * The name a browser's session asks its guard for once, signed in, before
 * its page loads: answered at once, never resolved and never reported. A
 * reserved name, so no site can have it.
 */
export const GUARD_SIGN_IN_HOST = "sign-in.task-browser.invalid";
