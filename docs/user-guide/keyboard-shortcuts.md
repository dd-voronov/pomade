---
doc: docs/user-guide/keyboard-shortcuts.md
audience: users
holds: every keyboard shortcut in Pomade, grouped by where it works
kind: reference
---

# Keyboard shortcuts

On macOS. Where a key says Cmd, Ctrl works on other platforms. Esc closes any open menu, popover or
dialog.

## Anywhere

| Keys | What it does |
|---|---|
| Cmd+, | Open Settings |
| Cmd+T | New terminal tab, right of the active tab |
| Cmd+W | Close the active tab (asks first if it holds unsaved work or a running process) |
| Cmd+Shift+T | Reopen the project's most recently closed tab |
| Cmd+B | Show or hide the Projects panel |
| Cmd+Shift+B | Show or hide the side panel (Files, Git, Notices, app panels) |
| Cmd+Shift+H | Show or hide the active document's Document history |
| Cmd+Shift+G | Quick peek: the active document's changes in an overlay |
| Cmd+Shift+W | Close the window (asks before quitting) |
| Cmd+Q | Quit (asks when sessions are running or documents are unsaved) |
| Cmd+R · Opt+Cmd+I | Reload the window · developer tools (of the browser page that has the keyboard, else of the window) |
| Cmd+0 · Cmd+= · Cmd+- | Reset zoom · zoom in · zoom out (the browser page or picture that has the keyboard, else the window) |
| Ctrl+Cmd+F · Cmd+M · Cmd+H | Full screen · minimize · hide |
| ← / → on a focused column divider | Resize the column by 16 px |

There are no shortcuts for switching between tabs.

## Editor

| Keys | What it does |
|---|---|
| Cmd+S | Save |
| Cmd+Shift+M | Comment on the selected text; with nothing selected, open or close Comments |
| Cmd+F | Find in document — Enter / Shift+Enter next / previous, Esc closes |
| F3 · Shift+F3 | Next · previous match (Raw, Live) |
| Cmd+Alt+G | Go to line (Raw, Live) |
| Cmd+D · Cmd+Shift+L | Select the next occurrence · all occurrences (Raw, Live) |
| Cmd+B · Cmd+I | Bold · italic (Live, Rendered) |
| Cmd+E | Inline code (Rendered) |
| Cmd+Alt+0 … 6 | Paragraph, heading 1–6 (Rendered) |
| Cmd+Alt+7 · Cmd+Alt+8 | Numbered · bulleted list (Rendered) |
| Cmd+Alt+C · Cmd+Alt+X | Code block · strikethrough (Rendered) |
| Tab · Shift+Tab | Indent · outdent (a list item in Rendered; the line in Raw) |
| Shift+Enter | Line break inside a paragraph (Rendered) |
| Cmd+Z · Cmd+Shift+Z | Undo · redo |
| Cmd+click · Cmd+Shift+click | Open a link, path or `[[wikilink]]` · on a web address, open it in the other place than **Web links open in** says |
| Enter · Tab · Shift+Tab · Esc | In a CSV cell: commit · next cell · previous cell · cancel |
| Cmd+Enter | Save a value in the Properties panel's complex-value editor |

In Raw view, Cmd+B shows or hides the Projects panel. Cmd+Shift+B always toggles the side panel, never a
blockquote.

## Pictures

In a picture tab, a picture comparison and the popup a picture in a document opens in.

| Keys | What it does |
|---|---|
| Left · Right | Previous · next picture of the folder (in a picture tab) |
| Cmd+= · Cmd+- · Cmd+0 | Zoom in · zoom out · fit |
| Double click | Switch between Fit and 100% |
| Cmd+C | Copy the picture |
| Cmd+click on a picture's chip in a document | Open the picture in a tab |
| Esc | Close the popup |

## Terminals and agents

| Keys | What it does |
|---|---|
| Cmd+C | Copy the selection; with nothing selected the key goes to the shell |
| Ctrl+C | Interrupt the running command, even with text selected |
| Cmd+V | Paste |
| Option+click | Move the shell's cursor to the clicked spot |
| Cmd+hover · Cmd+click | Underline · open a file or URL in the output (a picker when several files match) |
| Cmd+Shift+click | On a web address: open it in the other place than **Web links open in** says |

## Browser

In a browser tab. A page that has the keyboard gets its own keys first; Pomade takes only the ones below before it, and the other menu shortcuts reach Pomade once the page leaves them alone.

| Keys | What it does |
|---|---|
| Cmd+L | Focus the address field (also from inside a page) |
| Enter · Up / Down · Esc | In the address field: go · pick a visited page · close the list, then undo the typing, then back to the page |
| Cmd+R | Reload the page |
| Cmd+F | Find on page — Enter / Shift+Enter next / previous, Esc closes |
| Cmd+Shift+M | On a local html file or a site on this Mac: comment on the selected text, else open or close Comments |
| Cmd+= · Cmd+- · Cmd+0 | Zoom in · zoom out · back to 100% |
| Opt+Cmd+I | Open or close the page's developer tools |
| Cmd+S | On a local html file: save it |
| Cmd+click | On a link in a page: open it in a new tab behind |
| Cmd+T · Cmd+W · Cmd+Shift+T | New terminal · close the tab · reopen the closed tab, as anywhere |
| Cmd+Shift+B · Cmd+Shift+G · Cmd+Shift+H | Side panel · quick peek · Document history, as anywhere |
| Esc | In a page's dialog (message, file or leave question): answer no — Cancel, Don’t allow, Stay |
| Cmd+W · Cmd+R | In a sign-in window: close it · reload it |

On an agent's page while you have control, Cmd+L and Cmd+R work as above. Pomade's own shortcuts and the apps' stay Pomade's; every other key, Esc too, goes to the page.

## Git

| Keys | What it does |
|---|---|
| Cmd+Enter | In the commit box: commit (staged files if any are staged, else all) |
| Esc | Close the commit box, the quick peek, the Document history panel or the deleted-file view |
| Enter | On a Git panel, branch-tab or commit-tab row: open it in a tab that stays |
| → · ← | On a merge commit in History: show · hide its commits |
| Enter · Space · Cmd+click | On a Document history row: open the comparison · tick it · tick it |
| Cmd+S | In a comparison tab with a live right side: save the document |

## Files and projects

| Keys | What it does |
|---|---|
| Cmd+click · Shift+click · Cmd+Shift+click | Toggle a row · select a range · add a range |
| Double-click | Rename the item |
| Esc | Clear the selection |
| Enter · Esc | In the go-to box: go · dismiss suggestions, then clear |
| Enter · Space | On the name in the Workspace row: open the Workspace |

Projects and groups have no shortcuts; reorder them with the row's ⋯ ▸ Move up / Move down.

## Notices

| Keys | What it does |
|---|---|
| Cmd+click · Shift+click | Select notices |
| Delete · Backspace | Delete the selected notices |
| Esc | Clear the selection |

## Apps

An app can declare its own shortcut (Cmd with optional Ctrl, Alt or Shift and one letter or digit) that
opens its tab or overlay from anywhere. Pomade's own shortcuts always win over an app's. Esc closes an
app's overlay.
