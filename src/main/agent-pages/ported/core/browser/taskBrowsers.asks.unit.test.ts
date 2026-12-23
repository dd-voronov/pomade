// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/taskBrowsers.asks.test.ts at commit 205dcebba.
// Differs from the source: Without the tests of an installed Chrome.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { describe, expect, it } from "vitest";
import { type FakePage, flush, harness } from "../../tests/helpers/taskBrowserStandIn";
import type { HostAskKind } from "../host";

/**
 * What a task's page asks for that needs a yes (docs/task-browser.md, "A
 * site's asks"), against the stand-in host: INF-4585's plan has a site's
 * permission asks reach the captain as Allow once or Not now, and a passkey
 * request ends as not allowed and the captain is told ("Tell the site no passkey is available, so it offers a password
 * or a code, and tell me"). The host's real guard and grants are driven end
 * to end by tests/e2e/task-browser-asks.spec.ts.
 */

const SITE = "meet.example";
const URL = `https://${SITE}`;

/** A browser on the site, held by the captain. */
async function held() {
  const h = harness();
  const browser = h.browsers.forTask("t1");
  await browser.navigate({ url: `${URL}/` });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  expect(await h.browsers.takeControl("t1", handle)).toEqual({ ok: true });
  return { ...h, browser, page, handle };
}

/** One ask of the page, with the end the host tells once its call finished or its document went. */
function asks(page: FakePage, kind: HostAskKind) {
  let end = (): void => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  return { answer: page.opened.onAsk({ kind, url: URL, ended }), end };
}

describe("a site's asks while the crewmate drives (docs/task-browser.md, \"A site's asks\")", () => {
  it("refuses every ask, and tells the crewmate a passkey was asked for", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: `${URL}/` });
    const page = pages[0] as FakePage;
    for (const kind of ["camera", "notifications", "clipboard", "platform"] as const) {
      expect(await asks(page, kind).answer).toBe(false);
    }
    expect(await asks(page, "passkey").answer).toBe(false);
    expect(browsers.fact("t1")).not.toHaveProperty("ask");
    expect(browsers.fact("t1")).not.toHaveProperty("told");
    expect((await browser.inspect({})).text).toContain(
      `- ${SITE}: it asked for a passkey, which this browser does not have, so it told the site at once that none is available.`,
    );
  });
});

describe("a permission the captain is asked", () => {
  it("waits for Allow once, then for Not now, one ask at a time", async () => {
    const { browsers, page, handle } = await held();
    const camera = asks(page, "camera-microphone");
    await flush();
    expect(browsers.fact("t1")).toMatchObject({
      ask: { id: 1, kind: "camera-microphone", site: SITE },
    });
    // A second ask while the first waits is no.
    expect(await asks(page, "notifications").answer).toBe(false);
    expect(await browsers.answerAsk("t1", handle, 1, "allow")).toEqual({ ok: true });
    expect(await camera.answer).toBe(true);
    expect(browsers.fact("t1")).not.toHaveProperty("ask");
    const clipboard = asks(page, "clipboard");
    await flush();
    expect(browsers.fact("t1")).toMatchObject({ ask: { id: 2, kind: "clipboard" } });
    expect(await browsers.answerAsk("t1", handle, 1, "allow")).toEqual({
      ok: false,
      text: "The page no longer asks for that.",
    });
    expect(await browsers.answerAsk("t1", handle, 2, "not-now")).toEqual({ ok: true });
    expect(await clipboard.answer).toBe(false);
  });

  it("goes when the page that asked goes, answered no", async () => {
    const { browsers, page } = await held();
    const notify = asks(page, "notifications");
    await flush();
    expect(browsers.fact("t1")).toHaveProperty("ask");
    notify.end();
    expect(await notify.answer).toBe(false);
    expect(browsers.fact("t1")).not.toHaveProperty("ask");
  });

  it("answers a waiting ask no and takes back every permission when control returns", async () => {
    const { browsers, page, handle } = await held();
    const camera = asks(page, "camera");
    await flush();
    expect(await browsers.returnControl("t1", handle)).toEqual({ ok: true });
    expect(await camera.answer).toBe(false);
    expect(page.effects).toContain("revoke asks");
    expect(browsers.fact("t1")).not.toHaveProperty("ask");
  });
});

describe("a passkey the captain's site asks for", () => {
  it("is told no and the captain is told why", async () => {
    const { browsers, page, handle } = await held();
    expect(await asks(page, "platform").answer).toBe(false);
    expect(await asks(page, "passkey").answer).toBe(false);
    expect(browsers.fact("t1")).toMatchObject({
      told: { kind: "passkey", site: SITE },
    });
    expect(browsers.fact("t1")).not.toHaveProperty("ask");
    await browsers.returnControl("t1", handle);
    expect(browsers.fact("t1")).not.toHaveProperty("told");
  });
});
