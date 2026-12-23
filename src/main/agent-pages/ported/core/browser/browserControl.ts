// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/browserControl.ts at commit 205dcebba.
// Differs from the source:
//   - Words say Pomade, the user, the agent and this Mac.
//   - A command is written with the name the caller gives, in place of the source's own command.
//   - No page the captain opens himself, and no wait for the organization's rules.
//   - Marked "Pomade:": where the page was when the captain took it is noted for a stop, a request is
//     checked again once the running step has ended, and the captain may not keep the sign-in he returns from.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import {
  FRESH_LOOK_WORDS,
  type TaskBrowserCommandResult,
  type TaskBrowserHandle,
  type TaskBrowserRequest,
  type TaskBrowserReturn,
} from "../../shared/taskBrowser";
import {
  addressOf,
  type Browser,
  type BrowsersCore,
  type HandBack,
  onAllowedHttp,
  pageAddress,
  siteNamed,
  siteOf,
} from "./browserRecord";
import { type BrowserAnswer, heldRefusal, refused } from "./crewmateCommands";
import { googleRefusalPageWords, onGoogleRefusal } from "./googleRefusal";
import { askedAppWords, blockedPageWords } from "./pageNotices";
import { signInSite } from "./webSignIns";

/** How the crewmate's first look after the captain returned its browser opens. */
export const RETURNED_NOTICE =
  "The user returned control of this browser: this is a fresh look at the page as it is now, and refs from before are gone.";

/**
 * Who holds a task's browser (docs/task-browser.md, "Taking control" and
 * "Asking for help"): its crewmate's request for the captain's help and the
 * request's withdrawal, the captain's Take control and Return control, the
 * refusal a crewmate's command meets while the captain holds it, and the hand
 * back that wakes the crewmate once to take a fresh look.
 */
export class BrowserControl {
  constructor(private readonly core: BrowsersCore) {}

  /**
   * The crewmate asks the captain to take over (docs/task-browser.md,
   * "Asking for help"), as its card declares: why, and what it does after.
   * Refused in words unless its browser is open on the site it names and
   * the captain does not hold it already. Its new commands refuse at once
   * and the one running finishes before this answers, so the card goes up
   * on a paused browser; the answer names that browser for the card.
   */
  async requestHelp(
    taskId: string,
    request: TaskBrowserRequest & { site: string },
  ): Promise<{ ok: true; handle: TaskBrowserHandle } | { ok: false; text: string }> {
    const browser = this.core.browsers.get(taskId);
    if (!browser) {
      return {
        ok: false,
        text: `This task has no open browser to hand over. Open one with ${this.core.command(taskId)("open <url>")} first.`,
      };
    }
    if (browser.control === "taking" || browser.control === "captain") {
      return { ok: false, text: "The user already has control of this task's browser." };
    }
    const site = siteOf(addressOf(browser, browser.current));
    if (siteNamed(request.site) !== site.toLowerCase()) {
      return {
        ok: false,
        text: `The request names ${request.site}, but this task's browser is on ${site}. Name the site it is on.`,
      };
    }
    const asked = browser.control === "crewmate";
    const before = browser.request;
    browser.control = "waiting";
    browser.request = {
      reason: request.reason,
      after: request.after,
      ...(request.signIn ? { signIn: true as const } : {}),
    };
    browser.cancelIdle?.();
    browser.cancelIdle = undefined;
    if (asked) this.core.options.note?.(taskId, `asked you to take over its browser at ${site}`);
    this.core.options.onChange?.(taskId);
    await this.core.serial(taskId, async () => undefined);
    // Pomade: the step that ran may have moved the page, and the browser may have stopped.
    if (this.core.browsers.get(taskId) !== browser) {
      return {
        ok: false,
        text: `This task's browser stopped before the user could be asked. Open one with ${browser.command("open <url>")} first.`,
      };
    }
    const now = siteOf(addressOf(browser, browser.current));
    if (browser.control === "waiting" && siteNamed(request.site) !== now.toLowerCase()) {
      // An earlier request, made on the site it named, stands.
      browser.request = before;
      if (!before) {
        browser.control = "crewmate";
        this.core.touch(taskId, browser);
      }
      this.core.options.onChange?.(taskId);
      return {
        ok: false,
        text: `The request names ${request.site}, but this task's browser is on ${now}. Name the site it is on.`,
      };
    }
    return { ok: true, handle: { session: this.core.session, generation: browser.generation } };
  }

