// Copied from Infinitary (MIT, see ../LICENSE):
// src/core/host.ts at commit 205dcebba.
// Only the task browser's part: what HostTaskBrowser names.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import type { TaskBrowserInput } from "../shared/taskBrowser";
import type { BrowserKey } from "./browser/keys";
import type { BrowserNode } from "./browser/outline";

/**
 * How a load the host was asked for ended: the server's status when the
 * page came, the browser's own error code when it did not, or
 * `FORM_RESEND` when it would have sent a form again and so never started.
 */
export type HostLoadOutcome = { ok: true; status?: number } | { ok: false; code: string };

/**
 * A load the host refused because it would send a form again
 * (docs/task-browser.md, "A final submission"): a reload of a page that is
 * the answer to a form that was sent. The browser never sends a form twice.
 */
export const FORM_RESEND = "form-resend";

/** An element's place on the page, in the page's own viewport pixels. */
export type HostBrowserBox = { x: number; y: number; width: number; height: number };

export type HostConsoleLevel = "log" | "debug" | "info" | "warning" | "error";
/** Only diagnostic metadata crosses the host seam, never payloads or headers. */
export type HostBrowserNetwork =
  | { kind: "request"; id: string; url: string; method: string; type: string }
  | { kind: "response"; id: string; status: number }
  | { kind: "failed"; id: string };

/**
 * One page's own doings, which the core reports to the crewmate
 * (docs/task-browser.md, "What a crewmate reads"): the first page's, and
 * each second page's that a page opened.
 */
export type HostPageEvents = {
  /** The top frame committed a new document (a link, a redirect, a script). */
  onNavigated: (url: string) => void;
  /**
   * The top frame's load of `url` failed, and the page now shows the
   * browser's own error page at that address, such as its refusal of an
   * address this task may not reach (docs/task-browser.md, "A page on a
   * refused address"). It is no new document of the site's.
   */
  onLoadFailed: (url: string) => void;
  /**
   * The page raised a dialog (docs/task-browser.md, "A page's dialog"): the
   * host holds the page's call until the core answers, then answers the
   * dialog in the frame that raised it.
   */
  onDialog: (dialog: HostPageDialog) => Promise<HostDialogAnswer>;
  /**
   * The page asked for a file (docs/task-browser.md, "A page that asks for
   * a file"): the host took the request, so no picker of the Mac's opens on
   * the hidden page, and `target` is the file field to give files with
   * `setFiles`.
   */
  onFileChooser: (chooser: HostFileChooser) => void;
  /** The page asked to print or opened a color picker; the host showed neither. */
  onPicker: (kind: HostPickerKind) => void;
  /**
   * The page asked to open another window at `url`: the new page's events
   * to let it open as another page of this browser, in the same site data,
   * or nothing to refuse it.
   */
  onPopup: (url: string) => HostPopup | undefined;
  /** The page logged an error or threw one. */
  onPageError: (text: string) => void;
  onConsole: (level: HostConsoleLevel, text: string) => void;
  onNetwork: (event: HostBrowserNetwork) => void;
  /** The page is gone on its own (its renderer crashed or was killed). */
  onGone: (reason: string) => void;
  /** A page another page opened closed itself; the first page never closes on its own. */
  onClosed: () => void;
  /**
   * The page asked for something that needs a yes (docs/task-browser.md,
   * "A site's asks"): a passkey, a camera, a microphone, its notifications
   * or the clipboard's words, or whether this device has a passkey of its
   * own (`platform`). The host holds the page's call until the core
   * answers: yes lets it run, with the permission granted for that site
   * until `revokeAsks`; no ends it as not allowed.
   */
  onAsk: (ask: HostBrowserAsk) => Promise<boolean>;
};

/**
 * A page's dialog (`HostPageEvents.onDialog`): its kind as the engine names
 * it (`alert`, `confirm`, `prompt` or `beforeunload`), its message, the
 * address of the frame that raised it, a prompt's own filled-in answer, and
 * `ended`, which settles once the dialog is gone however it closed.
 */
