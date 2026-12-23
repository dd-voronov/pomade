// The clipboard behind an agent's page, in place of Infinitary's src/main/host/pageClipboard.ts (MIT, see
// ./LICENSE), which reads it through calls Electron 44 no longer has.

import { clipboard } from "electron";
import type { PageClipboard } from "./pageProtocol";

/**
 * This computer's own clipboard, as an agent's page pastes from it.
 *
 * `keep` never offers to put the clipboard back, so a carried copy
 * (`HostBrowserPage.input` with `carry`, for a person at another computer)
 * never empties it and reads the words the page put there instead.
 */
export const systemClipboard: PageClipboard = {
  readText: () => clipboard.readText(),
  keep: () => undefined,
  clear: () => clipboard.clear(),
  empty: async () => (await clipboard.read()).every((item) => item.types.length === 0),
};