  /**
   * The crewmate takes back its waiting request (docs/task-browser.md,
   * "Asking for help"): the browser is its own again, every page, sign-in
   * and ref as it was, and its unused half hour starts again. Refused once
   * the captain has taken control (`held`), and said plainly when nothing
   * waits. Its card is its own to close.
   */
  withdraw(taskId: string): BrowserAnswer {
    const browser = this.core.browsers.get(taskId);
    if (!browser) return refused("No browser is open for this task, so no request waits.", "no-browser");
    if (browser.control !== "waiting") {
      return refused(
        "No request for the user's help waits on this browser: it is yours to use as it is.",
      );
    }
    const site = siteOf(addressOf(browser, browser.current));
    browser.control = "crewmate";
    browser.request = undefined;
    this.core.touch(taskId, browser);
    this.core.options.note?.(
      taskId,
      `withdrew its request for you to take over its browser at ${site}`,
    );
    this.core.options.onChange?.(taskId);
    return {
      text: `Withdrew your request: the browser is yours again at ${site}, with its pages, history and sign-ins as they were. Close your request card if it is still up, and run ${browser.command("snapshot")} to read the page.`,
    };
  }

  /**
   * The captain's Take control (docs/task-browser.md, "Taking control"):
   * the crewmate's new commands refuse at once, the one running finishes
   * or fails within its bound, and then the page is his. `handle` names the
   * browser he was shown; a newer or older one is refused.
   */
  async takeControl(taskId: string, handle?: TaskBrowserHandle): Promise<TaskBrowserCommandResult> {
    const browser = this.core.browsers.get(taskId);
    if (!browser || !this.core.isHandled(browser, handle)) {
      return { ok: false, text: "This browser is no longer running, so there is nothing to take." };
    }
    if (browser.control === "captain") return { ok: true };
    if (browser.control !== "taking") {
      browser.control = "taking";
      // Pomade: a stop while they hold it names this address, not theirs.
      browser.takenAt = pageAddress(browser);
      browser.cancelIdle?.();
      browser.cancelIdle = undefined;
      this.core.options.onChange?.(taskId);
    }
    return this.core.serial(taskId, async () => {
      if (this.core.browsers.get(taskId) !== browser) {
        return { ok: false, text: "This browser stopped before you had control." };
      }
      if (browser.control === "captain") return { ok: true };
      browser.control = "captain";
      browser.told = undefined;
      browser.askedApp = undefined;
      // Until he returns it, a site his input reaches may write the clipboard (docs/task-browser.md, "Copy").
      for (const entry of browser.pages) entry.page.allowCopies();
      this.forget(browser);
      // A sign-in the crewmate asked for happens in the kept profile, where it stays.
      if (browser.request?.signIn && !browser.kept)
        await this.core.grants.openForSignIn(taskId, browser);
      else if (browser.kept) {
        await this.core.grants.noteTaken(taskId, browser);
        await this.core.grants.readKeepAs(taskId, browser);
      }
      if (this.core.browsers.get(taskId) !== browser) {
        return { ok: false, text: "This browser stopped before you had control." };
      }
      this.core.options.note?.(taskId, "you took control of its browser");
      this.core.options.onChange?.(taskId);
      return { ok: true };
    });
  }