export type HostPageDialog = {
  kind: string;
  message: string;
  url: string;
  text: string;
  ended: Promise<void>;
};

/** The core's answer to a page's dialog: OK (`accept`) or Cancel, and a prompt's answer. */
export type HostDialogAnswer = { accept: boolean; text?: string };

/** What a page may ask for that needs a yes (`HostPageEvents.onAsk`). */
export const HOST_ASK_KINDS = [
  "passkey",
  "platform",
  "camera",
  "microphone",
  "camera-microphone",
  "notifications",
  "clipboard",
] as const;
export type HostAskKind = (typeof HOST_ASK_KINDS)[number];

/**
 * One ask of a page: what, the asking document's origin (a frame's own),
 * and `ended`, which settles once the page's call it let run finished, or
 * the document or page that asked is gone.
 */
export type HostBrowserAsk = { kind: HostAskKind; url: string; ended: Promise<void> };

export type HostFileChooser = { target: number; multiple: boolean };

export type HostPickerKind = "print" | "color";

/**
 * A page the core let another page open: its events, the size it lays out
 * at (its opener's), and its handle once it exists.
 */
export type HostPopup = {
  events: HostPageEvents;
  viewport: HostBrowserViewport;
  opened: (page: HostBrowserPage) => void;
};

/** The size a page lays out at, in its own pixels at one per point. */
export type HostBrowserViewport = { width: number; height: number };

/**
 * Something a page asked of the browser that it refused on its own and
 * the core tells the crewmate: a certificate that did not verify, a site's
 * sign-in box (HTTP authentication), a request for a client certificate,
 * or a request for a passkey, which the host answers at once as not
 * allowed so the site offers its other ways (`url` is the asking
 * document's origin, a frame's own). None of them is ever answered, and
 * none goes to the person's own browser.
 */
export type HostBrowserRefusal =
  | { kind: "certificate"; url: string; code: string }
  | { kind: "sign-in-box"; url: string }
  | { kind: "client-certificate"; url: string }
  | { kind: "passkey"; url: string };

/**
 * Where a task browser's session sends every connection that is not to
 * this Mac's own loopback: its connection guard, and the sign-in the
 * session answers it with (`src/core/browser/connectionGuard.ts`).
 */
export type HostBrowserProxy = { host: string; port: number; username: string; password: string };

/**
 * What the core asks of a browser it opens (docs/task-browser.md). Policy
 * is the core's: `allow` decides every request its pages make before it
 * leaves, top level or not, and the host refuses whatever it says no to;
 * every connection to the internet goes through `proxy`. The events are
 * the first page's own doings the core reports to the crewmate.
 */
export type HostBrowserOpen = HostPageEvents & {
  /**
   * The size the first page lays out at: the check's own, or the room the
   * captain's maximized view gives it (docs/task-browser.md, "The view").
   */
  viewport: HostBrowserViewport;
  /**
   * `page` is the address of the document that asked, or of its page, as
   * the engine knows it: a page's own requests to a server on this computer
   * that its top-level move reached go through, and no other's
   * (docs/task-browser.md, "Where a page may go").
   */
  allow: (request: { url: string; topLevel: boolean; frame?: boolean; page?: string }) => boolean;
  /**
   * The headers the organization adds to a request to `url` before it
   * leaves (`browserRequestHeaders`, docs/task-browser.md, "An
   * organization's rules"), each replacing a header of the same name the
   * page set; none when absent.
   */
  headers?: (url: string) => readonly { name: string; value: string }[];
  proxy: HostBrowserProxy;
  onRefused: (refusal: HostBrowserRefusal) => void;
  /**
   * One of the browser's pages started a download (docs/task-browser.md,
   * "A download"): where the host saves it, or nothing to refuse it. The
   * host writes the file there and tells `done` once how it ended; a
   * download still running when the browser goes is cancelled.
   */
  onDownload: (offer: HostDownloadOffer) => HostDownloadTarget | undefined;
  /**
   * Open in this computer's kept profile for the engine that draws it
   * (docs/task-browser.md, "Signed-in sites") rather than in an empty
   * context of its own: the one store of site data that outlives a browser,
   * which every browser opened in it shares. Its `proxy` is then the kept
   * profile's own guard, the same for every browser in it.
   */
  kept?: true;
  /**
   * This computer's administrator turned off the built-in engine (the
   * managed policy key `disableBuiltInBrowserEngine`, docs/managed-policy.md):
   * the browser opens only in an installed Chrome or Edge, outside the kept
   * profile in a fresh profile of its own that goes when it closes, so the
   * organization's own policy for that browser applies to it. The host never
   * opens it in the built-in engine; it throws `HostEngineRefused` instead.
   */
  installedOnly?: true;
};

