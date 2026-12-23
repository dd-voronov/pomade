// Copied from Infinitary (MIT, see ../LICENSE):
// src/shared/taskBrowser.ts at commit 205dcebba.
// Differs from the source:
//   - Words say Pomade, the user, the agent and this Mac.
//   - Without an installed Chrome, the organization's rules, saved starts, places on a page, a page from the project, a request card's labels and other computers.
//   - `browserDriverOf` takes whether the crewmate works in place of the source's task record.
//   - A stop by the app the crewmate works for (`app`); `keep` at Return control.
//   - `TASK_BROWSER_PASTE_MAX` is a number of its own: there is no connection frame to fit.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { z } from "zod";
import * as m from "./i18n/messages";

/**
 * The page's own size: every check's, and every view's while no maximized
 * view asks for its room (docs/task-browser.md, "The view").
 */
export const TASK_BROWSER_PAGE = { width: 1280, height: 800 } as const;

/** The smallest and largest size a maximized view may give the page. */
export const TASK_BROWSER_PAGE_MIN = { width: 320, height: 240 } as const;
export const TASK_BROWSER_PAGE_MAX = { width: 3840, height: 2400 } as const;

/**
 * The room the captain's maximized view gives the page, in the page's own
 * pixels: the page lays out at it while he watches maximized.
 */
export const taskBrowserSizeSchema = z.object({
  width: z.number().int().min(TASK_BROWSER_PAGE_MIN.width).max(TASK_BROWSER_PAGE_MAX.width),
  height: z.number().int().min(TASK_BROWSER_PAGE_MIN.height).max(TASK_BROWSER_PAGE_MAX.height),
});
export type TaskBrowserSize = z.infer<typeof taskBrowserSizeSchema>;

/**
 * Pages one task browser holds at once (docs/task-browser.md, "A second
 * page"): its own, and one a page opened - a sign-in or a bank's check.
 */
export const TASK_BROWSER_PAGES_MAX = 2;

/** What stopped a task's browser, as the captain reads it (docs/task-browser.md, "The view"). */
export const TASK_BROWSER_STOPS = ["captain", "crewmate", "app", "idle", "gone", "task-closed"] as const;
export type TaskBrowserStop = (typeof TASK_BROWSER_STOPS)[number];

/**
 * One task's browser as the captain reads it: open, with the site it shows
 * and what its crewmate did last, or stopped, with why and the page it was
 * on. Absent while the task never had one on this Mac.
 */
/**
 * Which browser a fact is about, as a card's attachment names it
 * (`LiveAttachment` in `./cards`): the run of this Mac's task browsers it
 * was open in, a new one each time the app starts, and which of the task's
 * browsers in that run it was. Optional on the wire, so a view on a newer
 * build still reads a home that sends neither.
 */
const browserIdentity = {
  session: z.string().optional(),
  generation: z.number().int().positive().optional(),
};

/**
 * Who holds an open browser besides its crewmate (docs/task-browser.md,
 * "Taking control"): `waiting` while the crewmate's request for the
 * captain's help stands, `taking` while the captain's Take control lets the
 * crewmate's current command finish, `captain` while the captain drives.
 * Absent, the browser is its crewmate's.
 */
export const TASK_BROWSER_CONTROLS = ["waiting", "taking", "captain"] as const;
export type TaskBrowserControl = (typeof TASK_BROWSER_CONTROLS)[number];

/**
 * The longest clipboard text a paste or a copy on the view carries, in UTF-16
 * units. A longer paste carries none, and the page pastes from this
 * computer's clipboard.
 */
export const TASK_BROWSER_PASTE_MAX = 8 * 1024 * 1024;

/** The longest reason, and next step, a crewmate's request for help carries. */
export const TASK_BROWSER_REQUEST_MAX = 200;

/**
 * A crewmate's request for the captain to take over its browser, as it
 * declared it on its card (docs/task-browser.md, "Asking for help"): why it
 * needs the captain, and what it will do once control comes back. The host
 * reads neither; it shows them.
 */
