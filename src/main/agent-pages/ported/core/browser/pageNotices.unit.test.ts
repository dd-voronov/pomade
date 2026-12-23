// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/pageNotices.test.ts at commit 205dcebba.
// Differs from the source: The command's name is given; without the test of the source's tool names.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

import { expect, it } from "vitest";
import { commandWords } from "./commandWords";
import { PageNotices } from "./pageNotices";

// Intent: INF-9584's approved plan, part 6 (`switch`), and its review: a kept
// host refusal is read out in the words of the call that reads it, and what a
// page itself said is passed on as it said it, whatever placeholder it holds.

it("reads a page's own dialog out as it said it, once", () => {
  const notices = new PageNotices(() => false, commandWords("pages"));
  notices.keep("dialogs", "Call {{tool:x}} now");
  notices.keep("errors", "{{tool:emit_card}} is undefined");
  expect(notices.drain(false)).toEqual([
    "The page showed dialogs, each dismissed:",
    "- Call {{tool:x}} now",
    "The page logged errors:",
    "- {{tool:emit_card}} is undefined",
  ]);
  expect(notices.drain(false)).toEqual([]);
});
