// Copied from Infinitary (MIT, see ../LICENSE):
// src/shared/taskBrowser.ts at commit 205dcebba.
// Only what the engine names. The source derives TaskBrowserInput from a zod schema; here the type is
// written out, so its limits (points, lengths) are checked by whoever lets an input in.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/** The largest message between two computers (the source's src/shared/connection.ts). */
const CONNECTION_MAX_FRAME_BYTES = 64 * 1024 * 1024;

/**
 * The longest clipboard text a paste or a copy on the view carries, in UTF-16
 * units: at most six bytes each in a request, so it fits one connection frame
 * to or from a computer that runs work. A longer paste carries none, and the
 * page pastes from its own computer's clipboard; a longer copy stays on the
 * page's computer.
 */
export const TASK_BROWSER_PASTE_MAX = Math.floor(CONNECTION_MAX_FRAME_BYTES / 8);

/** The Electron partition that is a computer's kept profile for the built-in engine (docs/task-browser.md, "Signed-in sites"). */
export const KEPT_PARTITION = "persist:task-browser-kept";

/**
 * The captain's own input to a task's page while he has control
 * (docs/task-browser.md, "Taking control"): a pointer at a point of the
 * page, a wheel, a key - the window's editing keys as their commands, paste
 * with the words on the captain's own clipboard - Back, Forward and
 * Reload, a page of the selector, or an address he typed in the view's
 * address field (docs/task-browser.md, "Typing an address"). Points are the page's own pixels, at
 * whatever size it has now. Nothing records any of it.
 */
export type TaskBrowserInput =
  | {
      kind: "pointer";
      type: "move" | "down" | "up";
      x: number;
      y: number;
      button: "none" | "left" | "middle" | "right";
      clickCount: number;
      /** Alt 1, Control 2, Meta 4, Shift 8: the browser protocol's own bits. */
      modifiers: number;
    }
  | { kind: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
  | {
      kind: "key";
      type: "down" | "up";
      key: string;
      code: string;
      keyCode: number;
      text?: string;
      modifiers: number;
      /** An editing command the key stands for in the window's own key system: select all, undo, paste. */
      command?: "selectAll" | "undo" | "redo" | "cut" | "copy" | "paste";
      /**
       * With paste, the words on the clipboard of the computer whose window
       * the captain pressed it in, which need not be the page's own. Without
       * it, the page pastes from its own computer's clipboard.
       */
      clipboard?: string;
    }
  | { kind: "go"; go: "back" | "forward" | "reload" }
  /** The captain's pick in the page selector: the page his input and the crewmate's next look go to. */
  | { kind: "page"; page: number }
  /** What the captain typed or pasted in the address field, as typed. */
  | { kind: "open"; url: string }
  /** The captain's Open over http (docs/task-browser.md, "Open over http"). */
  | { kind: "http"; url: string }
  /** The captain's OK (`accept`) or Cancel on the page's dialog numbered `id`. */
  | { kind: "dialog"; id: number; accept: boolean; text?: string };