export const taskBrowserRequestSchema = z.object({
  reason: z.string().min(1).max(TASK_BROWSER_REQUEST_MAX),
  after: z.string().min(1).max(TASK_BROWSER_REQUEST_MAX),
  /**
   * The crewmate declared it asks the captain to sign in
   * (docs/task-browser.md, "Signed-in sites"): the captain's Take control opens the
   * site in the computer's kept profile. The host never guesses it.
   */
  signIn: z.literal(true).optional(),
});
export type TaskBrowserRequest = z.infer<typeof taskBrowserRequestSchema>;

/** The most signed-in sites one task is allowed at once: one per site it was granted or signed in to. */
export const SAVED_SIGN_INS_PER_TASK = 8;

/**
 * The signed-in site a request card may offer: its site, when the captain
 * signed in, and when a crewmate last said it did not sign its page in.
 */
export const offeredSignInSchema = z.object({
  site: z.string(),
  savedAt: z.number(),
  failedAt: z.number().optional(),
});
export type OfferedSignIn = z.infer<typeof offeredSignInSchema>;

/** One page of an open browser, as the page selector names it: its own site and title. */
export const taskBrowserPageSchema = z.object({ site: z.string(), title: z.string() });
export type TaskBrowserPage = z.infer<typeof taskBrowserPageSchema>;

/**
 * What a page may ask the captain for while holding its browser
 * (docs/task-browser.md, "A site's asks"): its camera, microphone or both,
 * its notifications or the clipboard's words.
 */
export const TASK_BROWSER_ASK_KINDS = [
  "camera",
  "microphone",
  "camera-microphone",
  "notifications",
  "clipboard",
] as const;
export type TaskBrowserAskKind = (typeof TASK_BROWSER_ASK_KINDS)[number];

/** The page's one ask waiting on the captain: its number, what it is and the site asking. */
export const taskBrowserAskSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(TASK_BROWSER_ASK_KINDS),
  site: z.string(),
});
export type TaskBrowserAsk = z.infer<typeof taskBrowserAskSchema>;

/**
 * The dialogs a page raises with `alert`, `confirm` or `prompt`
 * (docs/task-browser.md, "A page's dialog"): while the captain holds its
 * browser, one waits at a time for the captain's OK or Cancel.
 */
export const TASK_BROWSER_DIALOG_KINDS = ["alert", "confirm", "prompt"] as const;
export type TaskBrowserDialogKind = (typeof TASK_BROWSER_DIALOG_KINDS)[number];

/** The most of a dialog's message, or of a prompt's answer, that crosses to a view: one frame holds it. */
export const TASK_BROWSER_DIALOG_TEXT_MAX = 4_000;

/**
 * The page's one dialog waiting on the captain: its number, its kind, the
 * site of the frame that raised it, its message and, for a prompt, the
 * answer the page filled in.
 */
export const taskBrowserDialogSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(TASK_BROWSER_DIALOG_KINDS),
  site: z.string(),
  message: z.string().max(TASK_BROWSER_DIALOG_TEXT_MAX),
  text: z.string().max(TASK_BROWSER_DIALOG_TEXT_MAX).optional(),
});
export type TaskBrowserDialog = z.infer<typeof taskBrowserDialogSchema>;

/**
 * A passkey request the browser told the site no to while the captain held
 * it (docs/task-browser.md, "A site's asks"): it has none to offer.
 */
export const taskBrowserToldSchema = z.object({
  kind: z.literal("passkey"),
  site: z.string(),
});
export type TaskBrowserTold = z.infer<typeof taskBrowserToldSchema>;

/**
 * A page's move to another app the browser refused while the captain held
 * it (docs/task-browser.md, "Where a page may go"), by the page's site.
 */
export const taskBrowserToldAppSchema = z.object({ site: z.string() });
export type TaskBrowserToldApp = z.infer<typeof taskBrowserToldAppSchema>;

/** The captain's answer to a page's ask: let it once, or not now. */
export const TASK_BROWSER_ASK_ANSWERS = ["allow", "not-now"] as const;
export type TaskBrowserAskAnswer = (typeof TASK_BROWSER_ASK_ANSWERS)[number];

