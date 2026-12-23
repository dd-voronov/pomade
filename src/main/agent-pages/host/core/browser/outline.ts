// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/outline.ts at commit 205dcebba.
// Only the BrowserNode type.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/** One accessibility node, as the host reads it off the page. */
export type BrowserNode = {
  id: string;
  role: string;
  name: string;
  value?: string;
  ignored: boolean;
  childIds: readonly string[];
  /** The page element behind the node, which the host can act on; absent for a virtual node. */
  target?: number;
  /** The node's states: checked, disabled, expanded, selected, level, url, focused... */
  properties: Readonly<Record<string, string | number | boolean>>;
  /**
   * Whether the page's window shows the element now: absent when the host
   * could not tell, as for an element the page does not lay out.
   */
  onScreen?: boolean;
  /** Where the page's window shows the element, in the page's own pixels from the window's top left. */
  box?: { x: number; y: number; width: number; height: number };
  /**
   * For a frame whose document the host read (its children): that
   * document's address, which its line names the site of.
   */
  frameUrl?: string;
};