/**
 * No installed browser could open a browser the core asked for with
 * `installedOnly`: the last installed browser's typed reason, which browser
 * that was, and for `extension-missing` the force-listed extension that
 * never started.
 */
export class HostEngineRefused extends Error {
  constructor(
    readonly reason: HostChromeFallback,
    readonly browser?: InstalledBrowser,
    readonly extension?: string,
  ) {
    // i18n-exempt: a log line; the person reads the catalog words for its reason
    super(`No installed browser could open a task browser (${reason})`);
    this.name = "HostEngineRefused";
  }
}

/**
 * A computer's kept profiles, one per engine it has (docs/task-browser.md,
 * "Signed-in sites"): the core signs the captain out of sites there, a
 * browser in it open or not.
 */
export type HostKeptProfiles = {
  /**
   * In each kept profile, remove the cookies `pick` chooses from all it
   * holds, and clear the local storage, page databases and caches of each
   * of `origins`. A profile whose engine is not on this computer is left
   * alone.
   */
  forget: (
    pick: (cookies: readonly HostCookie[]) => HostCookie[],
    origins: readonly string[],
  ) => Promise<void>;
  /**
   * Empty each kept profile: every cookie and every origin's site data,
   * including those of sites never put on the list. No browser is open in
   * it when the core asks.
   */
  forgetAll: () => Promise<void>;
};

/**
 * A download a page started: the address it came from, the file name the
 * site suggested, and its size when the site said it (0 when unknown).
 */
export type HostDownloadOffer = { url: string; name: string; bytes: number };

export type HostDownloadTarget = {
  path: string;
  done: (outcome: HostDownloadOutcome) => void;
};

/** How a download ended, and the bytes the host had written by then. */
export type HostDownloadOutcome = {
  state: "completed" | "cancelled" | "interrupted";
  bytes: number;
};

/**
 * One task browser page, made by the host (docs/task-browser.md). Effects
 * only: it loads what it is told, reads its accessibility tree, sends real
 * input at a point, and photographs itself. It has its own empty site data,
 * no app bridge, and every permission refused; `close` destroys it and that
 * data.
 */
