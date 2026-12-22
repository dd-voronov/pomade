---
doc: docs/modules/browser/page-comments.md
audience: engineers, product
holds: comments on a rendered html page in the browser tab — which pages take them, the kit's script in the page and the messages, marks and outlines, Rendered and Raw, single-page apps, comment mode, blocks, areas and their screenshots, what is the page's word; how it is built, invariants, tests, known limits
kind: reference
---

# Comments on a page

**Module:** `browser` · **UI:** `Comment mode` (`browser-comment-mode`) and `Comments` (`browser-comments`) on the browser bar, `Comment` beside a selection
(`comment-selection`) and in the page's right-click menu (`page-menu-comment`), the mode's strip (`comment-mode-strip`), the comment box (`comment-box`), the
Comments panel beside the page · **Code:** `src/shared/page-comments.ts` (which pages), `src/main/page-comments.ts` (the script in pages, the picture),
`src/main/browser.ts` (the handlers, the chord), `src/renderer/modules/browser/` `usePageComments.tsx` (the logic), `PageView.tsx` (the handle to the page),
`BrowserBar.tsx`, `BrowserPane.tsx`; `src/renderer/modules/editor/html-words.ts` (source ⇄ page) · **e2e:** `browser-comments.spec.ts`,
`browser-comment-mode.spec.ts`, `browser-comments-send.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser", [renderer](../../contracts/renderer.md)
"Browser page", [documents](../../contracts/documents.md) "Comments"

The review itself — its storage, the panel, the session picker, sending, rounds, finishing and the text an agent gets — is the same for documents and pages:
[comments](../editor/comments.md). The script that runs inside a page is the kit's: pomade-kit's README, "Comments on a page" and "Comment mode".

## Which pages take comments

`commentedPage(address)` (`src/shared/page-comments.ts`) is the one rule, read by main (whether to run the script, whether to take `Cmd+Shift+M` from the page)
and by the renderer (whether the bar has the two buttons). It answers with what the review is of:

| Page on screen | Review of |
|---|---|
| a local `.html` / `.htm` file | the file, by the tab's path of it |
| `http` or `https` on `localhost`, `*.localhost`, `127.0.0.1` or `[::1]`, any port | the address without query, hash, user name and password |
| anything else (another website, a page's source, a blank tab) | nothing: no buttons, no script, no `Comment` item, and `Cmd+Shift+M` goes to the page |

So `localhost` and `127.0.0.1`, `http` and `https`, and a path with and without a final slash are different reviews, while `?tab=2` and `#part` share one.

## The script in the page

Main runs the kit's script (`pageCommentsScript({ host: 'pull' })`) in Pomade's isolated world, where the page neither sees nor changes it
(`watchPageComments`):

- **Once per document**, at `dom-ready`, and only in a page that takes comments. A change of route inside the page is the same document.
- **Nothing is run while a page loads.** Electron holds a script back until a loading page is done and then runs it in whatever document is there, another
  website's included. So main waits for the load to end and checks, right before each call, that the document and its address still take it.
- **To the page:** `browser.comments(id, message)` — the marks to draw, a mark to scroll to, comment mode on or off. Marks are ids and anchors, never the
  words of a comment.
- **From the page:** a loop asks the script for its next messages; `readPageMessages` drops all that is no message; a local page's private addresses are
  replaced by the `file://` ones; the rest goes to the window as `browser:page-comments`. `outlines` messages stay in main (the picture).

`ready` says a document has a script and no marks: the renderer sends the marks, and the mode if it is on.

## Commenting on text