export const ALLOW_ONCE_LABEL = "Allow once";
export const NOT_NOW_LABEL = "Not now";
/** What the view says when the captain's answer could not reach the browser. */
export const ASK_FAILED_WORDS = "The page did not take that answer.";

const ASK_THINGS: Record<TaskBrowserAskKind, string> = {
  camera: "your camera",
  microphone: "your microphone",
  "camera-microphone": "your camera and microphone",
  notifications: "send you notifications",
  clipboard: "read your clipboard",
};

/** The line a page's ask shows beside the page, above its buttons. */
export function askWords(ask: Pick<TaskBrowserAsk, "kind" | "site">): string {
  const thing = ASK_THINGS[ask.kind];
  return ask.kind === "notifications" || ask.kind === "clipboard"
    ? `${ask.site} asks to ${thing}.`
    : `${ask.site} asks to use ${thing}.`;
}

/** The line a passkey request the browser said no to shows, while its site is on the page. */
export function toldWords(told: TaskBrowserTold): string {
  return `${told.site} asked for a passkey. This browser has no passkeys, so it told the site none is available. Look on the page for a password or a code.`;
}

/**
 * Why a page's own address is one its browser refuses
 * (docs/task-browser.md, "Where a page may go"): another server on the
 * browser's computer the task has not opened, an address on a private
 * network, or a website over plain http.
 */
export const TASK_BROWSER_BLOCKS = ["local", "private", "insecure"] as const;
export type TaskBrowserBlock = (typeof TASK_BROWSER_BLOCKS)[number];

export const taskBrowserFactSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("open"),
    /** The current page's host and port, as the address names them (`localhost:5173`). */
    site: z.string(),
    url: z.string(),
    title: z.string(),
    /**
     * Every page, in the order they opened, while it holds more than one
     * (a page opened a second); absent with one. `page` is the current
     * one's place, from 1, whose site, address and title the fact names.
     */
    pages: z.array(taskBrowserPageSchema).max(TASK_BROWSER_PAGES_MAX).optional(),
    page: z.number().int().min(1).max(TASK_BROWSER_PAGES_MAX).optional(),
    /** What the crewmate did last, in a few words; never what it typed. */
    did: z.string().optional(),
    /** Who holds it besides the crewmate; absent while it is the crewmate's. */
    control: z.enum(TASK_BROWSER_CONTROLS).optional(),
    request: taskBrowserRequestSchema.optional(),
    /** The captain has handed it back: it may hold what he signed in to, until it stops. */
    returned: z.literal(true).optional(),
    /**
     * The signed-in sites this browser may use (docs/task-browser.md,
     * "Signed-in sites"): one the captain let it use on its request card,
     * one whose rule lets tasks use it without asking, or one the captain
     * signed in to as he held it. Absent while it may use none.
     */
    saved: z.array(z.string()).min(1).max(SAVED_SIGN_INS_PER_TASK).optional(),
    /**
     * Its pages run in the computer's kept profile, where the captain's
     * sign-ins stay (docs/task-browser.md, "Signed-in sites"); absent while
     * they run in its own empty context.
     */
    kept: z.literal(true).optional(),
    /**
     * While the captain holds it in the kept profile, the captain's rule for
     * the page's site (docs/task-browser.md, "The rule"): the Return control
     * question starts from it. Absent while this computer lists no sign-in
     * for the site.
     */
    rule: z.enum(["ask", "automatic"]).optional(),
    /**
     * While the captain holds it in the kept profile, the wider site the
     * page's sign-in would be kept under when its cookies cover a name above
     * the page's (docs/task-browser.md, "The rule"): the Return control
     * question names it. Absent while that is the page's own site.
     */
    keepAs: z.string().min(1).optional(),
    /**
     * While the captain does not hold it, the signed-in site the computer it
     * runs on keeps for the page's site, which a request card offers;
     * absent when it keeps none the browser does not already use.
     */
    offer: offeredSignInSchema.optional(),
    /** While the captain holds it, what its page asks the captain now (docs/task-browser.md, "A site's asks"). */
    ask: taskBrowserAskSchema.optional(),
    /** While the captain holds it, the dialog its page waits on the captain to answer (docs/task-browser.md, "A page's dialog"). */
    dialog: taskBrowserDialogSchema.optional(),
    /** While the captain holds it, the passkey request it last told the site no to. */
    told: taskBrowserToldSchema.optional(),
    /** While the captain holds it, a move to another app it last refused, when no passkey was told since. */
    toldApp: taskBrowserToldAppSchema.optional(),
    /**
     * Nothing answers at the loopback address its page is on: a connection
     * to it was refused (docs/task-browser.md, "When nothing answers"). It
     * stays until that address answers again.
     */
    unanswered: z.literal(true).optional(),
    /**
     * The page is on an address its browser refuses, so it shows the
     * browser's own refusal (docs/task-browser.md, "A page on a refused
     * address"): another server on the browser's computer, a private
     * network, or a website over plain http. Read off the page's address as
     * it is now, so it goes once the page moves on.
     */
    blocked: z.enum(TASK_BROWSER_BLOCKS).optional(),
    /**
     * The page is Google's refusal of a sign-in in a browser built into an
     * app (docs/task-browser.md, "Google's sign-in"): the view says why. Read
     * off the page's address as it is now, so it goes once the page moves on.
     */
    googleRefused: z.literal(true).optional(),
    ...browserIdentity,
  }),
  z.object({
    state: z.literal("stopped"),
    site: z.string(),
    /** The page it was on: Open again starts there. */
    url: z.string(),
    stopped: z.enum(TASK_BROWSER_STOPS),
    at: z.number(),
    /**
     * It was open when the app quit, read again after the restart from
     * the page kept with its task (docs/task-browser.md, "After a
     * restart"); its `stopped` is then `gone`, which a reader without this
     * field shows.
     */
    quit: z.literal(true).optional(),
    ...browserIdentity,
  }),
]);
export type TaskBrowserFact = z.infer<typeof taskBrowserFactSchema>;

