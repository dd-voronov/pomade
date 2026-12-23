// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/taskBrowserOptions.ts at commit 205dcebba.
// Differs from the source:
//   - Marked "Pomade:": `mayUpload` and `nextGeneration`.
//   - `command` names the crewmate's command.
//   - Without the options of an installed Chrome, the organization's rules, saved starts, a page from the project and other computers.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/**
 * The shapes a task's browsers take from their host and give their crewmate:
 * the options `TaskBrowsers` is built with and what its wakes carry
 * (docs/task-browser.md).
 */
import type { HostBrowserFrame, HostTaskBrowser } from "../host";
import type { ConnectionGuardHandle, ConnectionGuardOptions, GuardLookup } from "./connectionGuard";
import type {
  BrowserActInput,
  BrowserAnswer,
  BrowserCaptureInput,
  BrowserCloseInput,
  BrowserInspectInput,
  BrowserNavigateInput,
} from "./crewmateCommands";
import type { KeptPages } from "./keptPages";
import type { AnswerProbe } from "./pageAnswers";
import type { SignInStore, SignOutStore } from "./savedSignInGrants";

/**
 * One task's browser, as its crewmate's command reaches it.
 */
export type CrewmateBrowser = {
  navigate: (input: BrowserNavigateInput) => Promise<BrowserAnswer>;
  inspect: (input: BrowserInspectInput) => Promise<BrowserAnswer>;
  act: (input: BrowserActInput) => Promise<BrowserAnswer>;
  capture: (input: BrowserCaptureInput) => Promise<BrowserAnswer>;
  close: (input?: BrowserCloseInput) => Promise<BrowserAnswer>;
  /** Every page the browser holds, or that no browser is open; reads nothing on a page. */
  pages: () => Promise<BrowserAnswer>;
};

export type TaskBrowsersOptions = {
  host: HostTaskBrowser;
  /** The name of the command the task's crewmate runs, as every answer writes it. */
  command: (taskId: string) => string;
  /** Where a task's pictures go: its evidence folder, outside the working copy. */
  evidenceDir: (taskId: string) => string;
  /**
   * The task's working copy: the only folder its crewmate may attach a file
   * from when a page asks for one (docs/task-browser.md, "A page that asks
   * for a file"). With none, it attaches nothing.
   */
  workingCopy?: (taskId: string) => string | undefined;
  /** Pomade: whether a file of the working copy may be attached; both are real paths. */
  mayUpload?: (file: string, workingCopy: string) => boolean;
  /** One line on the task's own timeline. */
  note?: (taskId: string, text: string) => void;
  /** A task's browser changed for the captain: it opened, moved, acted or stopped. */
  onChange?: (taskId: string) => void;
  /**
   * The captain returned a task's browser: its crewmate's one wake, named
   * by `once` so the inbox queues it once (docs/task-browser.md, "Taking
   * control").
   */
  onReturned?: (taskId: string, returned: BrowserReturned) => void;
  /** Task browsers this computer runs at once: its own limit (`browserLimit.ts`) when none is given. */
  max?: number;
  idleMs?: number;
  /** Runs `fn` after `ms` and answers its cancel; injected so a test drives the clock. */
  timer?: (ms: number, fn: () => void) => () => void;
  /** This run's name; a fresh one when absent. */
  session?: string;
  /** Pomade: the number the next browser's handle has, unique over all tasks of the run; counted per task when absent. */
  nextGeneration?: () => number;
  /** Starts a browser's connection guard; the real one on loopback when absent. */
  guard?: (options: ConnectionGuardOptions) => Promise<ConnectionGuardHandle>;
  /** How a guard resolves a name; the system's resolver when absent. */
  lookup?: GuardLookup;
  /** The signed-in sites this computer keeps; with none, nothing is kept or offered. */
  signIns?: SignInStore;
  /** Pomade: the sign-ins the captain did not keep, still to clear from the kept profile. */
  signOuts?: SignOutStore;
  /**
   * The captain's private sites list (docs/task-browser.md, "Private
   * sites"), read as a task's browser opens and at each of its crewmate's opens.
   * With none, no private site is reached.
   */
  privateSites?: (taskId: string) => readonly string[] | Promise<readonly string[]>;
  /** The time, injected so a test drives which cookies are still alive. */
  now?: () => number;
  /**
   * Where each task's stopped page is kept, so a restart reads it as a
   * stopped browser Open again can start (docs/task-browser.md, "After a
   * restart"); with none, a restart forgets it.
   */
  kept?: KeptPages;
  /** Tries a loopback port, as this computer; the real connection attempt when absent. */
  probe?: AnswerProbe;
  /**
   * Nothing answers at the loopback address the captain opened a task's
   * page on, and he waits there (docs/task-browser.md, "When nothing
   * answers"): its crewmate's one wake for that outage, named by `once`.
   * Told at each check while the outage lasts; the inbox queues it once.
   */
  onUnanswered?: (taskId: string, unanswered: PageUnanswered) => void;
  /**
   * Room came free on this computer, as a browser stopped or a start
   * failed, while a task's crewmate waited for it under the limit
   * (docs/task-browser.md, "What a crewmate has"): that crewmate's one
   * wake for it, named by `once`.
   */
  onSlotFree?: (taskId: string, free: BrowserSlotFree) => void;
};

/** Nothing answers at a task's page: what its crewmate's one wake for that outage says. */
export type PageUnanswered = {
  /** The page's host and port. */
  site: string;
  /** The page's address, bare of its query and fragment. */
  url: string;
  /** This outage's own name: the run, the task and how many outages it has had. */
  once: string;
};

/** Room came free for a browser a task was refused: what its crewmate's one wake says. */
export type BrowserSlotFree = {
  /** What freed the room: a stopped browser's run, task and generation, or a failed start's own name; each recipient's inbox keys it apart. */
  once: string;
};

/** The captain handed a task's browser back: what its crewmate's one wake says. */
export type BrowserReturned = {
  /** The page's host and port, as the captain read it. */
  site: string;
  /** What the crewmate said it would do once control came back, when it asked. */
  after?: string;
  /** The captain let it use the signed-in site, rather than signing in. */
  saved?: true;
  /**
   * With `saved`, the kept sign-in the captain chose when it is not the
   * page's own site, such as one offered on a shared sign-in page.
   */
  kept?: string;
  /** This return's own name: the run, the browser and how many returns it has had. */
  once: string;
};

/** A watcher's sink: one picture of the page each time it changes. */
export type BrowserFrameSink = (frame: HostBrowserFrame) => void;