export type HostBrowserPage = {
  url: () => string;
  title: () => string;
  load: (url: string) => Promise<HostLoadOutcome>;
  /**
   * Back or forward in the page's own history; `no-history` when there is
   * nowhere to go, and the browser's `ERR_CACHE_MISS` when the page there
   * answered a form, which going to it again would send.
   */
  history: (direction: "back" | "forward") => Promise<HostLoadOutcome>;
  /** Load the page again; `FORM_RESEND`, without loading, when it answers a form that was sent. */
  reload: () => Promise<HostLoadOutcome>;
  /** Wait, bounded, for a load the page started on its own to finish. */
  settle: () => Promise<void>;
  nodes: () => Promise<BrowserNode[]>;
  /** Scroll an element into view and answer its box; null when it has none. */
  box: (target: number) => Promise<HostBrowserBox | null>;
  /** Give a file field these files, as a person's pick in a picker would. */
  setFiles: (target: number, paths: readonly string[]) => Promise<void>;
  /** A real left click at a point of the viewport. */
  click: (point: { x: number; y: number }) => Promise<void>;
  hover: (point: { x: number; y: number }) => Promise<void>;
  /** Drag between elements sharing the viewport; false when either is absent. */
  drag: (source: number, destination: number) => Promise<boolean>;
  /** Focus an element; `selectAll` selects what it holds, so typing replaces it. */
  focus: (target: number, options?: { selectAll?: boolean }) => Promise<void>;
  /** Text typed into whatever has focus, as a person's typing would arrive. */
  insertText: (text: string) => Promise<void>;
  press: (key: BrowserKey) => Promise<void>;
  scroll: (direction: "up" | "down" | "top" | "bottom") => Promise<void>;
  /**
   * Choose a list's option by its label or value: `chosen`, the option
   * labels when none matched, or `not-a-list` for an element that is not one.
   */
  choose: (
    target: number,
    option: string,
  ) => Promise<
    { kind: "chosen" } | { kind: "no-match"; options: string[] } | { kind: "not-a-list" }
  >;
  capture: (options: {
    fullPage: boolean;
    /** Photograph only this element; null when it has no visible box. */
    target?: number;
  }) => Promise<{ png: Uint8Array; width: number; height: number } | null>;
  /**
   * Pictures of the page while the captain watches it: one now, then one
   * each time it changes, until the answered stop is called. Watching sends
   * the page nothing.
   */
  watch: (onFrame: (frame: HostBrowserFrame) => void) => () => void;
  /**
   * The captain's own input while he has control (docs/task-browser.md,
   * "Taking control"): a pointer, a wheel or a key, sent to the page as it
   * came. The core decides whether it may; the host keeps none. With
   * `carry`, the captain's window is on another computer: the words a copy
   * or cut, or the page's own write, put on this computer's clipboard come
   * back as `copied` (docs/task-browser.md, "Copy"). `menu` says a right
   * click was left to the browser, which shows no menu of its own.
   */
  input: (
    input: HostBrowserInput,
    options?: { carry?: boolean },
  ) => Promise<HostBrowserInputAnswer>;
  /**
   * The captain holds the browser (docs/task-browser.md, "Copy"): from now
   * until `revokeAsks`, the page's copy commands run and a site of the page
   * may write the clipboard once the captain's input reached it, as a site's
   * copy button does in a person's browser. Until then, the page's guard
   * refuses both. The write grant is by site: in Chrome's kept profile it
   * covers that site in every browser of the profile until `revokeAsks`, and
   * the guard still refuses a write in a page this was not called on.
   */
  allowCopies: () => void;
  /**
   * Lay the page out at another size: its window, its viewport, every point
   * and picture from now on, and the pictures a watcher gets. The core
   * decides the size (docs/task-browser.md, "The view").
   */
  resize: (viewport: HostBrowserViewport) => Promise<void>;
  /** The browser's cookies, the same whichever of its pages answers. */
  cookies: HostBrowserCookies;
  /** The page's own local storage, read and written through this page alone. */
  storage: HostPageStorage;
  /**
   * The page's own session storage, read and written through this page
   * alone: no other page, even of the same browser, sees it. Its `clear`
   * empties the origin's session storage in this page only, when its top
   * document is on that origin.
   */
  session: HostPageStorage;
  /** The first page's close ends the browser: every page, its site data and its sign-in to the guard. */
  close: () => void;
  /**
   * Take back every permission the core let a site of this browser use
   * (`HostPageEvents.onAsk`): what the page asks for next is refused again
   * until the core answers yes once more.
   */
  revokeAsks: () => Promise<void>;
  /**
   * Bring the engine's own window of this page forward on the computer it
   * runs on, or put it away again (docs/task-browser.md, "A passkey in
   * Chrome"): only an engine that draws a passkey's prompt in a window of
   * its own has it. Absent on the built-in engine, whose page never shows
   * a passkey's prompt.
   */
  showWindow?: (shown: boolean) => Promise<void>;
  /**
   * Which engine draws it, on a browser's first page (docs/task-browser.md,
   * "Installed browser engines"). Absent on a second page, which is
   * always its opener's engine.
   */
  engine?: HostBrowserEngine;
};