/** One picture of a task's page while the captain watches it: a JPEG, base64. */
export const taskBrowserFrameSchema = z.object({
  taskId: z.string().min(1).max(64),
  data: z.string().max(8_000_000),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type TaskBrowserFrame = z.infer<typeof taskBrowserFrameSchema>;

/**
 * The captain's own input to a task's page while he has control
 * (docs/task-browser.md, "Taking control"): a pointer at a point of the
 * page, a wheel, a key - the window's editing keys as their commands, paste
 * with the words on the captain's own clipboard - Back, Forward and
 * Reload, a page of the selector, or an address he typed in the view's
 * address field (docs/task-browser.md, "Typing an address"). Points are the page's own pixels, at
 * whatever size it has now. Nothing records any of it.
 */
const pagePoint = {
  x: z.number().min(0).max(TASK_BROWSER_PAGE_MAX.width),
  y: z.number().min(0).max(TASK_BROWSER_PAGE_MAX.height),
};
/** Alt 1, Control 2, Meta 4, Shift 8: the browser protocol's own bits. */
const modifiers = z.number().int().min(0).max(15);
export const taskBrowserInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pointer"),
    type: z.enum(["move", "down", "up"]),
    ...pagePoint,
    button: z.enum(["none", "left", "middle", "right"]),
    clickCount: z.number().int().min(0).max(3),
    modifiers,
  }),
  z.object({
    kind: z.literal("wheel"),
    ...pagePoint,
    deltaX: z.number().min(-10_000).max(10_000),
    deltaY: z.number().min(-10_000).max(10_000),
    modifiers,
  }),
  z.object({
    kind: z.literal("key"),
    type: z.enum(["down", "up"]),
    key: z.string().min(1).max(32),
    code: z.string().max(32),
    keyCode: z.number().int().min(0).max(255),
    text: z.string().max(4).optional(),
    modifiers,
    /** An editing command the key stands for in the window's own key system: select all, undo, paste. */
    command: z.enum(["selectAll", "undo", "redo", "cut", "copy", "paste"]).optional(),
    /**
     * With paste, the words on the clipboard of the computer whose window
     * the captain pressed it in, which need not be the page's own. Without
     * it, the page pastes from its own computer's clipboard.
     */
    clipboard: z.string().max(TASK_BROWSER_PASTE_MAX).optional(),
  }),
  z.object({ kind: z.literal("go"), go: z.enum(["back", "forward", "reload"]) }),
  /** The captain's pick in the page selector: the page his input and the crewmate's next look go to. */
  z.object({ kind: z.literal("page"), page: z.number().int().min(1).max(TASK_BROWSER_PAGES_MAX) }),
  /**
   * What the captain typed or pasted in the address field, as typed: the
   * page's computer reads it. It is bounded as a paste is.
   */
  z.object({ kind: z.literal("open"), url: z.string().min(1).max(TASK_BROWSER_PASTE_MAX) }),
  /**
   * The captain's Open over http on the line under the row
   * (docs/task-browser.md, "Open over http"): what they typed whose https did
   * not answer, or the plain-http address the page rests on. The page's
   * computer reads it again and allows its origin over http until Return
   * control or a stop.
   */
  z.object({ kind: z.literal("http"), url: z.string().min(1).max(TASK_BROWSER_PASTE_MAX) }),
  /**
   * The captain's OK (`accept`) or Cancel on the page's dialog numbered `id`
   * (docs/task-browser.md, "A page's dialog"); with OK on a prompt, `text` is
   * the answer the page gets.
   */
  z.object({
    kind: z.literal("dialog"),
    id: z.number().int().positive(),
    accept: z.boolean(),
    text: z.string().max(TASK_BROWSER_DIALOG_TEXT_MAX).optional(),
  }),
]);
export type TaskBrowserInput = z.infer<typeof taskBrowserInputSchema>;