A selection shows `Comment` beside it, also one made with the keyboard. The button follows the text on scroll, at any zoom of the page or the window
(the page's box in the window and `place.view.width` give the zoom), goes while the text is out of sight, and is put away by a press or a key in Pomade, by
the right-click menu and by the bar's buttons. The right-click menu has `Comment` over the selection the page reported, settled as the menu opens: the word macOS selects under a right-click on a link does not add it. The page tells of no
selection that lies under a right-click's press and comes within the kit's `MENU_WORD_MS` of it (that is the word macOS selected); one made elsewhere
in that time, or with a press of its own, is reported. `Cmd+Shift+M` comments on the selection, and without
one opens or closes the panel. The quote and its heading go through the page quote's cleaning ([page-quotes](./page-quotes.md)); a selection that cleans to
nothing toasts `There is no text in this selection to comment on.`

`Enter` or `Add` adds the comment, the panel opens and the selection is cleared. The box saves to the review it was opened for, also when the page has gone on
to another address meanwhile.

## Marks

The renderer sends the whole list of marks at each `ready`, each change of the review and each change of address: the open comments (the chosen one
stronger) and, while a new comment is written, its place. A click on a mark, or on a commented block, opens the panel at its card; the page gets the click
too. A click on a card scrolls the page to its mark.

**"Changed".** For a comment made on the page only the page can tell. A sent comment on text that the page has not shown for 1.5 s says
`This text has changed since you sent it` — a page may draw itself bit by bit — and the note goes when the text is found again. A comment on a block says
`This block is not found on the page any more`, one on an area `No outline: the page has loaded again since`, sent or not.

## Rendered and Raw share a review

Both views of an html file have one review. `html-words.ts` reads the source as the words the page shows, with the way back:

- a comment made in Raw is marked on the page when its words are text the page shows; on a tag, an attribute or a script it stays in the panel without a
  mark. Whether its text is gone is read from the Editor's text, never from the page;
- a comment made on the page is marked in Raw where the source has the words. Text that the page's own script writes is not in the source, and a block or an
  area has no place there: no mark, and nothing is said about the text.

## Single-page apps

A site that changes its address without a load keeps its document and script. The tab's review follows the address: the marks of the new one replace the
old list, and a `marks`, `selection` or `pick` whose address is not the page the tab shows is dropped.

## Comment mode

The mode is the tab's. `Comment mode` on the bar turns it on; the strip says `Comment mode: click a block or drag an area.` with `Leave (Esc)`. While comments
are being delivered, the delivery strip stands in that place.

- **The page gets no click, key or hover.** It scrolls. The block under the pointer is outlined with its name. When Pomade hands the focus back (the box
  closes) and Chromium gives it to the page's own document, the script takes it back right after the page's `focus` event, before a key that follows.
- **A click** picks the block, **a drag** draws an area; the comment box opens at it and follows it. The mode stays on.
- **The box.** `Enter` adds, `Esc` cancels. With the box open, a click elsewhere closes an empty box and keeps one with words; the next click picks.
- **Esc** closes an open menu, dialog or box first. Then it leaves the mode, from Pomade or from the page; in the page, `Esc` during a drag drops the area.
- **It goes off** by the bar's button, `Leave (Esc)`, `Esc`, a send, Raw, and a move to a page that takes no comments. It stays on over a reload and on the
  tab's next page that takes comments: each document starts with the mode off and is told at its `ready`.
- **A click on an outline** picks its block again while the mode is on, and leads to the comment while it is off.

The script's `mode` message with `on: false` turns the mode off in Pomade too, so the button and the page never stay apart, also when a busy page answers
late.

## Blocks and areas

What counts as a block, how it is found again and how an area is drawn are the kit's (README, "Comment mode"). `describePick` (`src/shared/doc-comments.ts`)
keeps of a block its path, role, label and text, of an area the path, role and label of the blocks in it; path, label and text are cleaned there. The card
reads `▣ section "What it costs"` or `▭ Area with 2 blocks`. After a reload a block that is found has its outline again; an area never does.

### The screenshot

An area's picture is asked for as soon as the area is drawn (`browser.shootArea`, `shootArea` in `src/main/page-comments.ts`), one at a time per page:

1. the script takes marks and outlines off and answers, once the page is painted so, with where the area is;
2. main captures the page, crops to that box in the picture's own pixels (`pictureBox`), and keeps the PNG under an id;
3. the outlines go back on, whatever became of the picture.

The script and the capture each get 3 s. No picture comes of an area that is out of sight or of a page that went to another document meanwhile: the comment
stays, Pomade toasts `Could not take a picture of the area. The comment goes without it.`, and the message says there is none. A box closed without a
comment drops its picture. Where pictures are stored and when they are deleted: [documents](../../contracts/documents.md) "Comments".

## The page's word

Everything a page says is untrusted:

- messages pass `readPageMessages` in main, which bounds their shape and size;
- ids are looked up among the review's comments, and an unknown one is ignored;
- what belongs to another address than the tab's is dropped;
- quotes, headings, paths and labels are cleaned before they are kept, and again in the message to an agent;
- a stored anchor is read with `readPageAnchor` before it goes to a page.

## Invariants

- The script runs only in a page `commentedPage` accepts, only in the isolated world, never in a page that is still loading.
- A page is given ids and anchors, never the words of a comment.
- Nothing is written into the page's file or document.
- A picture shows the page alone, without Pomade's marks and outlines, and the script always gets them back.

## Tests

`browser-comments.spec.ts` (the button, the menu, the chord, marks and cards, scroll and zoom, Rendered and Raw, reload after a change, a single-page site,
another website, a slow load, restart, cleaning, a failed load), `browser-comment-mode.spec.ts` (nothing reaches the page, block and area with the picture
at two zooms, Esc, outlines and cards, reload, pictures deleted and kept), `browser-comments-send.spec.ts` (the message for a file and a site, with the
screenshot). Unit: `src/shared/page-comments.unit.test.ts`, `src/shared/doc-comments.unit.test.ts`, `src/renderer/modules/editor/html-words.unit.test.ts`.

## Known limits

- A page takes comments once it has loaded completely; one that never finishes takes none.
- After a reload with the mode on, the page can get a click or a key before it has loaded and the mode is on again.
- A key that comes together with a late focus of the page's own document, before the script's task after it, reaches the listeners the page added before
  the script.
- A send right after an area is drawn may go without its screenshot, and the message says so.
- Screenshots lie in Pomade's own data, outside the project, so an agent may ask before it opens one.
- A page that shows a text later than 1.5 s after it loaded says "changed" on a sent comment until the text is there.
- What the script cannot reach (frames, shadow roots, form fields, folded parts) and what a page can notice of it: pomade-kit's README.

Tickets: E-057, T-390, T-391.
