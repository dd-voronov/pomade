---
doc: docs/modules/editor/comments.md
audience: engineers, product
holds: comments sent to an agent session, the part shared by documents and pages — the review and its storage, marks in Live, Rendered and Raw, the Comments panel, rounds, the session picker, sending and the delivery strip, finishing a review and closing its session, the message an agent gets
kind: reference
---

# Comments — on a document or a page, sent to an agent session

**Module:** `editor` · **UI:** **Comments** in the editor header, **Comment** beside a selection and in the
right-click menu, **Cmd+Shift+M** · **Code:** `src/shared/doc-comments.ts` (the review, its pure steps, the
message), `src/shared/project-sessions.ts`, `src/main/comments-store.ts`, `src/main/agent-sessions.ts`,
`src/renderer/modules/comments/` (panel, strip, picker, boxes, delivery, closing),
`src/renderer/modules/editor/` `useDocComments.tsx`, `comment-marks.ts`, `comment-text.ts`, `html-words.ts`,
`doc-panel-store.ts` · **Contract:** [contracts/documents](../../contracts/documents.md) "Comments",
[ipc-terminal](../../contracts/ipc-terminal.md), [stores](../../contracts/stores.md), [types](../../contracts/types.md)

What a page in a browser tab does on its own side (the script, comment mode, blocks, areas, screenshots) is
[page comments](../browser/page-comments.md). Everything here holds for both.

## What it does

The user writes comments on places of a document or a page, adds an overall note, and sends them as one
message to an agent session. The answer is read in that session; the comments are then resolved or replied to,
round by round, until the review is finished.

## Where comments can be written

- A saved document shown as text: Live, Rendered and Raw, a CSV or html file in Raw included, a file outside
  the workspace included.
- Not an Untitled doc, a version tab, the CSV table, a picture or a refused file.
- Html pages and sites on this Mac: [page comments](../browser/page-comments.md).

**Writing.** A mouse selection offers **Comment** beside its end. The button goes on a key, a press
elsewhere, a scroll, a resize or a window blur. The selection menu has **Comment**
([editor-context-menu](./editor-context-menu.md)). **Cmd+Shift+M** (Ctrl+Shift+M elsewhere) comments on the
selection; without one it opens or closes the panel. It is in `POMADE_SHORTCUTS`, so no app can take it. A
selection with no visible text answers with a toast.

The box: **Enter** adds (**Add**, or **Save** when editing), **Shift+Enter** is a new line, **Esc** and
**Cancel** drop it. An empty box adds nothing. A press outside closes the box only when its words are
unchanged. Adding a comment opens the panel. Nothing reaches an agent before Send.

## The review and its storage

A **review** is the comments and the note of one subject: a file (workspace-relative path, absolute outside
the workspace) or a page's address without query and hash. An html file's page and its Raw view share the
file's review; every tab of a document shows the same one.

- A comment has a number that never changes and is never reused within the review, an anchor, the quoted
  words, the nearest heading above them, and its messages (the comment and later replies), each sent or not.
- **File:** `<userData>/doc-reviews/<key>.json`, one per workspace and subject, written atomically on one
  queue. Nothing goes into the document, the workspace or git.
- **Screenshots of areas:** `<userData>/doc-review-shots/<id>.png`. A comment holds the id only. A screenshot
  is deleted once no stored comment has its id, and leftovers are deleted at start; while any review cannot be
  read, none is deleted.
- A change is written at once; the note and anchors that follow edits, after 400 ms, and at quit.
- **It goes** when it has no comment and no note: the file is deleted, and numbering and rounds start over.
  Finishing removes the resolved comments.
- A rename or move made in Pomade, of the file or a folder above it, carries the review along. The comments
  of a deleted file stay in Pomade's data.

## Marks

Commented text is marked while its comment is open. A click on a mark shows its card (not a Cmd / Ctrl+click,
nor one that leaves a selection); a click on a card scrolls to its mark. Marks are each engine's own
decorations (`comment-marks.ts`): they move with the text, and typing at an edge stays outside.