/** Which browser the captain's Take control or Return control is about: the one his view shows. */
export const taskBrowserHandleSchema = z.object({
  session: z.string().min(1).max(64),
  generation: z.number().int().positive(),
});
export type TaskBrowserHandle = z.infer<typeof taskBrowserHandleSchema>;

/** What the captain's Stop browser or Open again answers: done, or why not in words. */
export const taskBrowserCommandResultSchema = z.union([
  z.object({ ok: z.literal(true), warning: z.string().optional() }),
  z.object({ ok: z.literal(false), text: z.string() }),
]);
export type TaskBrowserCommandResult = z.infer<typeof taskBrowserCommandResultSchema>;

/**
 * What the captain's input answers (docs/task-browser.md, "Copy"): done, with
 * `menu` when a right click was left to the browser, for the view to show
 * its own Copy, Paste and Select all; or why not in words.
 */
export const taskBrowserInputResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    menu: z.literal(true).optional(),
  }),
  /**
   * `http`: a typed address whose https did not answer, so the line may offer
   * Open over http for it (docs/task-browser.md, "Open over http").
   */
  z.object({ ok: z.literal(false), text: z.string(), http: z.literal(true).optional() }),
]);
export type TaskBrowserInputResult = z.infer<typeof taskBrowserInputResultSchema>;

/** The captain's pick in the view's own menu for a right click the page left to the browser. */
export const browserMenuPickSchema = z.enum(["copy", "paste", "select-all"]);
export type BrowserMenuPick = z.infer<typeof browserMenuPickSchema>;

/**
 * How the captain hands a browser back (docs/task-browser.md, "Signed-in
 * sites"): from the kept profile, `automatic` is the captain's rule for the site they
 * signed in to - true lets later tasks use it without asking, false asks
 * the captain each time - and `site` binds it to the displayed site.
 */
export const taskBrowserReturnSchema = z.object({
  site: z.string().optional(),
  automatic: z.boolean().optional(),
  /** Pomade: false, the sign-in serves this browser alone and never joins the list. */
  keep: z.boolean().optional(),
});
export type TaskBrowserReturn = z.infer<typeof taskBrowserReturnSchema>;

