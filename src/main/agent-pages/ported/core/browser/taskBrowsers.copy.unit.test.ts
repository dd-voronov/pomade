// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/taskBrowsers.copy.test.ts at commit 205dcebba.
// Differs from the source: Without the tests of a window on another computer.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { describe, expect, it } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type FakePage, harness, openPopup } from "../../tests/helpers/taskBrowserStandIn";
import { WebSignIns } from "./webSignIns";

/**
 * Copying from a task's browser (docs/task-browser.md, "Copy"), against the
 * stand-in host. The captain's words: "currently i can't copy some text from
 * within a task browser to my desktop". A site's own copy button may write
 * the clipboard from the captain's Take control until Return control, and
 * never while the crewmate drives (the page guard's own refusal is checked
 * in a real Chromium by tests/browser/page-guard-hold.test.ts). The host's real guard, grants and clipboard are driven
 * on both engines by the task's recorded harness.
 */

const URL = "https://docs.example/";

async function open() {
  const h = harness();
  await h.browsers.forTask("t1").navigate({ url: URL });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  return { ...h, page, handle };
}

describe('a site\'s copy button (docs/task-browser.md, "Copy")', () => {
  it("may write the clipboard from Take control until Return control", async () => {
    const { browsers, page, handle } = await open();
    expect(page.copies).toBe(false);
    expect(await browsers.takeControl("t1", handle)).toEqual({ ok: true });
    expect(page.copies).toBe(true);
    expect(await browsers.returnControl("t1", handle)).toEqual({ ok: true });
    expect(page.copies).toBe(false);
  });

  // A page held only through its opener's take would refuse the captain's copy.
  it("may write on a page a site opens while the captain holds the browser, until Return control", async () => {
    const { browsers, page, handle } = await open();
    await browsers.takeControl("t1", handle);
    const opened = openPopup(page, `${URL}opened`) as FakePage;
    expect(opened.copies).toBe(true);
    await browsers.returnControl("t1", handle);
    expect(opened.copies).toBe(false);
  });

  it("may not write on a page a site opens while the crewmate drives", async () => {
    const { page } = await open();
    const opened = openPopup(page, `${URL}opened`) as FakePage;
    expect(opened.copies).toBe(false);
  });

  it("may write on the page a sign-in he took control for opens in the kept profile", async () => {
    const h = harness({
      signIns: new WebSignIns(scratchDir("web-sign-ins-"), () => 1_000),
      now: () => 1_000,
    });
    await h.browsers.forTask("t1").navigate({ url: URL });
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.requestHelp("t1", {
      site: "docs.example",
      reason: "The page needs your sign-in",
      after: "read the page",
      signIn: true,
    });
    expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
    const signInPage = h.pages.at(-1) as FakePage;
    expect(signInPage).not.toBe(h.pages[0]);
    expect(signInPage.copies).toBe(true);
  });
});

describe('a right click (docs/task-browser.md, "Copy")', () => {
  it("answers a right click the page left to the browser, so the view shows its own menu", async () => {
    const { browsers, page, handle } = await open();
    await browsers.takeControl("t1", handle);
    page.inputAnswer = { menu: true };
    expect(
      await browsers.captainInput("t1", {
        kind: "pointer",
        type: "up",
        x: 10,
        y: 10,
        button: "right",
        clickCount: 1,
        modifiers: 0,
      }),
    ).toEqual({ ok: true, menu: true });
  });
});
