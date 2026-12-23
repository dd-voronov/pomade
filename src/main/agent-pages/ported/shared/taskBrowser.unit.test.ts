// Copied from Infinitary (MIT, see ../LICENSE):
// src/shared/taskBrowser.test.ts at commit 205dcebba.
// Differs from the source: Without the tests of what the source's file holds beyond this one.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { describe, expect, it } from "vitest";
import {
  CAPTAIN_CAPTION,
  heldHttpOffer,
  RETURNED_CAPTION,
  SIGN_IN_CAPTION,
  signInCaption,
  signInRuleLegend,
  type TaskBrowserFact,
} from "./taskBrowser";

/** What a task's browser says it holds of the captain's own (docs/task-browser.md, "Signed-in sites"). */

const OPEN: Extract<TaskBrowserFact, { state: "open" }> = {
  state: "open",
  site: "aurora.example",
  url: "https://aurora.example/",
  title: "Aurora",
};

describe("the browser view's foot line", () => {
  it("names a kept sign-in in use, after the captain's own control and before a page the captain handed back", () => {
    expect(signInCaption(OPEN, false)).toBe(SIGN_IN_CAPTION);
    expect(signInCaption({ ...OPEN, returned: true }, false)).toBe(RETURNED_CAPTION);
    expect(signInCaption({ ...OPEN, returned: true, saved: ["aurora.example"] }, false)).toBe(
      "signed in on aurora.example · kept on this Mac",
    );
    expect(signInCaption({ ...OPEN, saved: ["aurora.example", "bank.example"] }, false)).toBe(
      "signed in on aurora.example and bank.example · kept on this Mac",
    );
    expect(signInCaption({ ...OPEN, saved: ["aurora.example"] }, true)).toBe(CAPTAIN_CAPTION);
  });

  // The captain's answer on INF-4597's review: "Say the sign-in stays."
  it("says what the captain signs in to in the kept profile stays, while they hold it and once handed back", () => {
    expect(signInCaption({ ...OPEN, kept: true }, true)).toBe(
      "what you sign in to here stays on this Mac",
    );
    expect(signInCaption({ ...OPEN, kept: true, returned: true }, false)).toBe(
      "what you signed in to here stays on this Mac",
    );
    expect(signInCaption({ ...OPEN, kept: true, saved: ["aurora.example"] }, false)).toBe(
      "signed in on aurora.example · kept on this Mac",
    );
  });

  it("words the return question by the site", () => {
    expect(signInRuleLegend("aurora.example")).toBe(
      "Your aurora.example sign-in stays on this Mac. Later tasks:",
    );
  });
});

describe("Open over http on a page that rests on plain http", () => {
  const held = { ...OPEN, url: "http://neverssl.com/online", blocked: "insecure" as const };

  it("is offered for the page's own address", () => {
    expect(heldHttpOffer(held)).toBe("http://neverssl.com/online");
  });

  it("is not offered on a page over https", () => {
    expect(heldHttpOffer(OPEN)).toBeUndefined();
  });
});