/**
 * One signed-in site a computer keeps, as Settings lists it: its site,
 * when the captain signed in, the entry's id, and its rule (`automatic`:
 * use it without asking). Nothing of the sign-in itself is in it.
 */
export const savedSignInSchema = z.object({
  site: z.string(),
  savedAt: z.number(),
  id: z.string().optional(),
  automatic: z.boolean().optional(),
});
export type SavedSignIn = z.infer<typeof savedSignInSchema>;

/**
 * The signed-in sites, for Settings: `available` is false where nothing
 * keeps them, and the list is then empty.
 */
export const savedSignInsViewSchema = z.object({
  available: z.boolean(),
  signIns: z.array(savedSignInSchema),
});
export type SavedSignInsView = z.infer<typeof savedSignInsViewSchema>;

/**
 * Who is using a task's open browser: its crewmate, nobody, or the captain -
 * paused for his help, his Take control finishing the crewmate's command,
 * or his control (docs/task-browser.md, "Taking control").
 */
export type TaskBrowserDriver = "crewmate" | "nobody" | TaskBrowserControl;

/**
 * The captain's hold comes first, read off the browser's own fact. Past it,
 * the crewmate drives while its turn runs (`working`), since only a turn uses
 * the browser; once the turn ends, nobody does and the browser stays as it
 * was left.
 */
export function browserDriverOf(working: boolean, fact?: TaskBrowserFact): TaskBrowserDriver {
  if (fact?.state === "open" && fact.control) return fact.control;
  return working ? "crewmate" : "nobody";
}

/** Who is driving, after the site on the record's line and a card's. */
export const DRIVER_WORDS: Record<TaskBrowserDriver, string> = {
  get crewmate() {
    return m.taskBrowserDriverCrewmate();
  },
  get nobody() {
    return m.taskBrowserDriverNobody();
  },
  get waiting() {
    return m.taskBrowserDriverWaiting();
  },
  get taking() {
    return m.taskBrowserDriverTaking();
  },
  get captain() {
    return m.taskBrowserDriverCaptain();
  },
};

/** Who is driving in the view's own row, which says more where the captain drives. */
export const VIEW_DRIVER_WORDS: Record<TaskBrowserDriver, string> = {
  get crewmate() {
    return m.taskBrowserDriverCrewmate();
  },
  get nobody() {
    return m.taskBrowserDriverNobody();
  },
  get waiting() {
    return m.taskBrowserDriverWaiting();
  },
  taking: "finishing the agent's current action…",
  get captain() {
    return m.taskBrowserDriverCaptain();
  },
};

export const TAKE_CONTROL_LABEL = "Take control";
export const RETURN_CONTROL_LABEL = "Return control";
export const RETURN_CONTROL_NOTICE =
  "Returning control lets the agent read and use this browser, including signed-in pages.";
/** The Electron partition that is a computer's kept profile (docs/task-browser.md, "Signed-in sites"). */
export const KEPT_PARTITION = "persist:task-browser-kept";
/** The return question's legend: the sign-in stays on the computer, and later tasks follow the rule picked. */
export function signInRuleLegend(site: string): string {
  return `Your ${site} sign-in stays on this Mac. Later tasks:`;
}
/** The rule that asks the captain on a card each time a task needs the site. */
export const ASK_EACH_TIME_LABEL = "Ask me each time";
/** The rule that lets later tasks use the site's sign-in without asking. */
export const USE_WITHOUT_ASKING_LABEL = "Use it without asking";
/** Settings' name for a site's rule. */
export const SIGN_IN_RULE_LABEL = "Later tasks";
export const AUTOMATIC_SIGN_IN_NOTICE =
  "A rule applies to tasks across all projects. Use it without asking never covers a payment or a final submission; Remove signs the site out.";
/** What the crewmate did last, as the row reads it once control came back. */
export const FRESH_LOOK_WORDS = "fresh look at the page";
/**
 * What a crewmate is told after a saved sign-in was used: how to say on
 * its next request card that the saved sign-in did not sign the page in.
 */