  /**
   * The captain's Return control: a load he started finishes first, then
   * every ref goes, nothing from his time is kept, and the crewmate is woken
   * once to take a fresh look. It grants the task the page as it is, never
   * authority to spend.
   */
  async returnControl(
    taskId: string,
    handle: TaskBrowserHandle,
    options: TaskBrowserReturn = {},
  ): Promise<TaskBrowserCommandResult> {
    const browser = this.core.browsers.get(taskId);
    if (!browser || !this.core.isHandled(browser, handle)) {
      return {
        ok: false,
        text: "This browser is no longer running, so there is nothing to return.",
      };
    }
    if (browser.control !== "captain") {
      return { ok: false, text: "You do not have control of this browser." };
    }
    const shownSite = options.site ?? signInSite(siteOf(addressOf(browser, browser.current)));
    // Cancelled before the page settles, which waits on a page a dialog holds.
    this.core.dialogs.end(browser);
    return this.core.serial(taskId, async () => {
      if (this.core.browsers.get(taskId) !== browser || browser.control !== "captain") {
        return { ok: false, text: "This browser stopped before control went back." };
      }
      // A reload or a sign-in's redirect the captain started is his: the
      // crewmate's first look is of the page it ends on.
      await browser.current.page.settle().catch(() => undefined);
      if (this.core.browsers.get(taskId) !== browser) {
        return { ok: false, text: "This browser stopped before control went back." };
      }
      // From the kept profile, the site signed in to stays, by the captain's rule.
      // Pomade: or for this browser alone.
      const unkept = browser.kept && options.keep === false;
      if (unkept) {
        const failed = await this.core.grants.dontKeep(taskId, browser, shownSite);
        if (failed) return { ok: false, text: failed };
      }
      const warning = browser.kept && !unkept
        ? await this.core.grants.keep(browser, shownSite, options.automatic === true)
        : undefined;
      // The one fact of the captain's time the crewmate hears: a site asked for another app.
      const askedApp = browser.askedApp;
      browser.askedApp = undefined;
      // Whatever a site was let use while the captain held it goes back at the return.
      await this.core.asks.endAsks(browser);
      const heldHttp = onAllowedHttp(browser, addressOf(browser, browser.current));
      this.core.endHttp(browser);
      browser.control = "crewmate";
      const moved = browser.kept
        ? await this.core.grants.reconcileReturned(taskId, browser)
        : undefined;
      if (this.core.browsers.get(taskId) !== browser) {
        return { ok: false, text: "This browser stopped before control went back." };
      }
      const after = browser.request?.after;
      // A page left on an address the browser refuses, such as a sign-in's
      // return to a program on this computer, says why in the first look.
      const block = this.core.pageBlockOf(browser);
      const google = onGoogleRefusal(addressOf(browser, browser.current));
      browser.request = undefined;
      browser.returns += 1;
      this.handBack(taskId, browser, {
        notice: `${RETURNED_NOTICE}${askedApp ? `\n${askedAppWords(askedApp)}` : ""}${block ? `\n${blockedPageWords(block, browser.command, heldHttp)}` : ""}${google ? `\n${googleRefusalPageWords()}` : ""}${moved ? `\n${moved}` : ""}`,
        note: "you returned control of its browser",
        returned: {
          site: siteOf(addressOf(browser, browser.current)),
          ...(after ? { after } : {}),
          once: `browser-returned:${this.core.session}:${browser.generation}:${browser.returns}`,
        },
      });
      return { ok: true, ...(warning ? { warning } : {}) };
    });
  }

  /** A command's refusal while the captain holds the browser, or nothing. */
  held(taskId: string, options?: { waiting: boolean }): BrowserAnswer | undefined {
    const browser = this.core.browsers.get(taskId);
    const control = browser?.control;
    if (!browser || control === "crewmate") return undefined;
    if (control === "waiting") {
      if (options?.waiting === false) return undefined;
      return heldRefusal(
        `You asked the user to take over this task's browser, so it is paused: your browser commands refuse until the user takes control and returns it, and then you are woken once to take a fresh look. Do other work that does not need the browser, or end your turn. ${browser.command("withdraw")} takes the request back and keeps the browser as it is; ${browser.command("stop")} takes it back and stops the browser.`,
        "waiting",
      );
    }
    return heldRefusal(
      "The user has control of this task's browser: you cannot see or use the page until the user returns it, and then you are woken once to take a fresh look. Do other work that does not need the browser, or end your turn.",
      "captain",
    );
  }

  /** Nothing the page said, or where it moved, while the captain held it reaches the crewmate. */
  private forget(browser: Browser): void {
    browser.notices.forget();
    for (const entry of browser.pages) {
      entry.diagnostics.clear();
      entry.moved = undefined;
      entry.answered = undefined;
    }
  }

  /**
   * The browser goes back to its crewmate: every page starts a new ref
   * book, nothing from the captain's time is kept, its next read is its
   * fresh look, and it is woken once (docs/task-browser.md, "Taking
   * control" and "Signed-in sites").
   */
  handBack(taskId: string, browser: Browser, back: HandBack): void {
    const pending = browser.notices.notice;
    this.core.handBackBooks(taskId, browser);
    this.forget(browser);
    browser.did = FRESH_LOOK_WORDS;
    browser.freshLook = true;
    browser.notices.notice = pending ? `${pending}\n${back.notice}` : back.notice;
    this.core.touch(taskId, browser);
    this.core.options.note?.(taskId, back.note);
    this.core.options.onChange?.(taskId);
    this.core.options.onReturned?.(taskId, back.returned);
  }
}
