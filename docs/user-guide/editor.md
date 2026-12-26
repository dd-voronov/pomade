---
doc: docs/user-guide/editor.md
audience: users
holds: how to edit documents in Pomade — opening, the Live, Rendered, Raw and Table views (and an html file's page), markdown, CSV tables, pictures (the picture tab, zoom, copying, the popup over a document), the Properties panel, links, find, spellcheck, colors, saving, files that change on disk, recovery of unsaved edits, comments sent to an agent, shortcuts
kind: reference
---

# The editor

A document tab edits one file. Markdown opens in a formatted view that still keeps your text exactly as you
typed it; every other text file opens as plain, highlighted source; a CSV opens as a table, an html file as its page (see the [browser guide](./browser.md)) and a picture as a picture ([Pictures](#pictures)). Pomade never
saves for you: you press **Cmd+S** (below), and until then your edits are held safely, even through a crash.

## Open a document

- **File tree**: click a file. A `.csv` opens as its table, an `.html` / `.htm` file as its page and a picture as a picture; right-click ▸ **Open raw** / **Open rendered** opens a file in its other view (see [Files](./files.md)). With *Single click opens a preview tab* on (Settings ▸ General ▸ Tabs) a
  single click opens an italic preview tab that the next click replaces; it stays once you click into it or
  edit it.
- **New document**: the **+** in the tab strip ▸ **New doc**. It starts empty as **Untitled**, behaves as
  markdown, and asks for a name when you save.
- **From a terminal**: Cmd+click a file path in terminal output. A trailing `:12` opens the file at that line (an html file or an SVG then opens as text, since a line is a place in its text).
- **Go to path…**: the box in the file tree accepts a path, including one outside your workspace.
- **From a link in a document**: Cmd+click (see [Links](#links)).
- **From an app**: an app can open a file for you (a note it just created, for example). The tab comes
  forward ready to type into: the caret sits at the start of the document's first line (in the source view,
  the line after the properties block) and you need not click first. A file that is already open keeps your
  caret where it was.

A file over 2 MB, or one that contains binary data (a HEIC photo, say), does not open for editing. The tab explains why and offers
**Reveal in Finder**; **Save** stays disabled (its tooltip reads "File is not supported: editing is not
available"), so a refused file is never overwritten.

Each document tab remembers where you were reading. Reopen it, restart Pomade or come back to the tab and it
appears already scrolled to the same place.

## The views

The header button on the right shows the view you are in: **Live**, **Rendered**, **Table** or **Raw**.
Click it to switch between **Raw** and the document's formatted view. Code and plain-text files have only Raw
and no button. An html file's page has no editor header: its **Rendered** button, at the right of the browser
bar, switches to Raw; in Raw the header's **Raw** button switches back to the page.

| View | What you get | Best for |
|---|---|---|
| **Live** (markdown default) | headings, bold, lists, quotes and links look formatted; the file changes only where you type | everyday writing and notes you want left untouched |
| **Rendered** (markdown) | a fully formatted editor; saving an edited document rewrites its text in Pomade's standard style (tables re-padded, `_em_` becomes `*em*`, blank lines normalized) | people who prefer a word-processor feel and do not mind reformatting |
| **Raw** (every file) | the plain text with line numbers and syntax colors | code, YAML, anything you want to see character by character |
| **Table** (`.csv`) | an editable grid | spreadsheets of text |
| **Rendered** (`.html`, `.htm`) | the file as a web page, in Pomade's browser with its own bar (the header button is then the bar's **Rendered** button); see the [browser guide](./browser.md) | previewing a page you are writing |

Switching views never edits the file and never marks it unsaved. Your caret stays on the same paragraph and
the part of the page you were reading stays in view.

**Choose the default view.** Settings ▸ General ▸ Editor:

- **Editing markdown**: *Keep formatting* (the default) makes the formatted view **Live**; *Adjust formatting*
  makes it **Rendered**.
- **New markdown opens as**: *Rich* (the formatted view that "Editing markdown" picks — Live or Rendered) or *Raw*.

These apply when a document opens; documents already open keep their view. To change one document, use its
**⋯** menu: **Rich view: Live** / **Rich view: Rendered** switches this document's formatted view, and
**New md opens: Rich/Raw** mirrors the second setting.

If a markdown file cannot be shown as Rendered, it shows as Raw, silently: the button reads **Raw**. Clicking
it then keeps the file in Raw, and a note under the button says "Can't show this file rendered"; the next
click, key or scroll takes the note away. The check looks at the text you have, not only the saved file:
unsaved edits, and unsaved edits recovered after a crash, count.

## Write markdown

In **Live** and **Rendered**, markers disappear: you see a heading, not `##`. In Live the hidden markers cannot
be placed inside, so Backspace removes letters, not asterisks; delete the last letter of a bold word and the
bold goes with it.

- **Bold and italic** (Live, Rendered): Cmd+B, Cmd+I. With the caret inside bold or italic text the command
  removes it. In Live, bold and italic use the markers your document already uses (`__x__` if the file uses
  underscores, `**x**` otherwise).
- **Task lists**: type `- ` then `[` to get `- [ ] `. Press Backspace or Escape right away to keep just `- [`.
  Click a checkbox in Live or Rendered to tick it; exactly one character changes in the file.
- **Line breaks** (Rendered): Enter starts a new paragraph, Shift+Enter a soft line break.
- **Em-dash**: typing `--` and then a space, Tab or Enter turns the two hyphens into `—`. Backspace straight
  after restores them. It never happens inside code. Turn it off in Settings ▸ General ▸ Editor:
  **Replace -- with — while typing**.
- **Auto-closing pairs** (Raw): typing `(`, `[`, `{`, `<`, `"`, `'` or a backtick adds the closing half; typing
  the closing half steps over it. With text selected, typing an opener wraps the selection; `*` and `_` wrap
  too (press again to stack `**`). Not in `.csv`.
- **Images** show in the text in Live and Rendered; paste a screenshot to add one ([Pictures and files in a document](#pictures-and-files-in-a-document)). Obsidian
  `![[embeds]]` show as link-styled text.

Pomade also shows `[[wikilinks]]` as links in every view.

## Properties (YAML frontmatter)

A markdown file that starts with a `---` block shows it as **Properties** above the text (in Live and
Rendered; in Raw you see the YAML). Each key is a row:

- Click a value to edit it; **Enter** or clicking away saves it into the document, **Esc** cancels. Nothing
  reaches the disk until you press Cmd+S.
- Types are recognized by the value: text, numbers, dates (a calendar icon opens a date picker; typing is free,
  with a gentle `Use YYYY-MM-DD` hint), checkboxes for true/false, and chips for lists (`tags` are tinted).
  Click a chip to edit it, hover and click **×** to remove it.
- A text or number value such as `status` offers the values other documents use for the same key, those of the same folder
  first. Type to filter, or enter a new one. Keys whose values differ everywhere, like `title`, offer none.
- **+ Add property** adds a row. The key box suggests keys you already use in your other markdown files, and
  list values suggest values you used before. Use ↑ ↓, Enter, Esc.
- **×** on a row removes it; removing the last row removes the whole block. Drag a row to reorder it.
- A nested value shows as YAML with **edit in Raw**: it opens a small editor; **Save** (or Cmd+Enter) checks the
  YAML first and refuses invalid text.
- A file without frontmatter shows no panel; choose **⋯ ▸ Add properties** to create one.
- Click the **▾ Properties · N** header to collapse the panel; the choice is remembered per project.
- If the YAML is broken, the panel shows **raw frontmatter** and leaves it untouched; fix it in Raw.

Only the key you touch is rewritten. Comments, order and spacing elsewhere in the block stay as they were.

## CSV tables

A `.csv` file opens as its **Table**. Click **Table** to switch to **Raw**, and **Raw** to come back.

- Click a cell to edit it. **Enter** saves, **Tab** / **Shift+Tab** saves and moves to the next or previous
  cell, **Esc** cancels. The header row is edited in Raw.
- Right-click a column header: **Insert column left**, **Insert column right**, **Delete column**. Right-click a
  row number: **Insert row above**, **Insert row below**, **Delete row**.
- **Cmd+Z** and **Cmd+Shift+Z** undo and redo cell and row/column edits. **Cmd+F** finds cells.
- Only the cells you edit change in the file; quoting, spacing and line endings elsewhere are kept.
- If the file cannot be read as a table (an open quote, no data rows) it stays in Raw with a note.

## Pictures

A PNG, JPEG, GIF, WebP, SVG, AVIF, BMP or ICO file opens as a **picture** in its own tab: from the file tree, a terminal link, a link in a document or **Go to path…**. An animated GIF moves. A format Pomade cannot draw (HEIC, say) shows
the **Binary file** note with **Reveal in Finder**; a file that is not the picture its name says shows **This picture can’t be shown**. Pomade never changes a picture you look at.

The header shows the name, the type, then `1600 × 900 · 240 KB`, the zoom (**Fit** or a percentage), for an SVG the **Rendered** / **Raw** button, **History**, **⋯** and **×**. The picture is centred; a checkerboard shows through its transparent parts.

- **Zoom.** The picture opens fitted to the tab, never enlarged. A double click, or the zoom button, switches between **Fit** and **100%**. Pinch on the trackpad, or press **Cmd+Plus**, **Cmd+Minus** and **Cmd+0** (fit): the picture zooms, not Pomade's window.
  Zoom goes from 5% to 1600%. A picture larger than the tab scrolls. **⋯** has **Zoom in**, **Zoom out**, **Fit** and **100%** too.
- **Next and previous.** **Left** and **Right** open the other pictures of the same folder in the same tab, in the file tree's order and round the ends; what the tree hides is skipped. An SVG with unsaved edits stays in its tab and the next picture opens in a new one.
- **Copy.** Right-click ▸ **Copy image** (or **Cmd+C**) puts the picture on the clipboard; **Copy path** copies its path; **Reveal in Finder** shows the file.
- **An SVG** opens as its picture. **Rendered** switches to its text (**Raw**), where you can edit it; back in the picture your unsaved edits show before you save, and **Save** appears while there are some. In the file tree, right-click ▸ **Open raw** opens the text directly. An SVG's scripts never run.
- **History.** **History** (**Cmd+Shift+H**) lists the earlier versions of a picture, its commits and the versions Pomade kept, and each opens as a picture; see [Git](./git.md#document-history).
- **When the file changes on disk** — an agent overwrote the picture — the old picture stays and the note **This file changed on disk outside Pomade.** asks: **Reload** shows the new one and keeps your zoom and place, **Dismiss** keeps the old one until the file changes again.

### Pictures and files in a document

Take a screenshot, click into a markdown document and press **Cmd+V**. Pomade saves the picture next to the document and shows it in the text. It works in **Live**, **Rendered** and **Raw** (Raw shows the link's text).

- **Other ways in.** Drop files into the document, or copy a file in the file tree and paste it, or drag it from there. A file that is already in the workspace is linked where it is; any other is copied. Settings ▸ General ▸ Editor ▸ **Save files added to documents** says where to.
- **Pictures** are as wide as the text at most and never enlarged. Click one to see it large over the window; **Esc**, or a click beside it, takes you back to the same place. **Cmd+click** opens it in a tab. In the window it zooms and copies as in a tab.
- **Other files** (a PDF, a video) show as a grey block with the name and size. Click it to open the file, or to **Reveal in Finder** what Pomade cannot open.
- **In the middle of a sentence** or in a table a picture is a small chip, `🖼 chart.png`; click it to see the picture. A picture on the web is a chip too.
- **From a link to a block.** Click a link to a file and choose **Show as block**. Right-click a picture or block ▸ **Show as link** for the way back.
- **Moving and deleting.** Move the document in Pomade and its pictures come along. Delete it and Pomade asks whether to delete them too. A picture another document uses always stays.
- **`Moved: found in …`** beside a chip: the file is in another folder, for instance because an agent moved the document. **Move** brings it here, **Copy** leaves the original in place, **Update link** points the link to it, **↗** opens it.
- **`Not found`**: click the chip to correct the link.

An app can open the same window on its own pictures (a card's attachments, say). When there are several, **Left** and **Right** step through them, round the ends, and **Esc** gives the keyboard back to the app.

## Links

Every kind of link works the same way: markdown links `[text](path)`, `[[wikilinks]]`, web addresses and file
paths written as plain text or in backticks.

- Hold **Cmd** and the links under the pointer get an underline; **Cmd+click** opens one, in Raw, Live and
  Rendered.
- In **Live** and **Rendered**, a plain click on a link puts the caret there and shows a small box with the
  link's target and **Open**. In Live you can edit the target and press **Enter**; in Rendered it is read-only.
  Keep typing, click elsewhere or press **Esc** and the box goes away. Raw is the source view: there a plain
  click only moves the caret. A single word that happens to name a file (`README`) opens only with
  **Cmd+click**; a plain click on it just moves the caret.
- A relative path is looked up from the document's folder, then the project folder, then the workspace
  folder, then by its end anywhere in the workspace — the same for a markdown link and a plain path.
- File paths (`src/app.ts`, `./notes.md`, `~/Documents/x.md`, with an optional `:20` line) open the file in a
  tab. A folder is shown in **Files**, never as a tab. A path with `*` (`docs/*/notes.md`) shows the folder
  before the first `*` (`docs/`).
- If the file isn't there, a short note says so where you clicked — "No file at notes/plan.md" (or "No
  folder at …") — and goes away with your next click or key. Under **Cmd** such a link has a muted dashed
  underline.
- A plain web address (`https://…`, `www.…`) or e-mail address is a link in Rendered too, and saving leaves it
  exactly as you typed it.
- `http` and `https` links open where Settings ▸ General ▸ Browser ▸ **Web links open in** says: a new browser tab
  in Pomade (the default) or your Mac's default browser. **Cmd+Shift+click** opens the link in the other one.
  `mailto:` and other kinds of address do nothing.
- A link to an `.html` / `.htm` file opens it as its page; with a `:line` it opens as text at that line.
- If a `[[wikilink]]` name matches several files, a menu lists them ("3 files named “notes”"); pick one.
- A file outside the current project opens with an orange triangle on its tab and header; a file outside your
  workspace with a red one. Hover it for the reason. Folders added to the project scope (**Add to project
  scope**, see the file tree) count as part of the project: no triangle for their files.

## Find

**Cmd+F** (or the right-click item **Find & replace** on selected text) opens find at the top of the document,
prefilled with the first line of your selection.

- **Raw and Live**: the standard search bar with a replace field. **Enter** goes to the next match,
  **Shift+Enter** the previous, **Esc** closes. **F3** also steps.
- **Rendered and Table**: a find bar with **Aa** (match case), **↑** / **↓**, and a count such as `2 of 5`.
  It notes "Replace is available in raw mode." Switch to Raw or Live to replace.

Stepping to a match brings it into view: a match off screen is centered, one already on screen stays put.

## Spelling

Misspelled words get a red squiggle in Raw (markdown and `.txt` files), Live and Rendered. Right-click the word
for up to five suggestions, then **Add "word" to dictionary**. Spelling comes from macOS, so your system
dictionaries and languages apply. Code files are not checked. A document that has only just opened may
show its squiggles after the first edit.

## Colors

In **Raw**, a small swatch appears before every color code (`#1a2b3c`, `#fff`, `#1a2b3c80`, `rgb(…)`, `hsl(…)`).
Click it to open the picker: drag in the color area, move the hue slider, and the alpha slider when the code has
one. **Apply** (or Enter) rewrites the code in its own style (hex stays hex, case and spacing kept) as one undo
step; **Cancel**, **Esc** or a click outside changes nothing.

## Fonts

Settings ▸ General ▸ Editor ▸ **Editor font (raw)** sets the font of the Raw view's prose, including proportional
choices. Code blocks, inline code, tables and frontmatter stay monospace. **Terminal font** (Terminal group)
sets terminals and agent panes.

## Right-click menu

Right-click in the document. With text selected: **Cut**, **Copy**, **Paste**, **Find & replace**, **Comment**,
**New agent chat**. With nothing selected: **Duplicate file**, **Copy file to…**, **New agent chat with this file in
context**, **Copy path**, **Copy full path**. The agent submenu starts the agent you pick with the file
(and your selection typed in, not sent). Right-click the file name in the header for the second menu.
Misspelled words add suggestions at the top.

## The header

The file name sits on the left; **click it** to show the file's path instead (all headers change together): from the project folder, or
`<folder>/…` for a file in a folder added to the project scope; the full `~` path for a file outside the project.
Next to it: a dot while there are unsaved changes, a triangle when the file lives outside this project or the
workspace, a badge with the file type (`Markdown`, `CSV`, `TypeScript`, …) and a chain link for a symbolic link.
On the right: the view button, **Comments**, **History**, **Save**, **⋯**, **×**.

**⋯ Document actions**: **Close saved docs** (closes only tabs without unsaved changes), **Close all docs**,
**New md opens: …**, **Rich view: …**, **Add properties**.

## Save

- **Cmd+S** or the **Save** button writes the file. The button reads **Saved** and is disabled when nothing
  needs saving.
- A new **Untitled** document opens **Save new document**: type a name such as `notes.md` (relative to the
  project), press Enter. If the name exists Pomade asks **File already exists** with **Overwrite** or
  **Cancel**. The extension decides the document's kind: `.md` stays markdown, `.csv` gains the table, `.txt` is
  plain text.
- Line endings and a final newline are kept as they were.
- Save a file outside your workspace for the first time in a tab and Pomade asks **Save outside your
  workspace?** (**Save anyway** or **Cancel**).
- A failed save shows `Could not save <name>: …` and the document stays unsaved.

**Closing** a document with unsaved changes asks **Unsaved changes**: **Save**, **Discard** or **Cancel**
(Cancel also stops a close-all). Quitting with unsaved documents asks **Unsaved documents**: **Save all docs**,
**Discard all changes** or **Cancel**; a document that needs an answer (a new Untitled one, a file changed on
disk) is named and the quit stops.

## When the file changes on disk

Another program, an agent or git may change a file you have open. Pomade never overwrites either version
silently and never reloads on its own.

- **No unsaved edits**: a note **This file changed on disk outside Pomade.** with **Reload** and **Dismiss**. Dismiss keeps what you see and stays quiet until the file changes again.
- **A picture or an html page**: the same note, and the picture or the page stays as it was until you press **Reload**; Reload keeps your place. A page also asks when a stylesheet or data file it uses changes. Coming back to the tab shows the note, never a silent reload.
- **With unsaved edits**: an amber banner **File changed since your edits.** with **Compare**. Compare opens a
  tab with the disk version on the left and your version, still editable, on the right. Copy over what you
  want, then:
  - **Keep mine**: your text stays; the next Save writes it over the disk version.
  - **Use disk version**: your text is replaced by the file; your edits are kept as a discarded draft.
- **File deleted or moved**: **This file no longer exists on disk (moved or deleted). Saving will recreate it.**
- **Saving over a changed file** asks **File changed on disk** with **Cancel**, **Reload instead** (drops your
  edits, no write) or **Overwrite**.

Edits made inside Pomade (saving, renaming, moving a file, restoring a version) never trigger these.

## Recovery of unsaved edits

Unsaved edits are copied aside about two seconds after you stop typing, outside your project and git. If
Pomade crashes, is force-quit or restarts, the tab reopens with your edits in place, unsaved, under
**Recovered unsaved edits from 14:32.**:

- **Compare**: see the saved file next to your edits.
- **Discard**: go back to the saved file; your edits are kept as a discarded draft.
- **Dismiss**: hide the note and keep working.

An Untitled document comes back too. If the file changed on disk meanwhile, you get the amber banner instead.

**Discarded drafts** (from a close, a quit, a Discard, **Use disk version**, or discarding changes in the Git panel)
are kept for 7 days. Find them in the document's **Document history** panel, where you can compare and restore them.

## Document history

**History** in the header (**Cmd+Shift+H**) opens Document history. It lists earlier versions of the document: unsaved edits, discarded
drafts, versions Pomade kept, commits. Open one in its own tab, compare, restore. See
[Document history](./git.md#document-history). **Cmd+Shift+G** shows a quick peek of what changed since the
last save or commit.

## Comments

Comment on the places of a document, send the comments to an agent as one message, and go on in rounds until
you are done. Comments work in Live, Rendered and Raw, not in a CSV table, a picture, an Untitled document or a
version tab. For html pages and sites on this Mac see the [browser guide](./browser.md).

### Write a comment

1. Select text and click **Comment** beside it, choose **Comment** in the right-click menu, or press
   **Cmd+Shift+M**.
2. Type in **Your comment** and press **Enter** (**Shift+Enter** is a new line). **Esc** or **Cancel** drops it.

The text stays marked. Click a mark to find its comment, or a comment to find its text. **Comments** in the
header opens the panel and shows how many comments are open; it takes the place of **History**. Before sending,
a comment has **Edit** and **Delete**. Nothing is written into your file.

### Send them to an agent

1. Add an **Overall note (optional)** if you like. A note can also go alone (**Send note**).
2. Under **Send to**, pick the session:
   - **New session**, with the agent beside it;
   - one of the **Open tabs**;
   - one of the **Other active sessions** (the 10 newest), or find any with **Search all sessions**.
     Without the Agents app the group is **Other sessions**, from the agents' own history.
     A session that an app runs itself is not offered: answer it on that app's page.
3. Press **Send N comments**. You stay in your document; a new or closed session opens in a tab behind.

The strip above the document says what happens:

- **… is starting**, **… is working on your comments**: wait, or **Open session**.
- **… needs you. Your comments go after you answer it.**: answer in the session and they go by themselves.
  **Don't send** calls it off.
- **… replied** (or **finished its turn**): read the answer with **Open session**; it may hold questions.
- **… were not sent** or another reason: your comments are kept. Fix what it says and send again.

### Answer in rounds

- **Reply** adds words to a sent comment; they go with the next Send (**Remove reply** takes them back).
- **Resolve** closes a comment. **Show** beside **Resolved** lists them; **Open again** brings one back.
- **This text has changed since you sent it** means the quoted words are no longer there as you sent them.

The agent gets the file's full path, each comment's number, section, quoted text and your words, and the note.
Later rounds also name what you resolved.

### Finish

When every comment is resolved, choose:

- **Finish review**: tells the session there are no more comments and clears them.
- **Finish and close session**: the same, then the session's tab closes 1 minute after its answer. **Keep
  open**, or opening the tab, stops it. The tab also stays, and the strip says why, when the agent is busy,
  needs you, has text of yours in its input, or Pomade cannot tell whether it answered. With the Agents app the
  session is marked Done; you can resume it. Not available for a session an app started.

If the session is no longer open, it is not told and **Finish review** just clears the comments.

Comments survive closing the tab and restarting Pomade, and follow a rename or move made in Pomade (not one
made in Finder or by another program). A message over 16,384 characters is not sent (the strip says so);
a quote over 2,000 characters is cut.

## Shortcuts

| Keys | Does |
|---|---|
| Cmd+S | save the document |
| Cmd+F | find in the document |
| Cmd+Shift+H | open or close Document history |
| Cmd+Shift+M | comment on the selection; without one, open or close Comments |
| Cmd+Shift+G | quick peek of what changed |
| Cmd+click | open the link under the pointer; open a picture in a tab |
| Left, Right | previous, next picture of the folder (in a picture tab) |
| Cmd+Plus, Cmd+Minus, Cmd+0 | zoom a picture in, out, to fit |
| Cmd+C | copy the picture on screen |
| Cmd+B, Cmd+I | bold, italic (Live, Rendered) |
| Cmd+Z, Cmd+Shift+Z | undo, redo (a CSV table has its own stack) |
| Enter, Shift+Enter | new paragraph, soft line break (Rendered); next, previous match (find) |
| Tab, Shift+Tab | indent, outdent (Raw, lists); next, previous cell (CSV) |
| Esc | cancel a cell edit, a field, a popover or the find bar; close a menu or the picture popup |
| Cmd+W | close the tab (asks if it has unsaved changes) |
| Cmd+Shift+T | reopen the last closed tab |
| Cmd+Alt+1 … 6, 0 | heading levels, paragraph (Rendered) |
| Cmd+Alt+7, 8 | numbered list, bullet list (Rendered) |
| Cmd+E | inline code (Rendered) |
| Cmd+Alt+C | code block (Rendered) |
| Cmd+Alt+X | strikethrough (Rendered) |

In Raw, Cmd+B is not an editor command: it collapses the Projects panel, as everywhere else.

## If something looks wrong

- *The button says Raw on a markdown file.* The text could not be shown as Rendered, or the default is Raw.
  Click the button to switch; if it says "Can't show this file rendered", the text stays in Raw.
- *No squiggles in a freshly opened file.* They appear once you edit.
- *A swatch or picker is missing.* They exist only in Raw.
- *Cmd+click does nothing.* The pointer must be over a link. A word that only looks like a file name (no folder
  in it) is a link only when such a file exists.
- *Find in Rendered misses a word.* Rendered finds within formatting runs only; a match across bold and plain
  text is missed. Use Raw or Live.