export const SAVED_SIGN_IN_FAILED_WORDS =
  "If the site still asks for a sign-in, the kept one has ended: ask the user again on a card to sign in, and say there that the kept sign-in did not work.";
/** What stopped it, in the record's Browser line. */
export const STOP_LINE_WORDS: Record<TaskBrowserStop, string> = {
  get captain() {
    return m.taskBrowserStoppedCaptain();
  },
  get crewmate() {
    return m.taskBrowserStoppedCrewmate();
  },
  app: "stopped by the app",
  get idle() {
    return m.taskBrowserStoppedIdle();
  },
  get gone() {
    return m.taskBrowserStoppedGone();
  },
  get "task-closed"() {
    return m.taskBrowserStoppedTaskClosed();
  },
};

/**
 * What a stopped browser leaves of the captain's sign-ins: what the
 * captain signed in to for a sign-in request stays in that computer's kept
 * profile ("Signed-in sites"); nothing else does.
 */
const STOPPED_KEPT_WORDS =
  "What you signed in to for a sign-in request stays; nothing else was kept.";

/** The view's sentence for a stopped browser, and the line under it. */
export const STOP_VIEW_WORDS: Record<TaskBrowserStop, { lead: string; detail: string }> = {
  captain: { lead: "You stopped this browser.", detail: STOPPED_KEPT_WORDS },
  crewmate: {
    lead: "The agent closed this browser.",
    detail: STOPPED_KEPT_WORDS,
  },
  app: {
    lead: "The app stopped this browser.",
    detail: STOPPED_KEPT_WORDS,
  },
  idle: {
    lead: "This browser stopped after 30 minutes unused.",
    detail: STOPPED_KEPT_WORDS,
  },
  gone: {
    lead: "This browser's page stopped working.",
    detail: STOPPED_KEPT_WORDS,
  },
  "task-closed": {
    lead: "This browser was stopped when the task closed.",
    detail: "Its pictures stay in the task's folder.",
  },
};

/** What stopped it, in the record's Browser line: the app's quit when it was open then. */
export function stopLineWords(fact: Extract<TaskBrowserFact, { state: "stopped" }>): string {
  return fact.quit ? m.taskBrowserStoppedQuit() : STOP_LINE_WORDS[fact.stopped];
}

/** The view's sentence for a stopped browser and the line under it, a quit's included. */
export function stopViewWords(fact: Extract<TaskBrowserFact, { state: "stopped" }>): {
  lead: string;
  detail: string;
} {
  return fact.quit
    ? { lead: m.cardBrowserQuitLead(), detail: STOPPED_KEPT_WORDS }
    : STOP_VIEW_WORDS[fact.stopped];
}

/**
 * The view's line while nothing answers at its page's address
 * (docs/task-browser.md, "When nothing answers"): its crewmate was asked to
 * start it again, or is working now and was not asked.
 */
export function unansweredWords(site: string, driver: TaskBrowserDriver): string {
  return driver === "crewmate"
    ? m.cardBrowserUnansweredWorking({ site })
    : m.cardBrowserUnansweredAsked({ site });
}

/**
 * The view's line while its page is on an address the browser refuses
 * (docs/task-browser.md, "A page on a refused address"): the page shows the
 * browser engine's own error, so the line says in the app's words what
 * was blocked and why, and while the captain holds a page a program on its
 * computer blocked, that returning control lets the crewmate open it.
 */
export function blockedWords(
  site: string,
  block: TaskBrowserBlock,
  driver: TaskBrowserDriver,
): string {
  switch (block) {
    case "local":
      return driver === "captain"
        ? m.cardBrowserBlockedLocalHeld({ site })
        : m.cardBrowserBlockedLocal({ site });
    case "private":
      return m.cardBrowserBlockedPrivate({ site });
    case "insecure":
      return driver === "captain"
        ? m.cardBrowserBlockedInsecureHeld({ site })
        : m.cardBrowserBlockedInsecure({ site });
  }
}

/**
 * The view's line while its page is Google's refusal of a sign-in in a
 * browser built into an app (docs/task-browser.md, "Google's sign-in"): why, and what
 * is left to do.
 */
