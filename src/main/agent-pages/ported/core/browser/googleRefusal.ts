// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/googleRefusal.ts at commit 205dcebba.
// Differs from the source: There is no Chrome to turn to, so the words point at another way to sign in.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/**
 * Google's own page refusing a sign-in ("Couldn't sign you in: This browser
 * or app may not be secure"), at `/v3/signin/rejected` and, in its older
 * flow, `/signin/rejected` on accounts.google.com.
 */
const REJECTED_PATH = /^(?:\/v\d+)?\/signin\/rejected(?:\/|$)/;

/**
 * Whether a page rests on Google's refusal of a sign-in in a browser built
 * into an app (docs/task-browser.md, "Google's sign-in"). Google refuses such
 * a browser at the address step whatever the app does, and its rule is
 * against embedded browsers, so this one never poses as Google Chrome.
 */
export function onGoogleRefusal(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname === "accounts.google.com" &&
    REJECTED_PATH.test(parsed.pathname)
  );
}

/**
 * What the crewmate's first look after the captain returned its browser
 * says when the page is Google's refusal: asking the captain again on this
 * browser cannot help.
 */
export function googleRefusalPageWords(): string {
  // i18n-exempt: served only to the crewmate's model
  return "This page is Google's refusal of the sign-in: Google refuses browsers built into apps, and this browser is one. Asking the user to sign in to Google again in this browser cannot help. Look for another way to sign in to the site; if there is none, say in your report that the task needs a Google sign-in, which this browser cannot make.";
}