/**
 * Why an installed engine could not be used for a task browser:
 * `debugging-off` when that browser's own managed policy sets
 * RemoteDebuggingAllowed to false, `extension-missing` when an extension its
 * policy force-installs did not start in time.
 */
export type HostChromeFallback =
  | "not-installed"
  | "too-old"
  | "would-not-start"
  | "debugging-off"
  | "extension-missing";
export type InstalledBrowser = "chrome" | "edge";

/**
 * The folder under the app's data where the desktop host makes each
 * browser's own installed browser profile under the organization's policy,
 * one `<browser>-<id>` folder per browser while it runs (docs/task-browser.md,
 * "Under the organization's policy"). The files command refuses it.
 */
export const FRESH_PROFILES_FOLDER = "task-browser-profiles";

/** The selected engine, or the built-in engine with the last typed refusal if any. */
export type HostBrowserEngine =
  | { kind: InstalledBrowser; version: string }
  | { kind: "built-in"; fallback?: HostChromeFallback };

/**
 * One cookie of a task browser's site data, as the browser holds it: what
 * a saved website sign-in is made of (docs/task-browser.md, "Saved
 * sign-ins"). `domain` is the browser's own (a leading dot for a cookie its
 * site shares with every name under it); `hostOnly` is a cookie for that
 * one name. A session cookie has no `expirationDate`.
 */
export type HostCookie = {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  expirationDate?: number;
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
};

/**
 * A task browser's cookies, which its pages share: read whole, written,
 * and removed. The core decides which belong to a site; the host keeps none.
 */
export type HostBrowserCookies = {
  all: () => Promise<HostCookie[]>;
  set: (cookies: readonly HostCookie[]) => Promise<void>;
  remove: (cookies: readonly HostCookie[]) => Promise<void>;
};

/**
 * One origin's local or session storage, as a page keeps it (`http://127.0.0.1:5173`,
 * its keys and values): what a saved website sign-in keeps beside its
 * cookies for a site that keeps its sign-in there (docs/task-browser.md,
 * "Signed-in sites").
 */
export type HostOriginStorage = { origin: string; items: [string, string][] };

/**
 * A page's local storage: only ever its top document's own, first-party
 * storage, never a frame's or another origin's, so a page is never given
 * another site's storage. `read` answers that origin and everything it
 * holds, or nothing when the page shows no web origin of its own (a blank
 * page); `write` sets items in it only while the page's top document is
 * on exactly that origin, and throws otherwise; `clear` empties an
 * origin's storage in the whole browser, a page on it or not. The core
 * decides which site an origin belongs to; the host keeps none.
 */
export type HostPageStorage = {
  read: () => Promise<HostOriginStorage | undefined>;
  write: (storage: HostOriginStorage) => Promise<void>;
  clear: (origin: string) => Promise<void>;
};

/** The captain's input as the host sends it to a page: the shared shape, less navigation, page picks and dialog answers. */
export type HostBrowserInput = Exclude<
  TaskBrowserInput,
  { kind: "go" } | { kind: "page" } | { kind: "open" } | { kind: "http" } | { kind: "dialog" }
>;

/** What the captain's input did that his view acts on (`HostBrowserPage.input`). */
export type HostBrowserInputAnswer = { copied?: string; menu?: true };

/** One picture of a watched page: a JPEG as base64, at the page's own size. */
export type HostBrowserFrame = { data: string; width: number; height: number };

/** The host's task browser: absent on a host with no browser engine. */
export type HostTaskBrowser = {
  open: (input: HostBrowserOpen) => Promise<HostBrowserPage>;
  /**
   * The captain's own pick of files for a page they hold, in the app's own
   * picker over the app's window: the files' paths, or none when they
   * cancelled. Absent on a computer with no window of the app's, which
   * runs work for another Mac.
   */
  chooseFiles?: (options: { multiple: boolean }) => Promise<string[]>;
  /** The kept profiles; absent on a host that keeps none, where no browser opens in one. */
  kept?: HostKeptProfiles;
};