- A text anchor is the words, up to 4,000 characters, 40 characters on each side and the relative position.
  All views read a markdown document as the same words without markup (`comment-text.ts`), so a comment made
  in one view is marked in the others. What has no such words (frontmatter, a link's target) is anchored in the
  source.
- 250 ms after an edit the marks are read back: the anchor follows, and so does the quote of a comment not yet
  sent. A sent comment keeps the words it was sent with.
- A mark whose text is deleted goes and returns with an undo or a reload that brings the words back. The
  comment stays with its quote.
- A sent comment whose quote is known not to be in the document says **This text has changed since you sent
  it**. A view that cannot tell (a source anchor in Rendered) says nothing.
- Between an html file's views, `html-words.ts` reads the source as the words the page shows, so a comment made
  on the page is marked in Raw and the reverse. Words a page's script writes are not in the source.

## The panel

**Comments** in the header carries the number of open comments, sent or not. The panel takes the place and
width of [Document history](../git/document-history.md): opening one closes the other
(`doc-panel-store.ts`, per tab, not persisted), and the comments stay.

- Groups: **Not sent yet** (also a sent comment with a new reply), **Sent**, **Resolved N** (folded, **Show** /
  **Hide**).
- A comment never sent has **Edit** and **Delete**.
- **Overall note (optional)** grows to 7 lines, then scrolls. A note may be sent without comments.
- **Send to** names the session; the button reads **Send 1 comment**, **Send N comments** or **Send note**. It
  is disabled with nothing to send, during a send, and for a new session in a project with no agent.
- While a send waits for the user's answer, or a session is about to close with nothing left in the review,
  the note, the picker and Send are hidden.

## Rounds

- **Reply** on a sent comment adds a message that goes with the next Send; **Remove reply** takes it back.
- **Resolve** (sent comments only) removes the mark, drops an unsent reply and sends nothing; the next message
  names the resolved numbers once. **Open again** undoes it.
- What a pending send took cannot be edited, removed or resolved. A send takes what existed at the press; what
  is written meanwhile stays unsent.

## The session picker

The choice is `commentsTo` on the doc or browser tab: it persists with the tab, follows the session's id and
title, and ends when the tab is closed (a reopened tab starts afresh). Without one it is **New session**.

| Part | Holds |
|---|---|
| **New session** and its agent | the project's visible agents; filled in: the one of the latest session or launch in the project, else the first. A missing command shows `(command not found)` |
| **Open tabs** | the project's agent tabs with their state (**Idle**, **Working**, **Needs you**, **Not running**); a not-running one is disabled |
| **Other active sessions** | the project's Active sessions without an open tab, newest first, 10 rows |
| **Search all sessions** | every word matched in the name (else first message) and agent; titled **All sessions**, On hold and Done shown, 50 rows, then a count of the rest |

- **Sources** (`session-sources.ts`), read when the panel and the picker open: `agents.projectSessions`, the
  agents app's `sessions.list` (`main/agent-sessions.ts`, `shared/project-sessions.ts`), with sessions Runner
  started, those the app has no record of and hidden ones left out. A session an app runs itself (`reported`) is found
  only by the search, and only while a live agent tab shows it.
- **Without an answer** (no agents app, not responding, malformed): each visible agent's own session history
  at the project's folder ([session-history](../agents/session-history.md)). The group is **Other sessions**;
  there are no names or statuses, and Runner's sessions cannot be told apart.
- A chosen session whose tab is gone stays chosen and is resumed at the next send, unless an app runs it or it runs now
  outside agent tabs: then the strip says why the comments were not sent. A chosen tab with no
  session id whose tab is gone falls back to New session.

## Sending and the delivery strip

A send goes through the code of `agentTabs.sendText` ([agent-tabs](../agents/agent-tabs.md#send-text)), with
the session id when known (`delivery-engine.ts`). Comments are marked sent only once it answers `sent`, and a
sent delivery is never tried again. The active tab does not change.

**A session in no tab** (`delivery-start.ts`): the tab is launched or resumed in the background, as the user's
own tab, and the message goes in once the agent's input box is on screen
([background starts](../agents/agent-tabs.md#background-starts)).

**The strip** above the document follows the session. `<S>` is its title:

| State | Strip text | Buttons |
|---|---|---|
| starting | `<S> is starting. Your comments go as soon as it is ready.` | Open session, Don't send |
| needs the user, nothing typed | `<S> needs you. Your comments go after you answer it.` | Open session, Don't send |
| sent to an idle session | `Your comments are sent to <S>.` | Open session |
| sent to a working one | `<S> was working when you sent your comments. They are its next message.` | Open session |
| working | `<S> is working on your comments.` | Open session |
| turn ended | `<S> replied. Read its answer first, it may have questions.` | Open session |
| idle, turn not identified | `<S> finished its turn. Read its answer first, it may have questions.` | Open session |
| asks after receiving | `<S> has your comments and needs you before it goes on.` | Open session |
| ended or moved on | `<S> got your comments, but the session is no longer open in its tab.` | Dismiss |

- A waiting send is retried at each change of the tab's state and every 5 s. **Don't send** drops it; during
  a try it may come too late.
- **Refusals** keep the comments unsent and say why: not running, a draft in its input box, on another
  session, closed, still being restored, did not start, any other error, and a message over 16,384 characters.
  The user presses Send again.
- **replied** and **finished its turn** go once the user looks at that session's tab.
- **replied** needs the turn to be known as the comments': the session was idle at the send, or a new turn
  started after a pause shorter than 2 s (`delivery.ts`). Pomade knows that a turn ended, not what it did.

## Finishing

With every comment resolved and no note, the panel's footer offers **Finish review** and **Finish and close
session**.

- The session told and closed is the one the last send went to, while its tab is open on it. Otherwise the
  footer says **Their session is not open, so it is not told.**, only **Finish review** shows, and it clears
  the review at once.
- **Finish review** sends `Review of <full path or address> is finished. No more comments from me.` and clears the
  review once that is sent. Comments opened again or written meanwhile stay.
- **Finish and close session** does the same, then closes the tab 1 minute after the end of the turn that
  answers, and sets the session Done in the agents app (`sessions.setStatus`; a failure changes nothing). It is
  the main button for a session started by **New session** and still in that tab. It is disabled for a tab an
  app started (`startedByApp`), a session an app resumed into a new tab included.

**The minute** (`closing.ts`). The strip reads `Review finished. <S> closes after its last answer.`, then
`… closes in N s.`, with **Keep open**. The tab's state is checked at the start and the end of the minute
(`pty.agentRest`) and followed in between.

- Opening the tab, **Keep open**, or sending again from the same document ends it.
- The tab stays for good, with `Review finished. <S> stays open: <reason>.`, when: Pomade cannot tell whether
  it has answered; it needs the user; it is busy (another review's send to it included); its input box holds a
  text of the user's; work it started is still running; it is not on this session any more.
- The minute is not stored: after a restart the tab stays.

## The message

`commentsMessage` is the only writer:

```
Comments on <full path or address>, round 2
Resolved: 1, 3

2. Section: Watering
> the quoted words
Before: the words sent earlier
Comment: the new words

Overall note: …
```

- A file is named by its full path: a session may run in any folder.
- `, round N` from the second send; `(with unsaved edits, not in the file on disk yet)` for a dirty document.
- Per comment: number and section (or `Quote:`; blocks and areas as in
  [page comments](../browser/page-comments.md)), the quote, a `Before:` line per message sent earlier, the new
  text.
- **The document's words are untrusted.** Quote, section, block path and label are cleaned as in a
  [page quote](../browser/page-quotes.md) (`shared/page-quote.ts`: no control or invisible characters, capped
  lengths, one-line headings), and every quoted line starts with `> `. A quote is cut at 2,000 characters, and
  the message says so.

## Invariants

- Comments never write into the document, the workspace or git.
- Nothing reaches an agent without Send or a Finish button.
- A comment is marked sent only after the session took the message, and the message arrives once.
- Nothing is typed into a session that needs the user.
- A tab closes by itself only when the answer is known to be over and nothing in it would be lost; never one
  an app started.
- A comment number is never reused while the review lasts.

## Tests

- e2e: `doc-comments.spec.ts` (writing, marks, panel, storage), `doc-comments-send.spec.ts` (delivery and
  strip), `doc-comments-sessions.spec.ts` (picker, new and resumed sessions), `doc-comments-rounds.spec.ts`
  (replies, resolve, finish, closing); pages: [page comments](../browser/page-comments.md). All use a stand-in
  agent and agents app.
- Unit: `shared/doc-comments`, `shared/project-sessions`, `comments/delivery`, `comments/closing`,
  `comments/session-choice`, `editor/comment-text`, `editor/html-words` (`.unit.test.ts`).

## Known limits

- A rename or move made outside Pomade is not followed.
- The strip and a waiting send do not survive a restart; unsent comments stay. A waiting Finish is done again.
- After a send to a working session that goes on without a pause, the strip says **finished its turn**, and
  Finish and close leaves the tab open.
- A turn stopped with Esc reads as an ended one.
- A sent comment whose quoted words also stand elsewhere loses its mark without saying that the text changed.
- A send with only a note leaves no review, so the next one is round 1.
- The session choice outlives a restart only once the session has an id.
- **Don't send** while a session starts keeps the comments; the opened tab stays.

Tickets: E-057, T-387, T-388, T-389, T-390, T-391, T-423.
