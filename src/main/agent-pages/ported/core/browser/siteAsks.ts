// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/siteAsks.ts at commit 205dcebba.
// Differs from the source: A passkey is refused at once and told: the wait for Chrome's own prompt is left out.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import type {
  TaskBrowserAskAnswer,
  TaskBrowserCommandResult,
  TaskBrowserHandle,
} from "../../shared/taskBrowser";
import type { HostBrowserAsk } from "../host";
import {
  type Browser,
  type BrowsersCore,
  type PageAsk,
  type PageEntry,
  siteOf,
} from "./browserRecord";
import { refusalWords } from "./pageNotices";

/**
 * A site's asks of a task's pages (docs/task-browser.md, "A site's asks"):
 * a passkey, a device check, the camera, the microphone, notifications or
 * the clipboard. While the crewmate drives every ask is no; while the
 * captain holds the browser one waits at a time for the captain's answer,
 * and every permission allowed goes at Return control.
 */
export class SiteAsks {
  constructor(private readonly core: BrowsersCore) {}

  /**
   * The captain's answer to what the page asks the captain now (docs/task-browser.md,
   * "A site's asks"): Allow once lets the page's call run, its permission
   * granted for that site until the captain returns control; Not now ends it as not
   * allowed. Refused in words for an ask that is no longer there.
   */
  async answerAsk(
    taskId: string,
    handle: TaskBrowserHandle,
    id: number,
    answer: TaskBrowserAskAnswer,
  ): Promise<TaskBrowserCommandResult> {
    const browser = this.core.browsers.get(taskId);
    if (!browser || !this.core.isHandled(browser, handle)) {
      return { ok: false, text: "This browser is no longer running." };
    }
    if (browser.control !== "captain") {
      return { ok: false, text: "You do not have control of this browser." };
    }
    const asking = browser.asking;
    if (!asking || asking.id !== id) {
      return { ok: false, text: "The page no longer asks for that." };
    }
    asking.answer?.(answer === "allow");
    return { ok: true };
  }

  /**
   * One ask of a page (docs/task-browser.md, "A site's asks"). While the
   * crewmate drives, every ask is no, and a passkey's is told to it. While
   * the captain holds the browser, a permission waits for the captain's Allow once or
   * Not now, one ask at a time; a passkey, which this engine does not have, is
   * no at once and told to the captain, so the site offers its other ways.
   */
  async pageAsked(
    taskId: string,
    browser: Browser,
    entry: PageEntry,
    ask: HostBrowserAsk,
  ): Promise<boolean> {
    if (this.core.browsers.get(taskId) !== browser) return false;
    const holds = browser.control === "captain";
    // Whether this device has a passkey of its own: it offers none.
    if (ask.kind === "platform") return false;
    if (!holds) {
      if (ask.kind === "passkey") {
        const words = refusalWords({ kind: "passkey", url: ask.url });
        if (!browser.notices.refusals.includes(words)) browser.notices.keep("refusals", words);
      }
      return false;
    }
    const site = siteOf(ask.url);
    if (ask.kind === "passkey") {
      browser.told = { kind: "passkey", site };
      this.core.options.onChange?.(taskId);
      return false;
    }
    // One ask at a time: a second while the first waits is no.
    if (browser.asking) return false;
    browser.asks = (browser.asks ?? 0) + 1;
    const asking: PageAsk = { id: browser.asks, kind: ask.kind, site, entry };
    const settle = (): void => {
      if (browser.asking !== asking) return;
      browser.asking = undefined;
      if (this.core.browsers.get(taskId) === browser) this.core.options.onChange?.(taskId);
    };
    browser.asking = asking;
    browser.told = undefined;
    this.core.options.onChange?.(taskId);
    return new Promise<boolean>((resolve) => {
      asking.answer = (allow) => {
        settle();
        resolve(allow);
      };
      void ask.ended.then(() => asking.answer?.(false));
    });
  }

  /**
   * The captain lets the browser go: an ask still waiting is no, and
   * every permission a site was let use is taken back.
   */
  async endAsks(browser: Browser): Promise<void> {
    const asking = browser.asking;
    browser.asking = undefined;
    browser.told = undefined;
    asking?.answer?.(false);
    await Promise.all(
      browser.pages.map((entry) => entry.page.revokeAsks().catch(() => undefined)),
    );
  }
}
