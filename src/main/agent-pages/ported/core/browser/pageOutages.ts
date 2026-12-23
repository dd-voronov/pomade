// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/pageOutages.ts at commit 205dcebba.
// Differs from the source: Nothing runs a saved start: the crewmate alone is asked.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import {
  type Browser,
  type BrowsersCore,
  bareAddress,
  pageAddress,
  siteOf,
} from "./browserRecord";
import { answerTarget, probeLoopback } from "./pageAnswers";

/**
 * A task page's outages (docs/task-browser.md, "When nothing answers"):
 * one per task at a time while nothing answers at a loopback address its
 * crewmate opened, named for its crewmate's one wake.
 */
export class PageOutages {
  /**
   * The loopback address nothing answered at, per task, until it answers
   * again: one outage, with the name its crewmate's one wake carries.
   */
  private readonly outages = new Map<string, { origin: string; once: string }>();
  /** How many outages this run has seen: each one's name follows. */
  private outageCount = 0;

  constructor(private readonly core: BrowsersCore) {}

  /** The task closed: an outage it had goes with it. */
  forget(taskId: string): void {
    this.outages.delete(taskId);
  }

  /**
   * Whether anything answers at the loopback address a task's page is on
   * (docs/task-browser.md, "When nothing answers"): only an address its
   * crewmate opened. A
   * refused connection starts an outage and, with `wake`, tells its
   * crewmate's wake; an answer ends it. Any other reading changes nothing.
   */
  async checkAnswers(taskId: string, browser: Browser, options: { wake: boolean }): Promise<void> {
    const address = pageAddress(browser);
    const target = answerTarget(address);
    if (!target || !browser.origins.has(target.origin)) return;
    const reading = await (this.core.options.probe ?? probeLoopback)(
      target.host,
      target.port,
    ).catch(() => "unknown" as const);
    if (this.core.browsers.get(taskId) !== browser) return;
    const outage = this.outages.get(taskId);
    if (reading === "answered") {
      if (outage) {
        this.outages.delete(taskId);
        this.core.options.onChange?.(taskId);
      }
      return;
    }
    if (reading !== "refused") return;
    let current: { origin: string; once: string } | undefined = outage;
    if (!current || current.origin !== target.origin) {
      this.outageCount += 1;
      current = {
        origin: target.origin,
        once: `page-unanswered:${this.core.session}:${taskId}:${this.outageCount}`,
      };
      this.outages.set(taskId, current);
      this.core.options.onChange?.(taskId);
    }
    if (!options.wake) return;
    this.core.options.onUnanswered?.(taskId, {
      site: siteOf(address),
      url: bareAddress(address),
      once: current.once,
    });
  }

  /** Whether the task's current page is on the origin of its running outage; no outage, no notice. */
  isUnanswered(taskId: string, browser: Browser): boolean {
    const outage = this.outages.get(taskId);
    return outage !== undefined && outage.origin === answerTarget(pageAddress(browser))?.origin;
  }

  /** A crewmate's command moved the page: an outage ends once its address answers again. */
  answeredAgain(taskId: string): void {
    const browser = this.core.browsers.get(taskId);
    if (!browser || !this.outages.has(taskId)) return;
    void this.checkAnswers(taskId, browser, { wake: false });
  }
}