export function googleRefusedWords(driver: TaskBrowserDriver): string {
  return driver === "captain" ? m.cardBrowserGoogleRefusedHeld() : m.cardBrowserGoogleRefused();
}

/**
 * The address Open over http offers while the captain holds a page that
 * rests on a website over plain http (docs/task-browser.md, "Open over
 * http"): none when the page is anywhere else.
 */
export function heldHttpOffer(fact: TaskBrowserFact | null | undefined): string | undefined {
  return fact?.state === "open" && fact.blocked === "insecure"
    ? fact.url
    : undefined;
}

/**
 * Whether a page's own address is a website over plain http, which the
 * view's address field marks Not secure (docs/task-browser.md, "Open over
 * http"): any http address but one on the page's own computer's loopback,
 * which a browser treats as secure.
 */
export function notSecureAddress(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "[::1]") return false;
  return !/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * Whether a page's address is the https form of a typed address's site,
 * where that address's failed https load lands, often after the answer
 * saying why it did not open: those words, and any Open over http offer,
 * stay there, and go once the page moves on, over http included.
 */
export function onTypedHttps(typed: string, url: string): boolean {
  try {
    const written = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`;
    const page = new URL(url);
    return page.protocol === "https:" && new URL(written).hostname === page.hostname;
  } catch {
    return false;
  }
}

/**
 * The line under the view's row when an address the captain typed did not
 * open (docs/task-browser.md, "Typing an address"): words that are not a web
 * address, or the host alone of one the browser does not open, never the rest
 * of the address, which may carry a sign-in's code.
 */
export function addressRefusalWords(refusal: {
  kind: "words" | "private" | "listener";
  host?: string | undefined;
}): string {
  if (refusal.kind === "words" || !refusal.host) return m.cardBrowserAddressWords();
  switch (refusal.kind) {
    case "private":
      return m.cardBrowserAddressPrivate({ site: refusal.host });
    case "listener":
      return m.cardBrowserAddressListener({ site: refusal.host });
  }
}

/** Whether Open again is offered: never once the task has closed. */
export function canOpenAgain(fact: TaskBrowserFact): boolean {
  return fact.state === "stopped" && fact.stopped !== "task-closed";
}

/** The foot line's caption: what this browser holds of the captain's own. */
export const SIGN_IN_CAPTION = "temporary · none of your sign-ins";
/** The caption while the captain drives: what returning control shares. */
export const CAPTAIN_CAPTION = "temporary · returning control shares this page";
/** The caption once he handed it back: what it holds of his, and for how long. */
export const RETURNED_CAPTION = "temporary · keeps what you signed in to until it stops";
/** The caption while the captain holds it in the kept profile: what they sign in to stays. */
export function keptCaptainCaption(): string {
  return `what you sign in to here stays on this Mac`;
}
/** The caption once handed back from the kept profile with no site listed: what they signed in to stays. */
export function keptReturnedCaption(): string {
  return `what you signed in to here stays on this Mac`;
}
/** The caption while it may use signed-in sites: which, and the computer that keeps them. */
export function savedCaption(sites: readonly string[]): string {
  const named =
    sites.length > 1 ? `${sites.slice(0, -1).join(", ")} and ${sites.at(-1)}` : (sites[0] ?? "");
  return `signed in on ${named} · kept on this Mac`;
}

/**
 * The foot line's caption for an open browser (docs/task-browser.md, "The
 * view"): what it holds of the captain's own. The captain's control comes
 * first, then a saved sign-in in use, then the kept profile, where what the
 * captain signed in to stays, then a page the captain handed back.
 */
export function signInCaption(
  fact: Extract<TaskBrowserFact, { state: "open" }>,
  captain: boolean,
): string {
  if (captain) return fact.kept ? keptCaptainCaption() : CAPTAIN_CAPTION;
  if (fact.saved?.length) return savedCaption(fact.saved);
  if (fact.kept) return keptReturnedCaption();
  return fact.returned ? RETURNED_CAPTION : SIGN_IN_CAPTION;
}
export const OPEN_AGAIN_LABEL = "Open again";
