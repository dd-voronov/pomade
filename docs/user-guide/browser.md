---
doc: docs/user-guide/browser.md
audience: users
holds: how to use Pomade's browser — opening a website or a local server, opening an html file, Rendered and Raw, web links and where they open, sign-ins, permissions, downloads, saving a page, find and zoom, developer tools, handing part of a page to an agent, commenting on a page, clearing browser data, shortcuts
kind: reference
---

# Browser

Pomade shows web pages and html files in a tab, next to your documents and terminals — to look at the dev server your agent just started, a report it wrote, a
page you were sent. A browser tab keeps running when you switch projects, and comes back after you restart Pomade. Every project shares one browser: a site you signed in to
in one project is signed in everywhere in Pomade.

## Open a website or a local server

Click the **+** button at the right end of the tab strip and choose **New browser tab**. The tab opens blank with the address field focused. Type and press **Enter**:

- an address — `example.com`, `https://example.com/docs`, `localhost:5173`, `127.0.0.1:8000/admin`. `localhost` and `host:port` open over `http`, other names over `https`;
- search words — they go to Google;
- a file — `file:///Users/me/report.html`, `/Users/me/report.html`, `~/report.html` ([next section](#open-an-html-file)). A path written from the project or the workspace
  (`reports/may.html`) works too.

Addresses that are not web or file addresses (`mailto:` and the like) do nothing and say so. **Cmd+L** puts the keyboard in the address field from anywhere, even while a page has it; **Esc** in the field
closes the list of suggestions, then undoes what you typed, then hands the keyboard back to the page.

The tab is titled by its page and shows the page's icon. The row above the page is the **browser bar**: **Back**, **Forward**, **Reload** (**Stop loading** while the page loads), the address field, on your own pages **Comment mode** and **Comments** ([below](#comment-on-a-page)),
**Open in default browser** (the page in your Mac's own browser), **Developer tools**, **⋯** and **Close tab**.

**Pages you visited** are suggested while you type: up to eight under the field, matching the address or the title. **Up** and **Down** pick one, **Enter** opens the pick, or what you typed when none is picked, **Esc** closes the list.

When a page cannot load, the tab says why in plain words — `Nothing is running at localhost:5173`, `Can't find example.com`, `No internet connection` — and a **Retry** button. A page whose process ended says `This page stopped working`; **Retry** loads it again.

A link you click opens in the same tab; **Back** returns. A link that asks for a new window (`target=_blank`) opens a new browser tab to the right of this one; **Cmd+click** on a link opens it in a new tab behind the page.

Pages stay running in tabs you cannot see: music keeps playing, a dev server's hot reload keeps working. Each page is its own process, so a tab you do not need is worth closing. After a restart a tab loads its page when you first look at it.

## Open an html file

Click an `.html` or `.htm` file in the file tree — or a terminal link to it, or type its path in the address field — and it opens as its **page**: scripts, styles, images and data files work. The bar shows the file's address;
the **Rendered** button swaps to the file's text in the editor (**Raw**) and back. In the file tree, right-click the file ▸ **Open raw** opens the text view directly. A terminal link with a line
(`report.html:12`) opens the text at that line.

- **Unsaved edits show in the page.** Edit the file in Raw, switch to **Rendered**, and the page shows your edits before you save, where you were scrolled to. **Cmd+S** saves from the page too. While the file has unsaved edits its tab stays on it:
  a link, the address field, **Back** and **Forward** open what they lead to in a new tab, and say so (`<name> has unsaved edits, so this opens in a new tab.`).
- **The page asks before it reloads.** When the html, or a stylesheet, script or data file it uses, changes on disk — you or an agent rewrote it — the page stays as it is and a note above it says `This file changed on disk outside Pomade.` with **Reload** and **Dismiss**.
  **Reload** (the note's, the bar's, or **Cmd+R**) brings the new page and keeps its scroll position; **Raw** shows the new text too. **Dismiss** keeps the page as it is and stays quiet until that file changes again. Both views, **Rendered** and **Raw**, show the same note and settle it together.
  Coming back to a tab you had left shows the note, never a silent reload. A file touched without changing, or one that went missing, does nothing, and neither does a stylesheet you save in Pomade: the page picks that up at once.
  If the file changes on disk under your unsaved edits, the page keeps your edits and a note says `File changed since your edits.` with **Compare**; when only a stylesheet or data file changed, the note reads `A file this page uses changed on disk outside Pomade.` and **Reload** keeps your edits.
- **One tab, the file and the web.** A link from the page to a website makes the tab a website's tab; **Back** makes it the file's again. A link to another html file opens it in the same tab; a link to any other file (markdown, a picture) opens it in its usual tab.
  Unsaved edits of a file the page leaves are kept in its History.
- **What a page may read.** A page inside your workspace reads any file in the workspace. A page outside it reads its own folder and the folders below. Hidden files and folders (names starting with `.`) are refused, except to a page that itself lies in that hidden folder. A file a page may not read is refused; opening such a file as a page says `Can't open <name>`, its name or folder is hidden. A website never reads a file on your Mac.

## Web links and where they open

A web address (`http` / `https`) you open from a terminal, a document, a commit message or a branch opens in a new browser tab in Pomade, or in your Mac's default browser. Choose in
**Settings ▸ General ▸ Browser ▸ Web links open in**: **Pomade** (the default) or **Default browser**.

| You do | It opens |
|---|---|
| Cmd+click on an address in a terminal's output or in a document | where the setting says |
| Cmd+Shift+click | in the other place |
| a plain click on a link in a commit message, or on **Open on …** (a branch's pull request) | where the setting says |
| a plain click on the link popover's **Open** in a document | where the setting says |
| a click on a link inside an app that hands its links to Pomade | where the setting says |

A plain click in a terminal never opens anything, so you can still select and copy an address. A link that is not a web address opens as before (a path opens the file).

## Sign-ins

Sign in to a site in a browser tab and you stay signed in after a restart, in every project. Some sites sign you in through a small extra window, from a “Sign in with…” button. Pomade opens it over the page, titled with its address, so you see where you type
a password; it closes when the site closes it, or with the tab. **Cmd+W** closes it. It opens only for a click or a key press in the page, and shows web pages only.

## Permissions

A site that wants your **camera**, **microphone**, **location** or to **show notifications** asks in a row under the bar — `<site> wants to use your camera.` — with **Don’t allow** and **Allow**. The page keeps working meanwhile. Pomade
remembers the answer for that site and does not ask again; a site you did not answer asks again the next time. The first time a site uses the camera or microphone, macOS asks too; allow Pomade in System Settings ▸ Privacy & Security.

To change an answer: **⋯ ▸ Site permissions…** shows `Permissions of <site>` with one row per permission set to **Ask**, **Allow** or **Don’t allow**; press **Done**. A camera or microphone in use stops when the page is reloaded. Every other permission a page may ask for is refused without asking.

A page that wants to **read or change a file** you picked for it asks too: `Let <site> read <name>?` — **Don’t allow**, **Read only** or **Read and change**. The answer is for that one file, until the page goes elsewhere or the tab closes. Folders are never opened.

A page's own messages (alerts, confirmations, questions) show over the page in its tab, headed `<site> says`; the tab bar and the rest of Pomade stay usable. After a site's first message, **Show no more messages from this site** stops the rest. A page with unsaved changes asks
`Leave <site>?` when you follow a link, reload, go **Back**, or close the tab — **Stay** or **Leave** (**Close tab** when closing).

## Downloads

A file a page offers opens the standard Save window with the file's name, in your Downloads folder. Choose a place and **Save**; **Cancel** cancels the download. When it is complete a notice says `Downloaded <name>` and `Saved to <folder>`, with **Reveal in Finder**. If a file of that name appears there
meanwhile, the download takes the next name (`report (1).pdf`) and the notice says so. A download that breaks says `Could not download <name>` and leaves nothing. Downloads go on when you close the tab.

Right-click an image ▸ **Save image…** downloads it the same way.

## Save a page

**⋯ ▸ Save page as…** saves the page as a **complete html**: the Save window suggests the page's title as `<title>.html` in Downloads, and beside the file Pomade writes a folder `<title>_files` with the images, styles and scripts the file links to. Keep them together. A notice `Saved <title>.html` follows, with **Reveal in Finder**.
Saving over an earlier save replaces the file and its folder as a whole; a folder of that name that is not yours is never replaced — the page takes the next name (`<title> (1).html`).

It works for websites and for local html files, not for a blank tab, a page that failed to load or a page's source. Images and fonts that only a website's stylesheet names are not saved; the copy shows them only while you are online.

## Find and zoom

- **Find on page:** **Cmd+F**, or **⋯ ▸ Find on page**. Text selected on the page is searched at once. The panel shows `N of M` or `No results`; **Aa** matches case; **Enter** and **Shift+Enter** go to the next and previous match; **Esc** closes it.
- **Zoom:** **Cmd+=** zooms in, **Cmd+-** out, **Cmd+0** back to 100% — on the page that has the keyboard, otherwise on Pomade's window. **⋯ ▸ Zoom in / Zoom out / Reset zoom (100%)** do the same. The zoom is per site: every tab of a site shares it, and it
  stays after a restart. All pages of local html files in your workspace share one.

## Developer tools

**Developer tools** on the bar, **Opt+Cmd+I** with the page focused, or right-click ▸ **Inspect** (which selects the element under the pointer) open Chromium's developer tools in a window of their own. They close with the page. **Cmd+W** in that window closes the tools. Right-click ▸ **View page source**
opens a website's source in a new tab beside the page — Chromium's read-only view, where nothing runs; for a local html file it shows the **Raw** text.

## The page's right-click menu

Right-click on a page: **Cut**, **Copy**, **Paste** in a field, **Copy** over a selection; **Comment** over a selection on your own pages ([below](#comment-on-a-page)); **Copy for agent** and **New agent chat ▸** (below); on a link **Open link in new tab** (behind the page) and **Copy link address**; on an image **Save image…**; then **View page source** and **Inspect**.
A page that has its own right-click menu keeps it.

## Hand part of a page to an agent

Select text on a page, or just right-click over a paragraph, a list item or a table row (a cell takes its row), and choose:

- **Copy for agent** — copies a quote to the clipboard (`Copied for agent: “…”`). It names where the text is from — `Quote from file reports/may.html` or `Quote from page https://…` — then `Section: <the heading above it>`, then the text, each line behind `> `.
- **New agent chat ▸** — pick an agent; it starts in this project. For a file's page the agent is first told to read the file; for a website nothing is sent. The quote is typed into the agent's input, not sent: add your question and press **Enter**.

A quote is at most 10,000 characters and is plain text. A page whose text you edited but not saved says so in the quote. A page that is still loading may give only the selected text and no heading. A password field and a page's source cannot be quoted.

## Comment on a page

Write comments on a page and send them to an agent. It works on your html files and on sites running on your Mac (`localhost`, `….localhost`, `127.0.0.1`, `[::1]`, any port). Other websites take no comments: they have no **Comment mode** or **Comments** button; use **Copy for agent** there. Comments can be written once the page has finished loading.

**On text.** Select text and press **Comment** beside it, or right-click ▸ **Comment**, or press **Cmd+Shift+M**. Write and press **Enter** (**Shift+Enter** for a new line). The text stays marked and the comment appears in the **Comments** panel beside the page. Click a mark to find its comment, or a comment to find its mark.

**On a section, chart, picture or button.** Press **Comment mode** on the bar (only **▣** in a narrow tab). The page stops reacting to clicks, keys and the pointer, but still scrolls. Point at something to see its outline and name, then:

- **click** to comment on that block;
- **drag** to draw a rectangle around any part of what you see, and comment on the area. Pomade takes a screenshot of it.

The mode stays on for the next comment. **Esc** or **Leave (Esc)** leaves it (the first **Esc** closes an open menu or comment box); so does sending the comments or switching to **Raw**.

**The panel.** **Comments** on the bar, or **Cmd+Shift+M** with nothing selected, opens and closes it. Nothing reaches an agent until you press Send. Choosing a session, sending, replying and finishing work as for documents: [Comments](./editor.md#comments).

**What the agent gets.** The file's full path or the page's address, and each comment with its quoted text; for a block, where it is in the html and its text; for an area, the blocks in it and the path of the screenshot.

**After a reload or a change.** Marks and block outlines come back where Pomade can tell it is the same place; an area loses its outline. A comment whose place is gone stays in the panel and says so. A site that switches pages without reloading shows each page's own comments.

**Rendered and Raw** of an html file share the comments. A comment is marked in the other view when its words are there too; comments on blocks and areas have no mark in **Raw**.

## Clear browser data

**⋯ ▸ Clear browser data…**, or **Settings ▸ General ▸ Browser ▸ Clear browser data…**, asks `Clear browser data?`. **Clear data** signs you out of every website in Pomade's browser, in all projects, and deletes cookies, the data sites keep, the visited pages and the site permissions. Open tabs stay open and signed-in pages
ask again when they load next. It cannot be undone, and a toast says `Browser data cleared`. A site's zoom stays.

## Shortcuts

| Keys | What it does |
|---|---|
| Cmd+L | focus the address field |
| Cmd+R | reload the page (the window when no page is focused) |
| Cmd+F | find on the page |
| Cmd+= · Cmd+- · Cmd+0 | zoom in · out · reset |
| Opt+Cmd+I | developer tools |
| Cmd+S | on a local html file, save it |
| Cmd+Shift+M | on your own pages: comment on the selection; with none, open or close **Comments** |
| Esc | leave **Comment mode** |
| Cmd+click on a link | open it in a new tab behind |
| Cmd+T · Cmd+W · Cmd+Shift+T | new terminal · close the tab · reopen the closed tab — they work while a page has the keyboard |

The full list is in [keyboard shortcuts](./keyboard-shortcuts.md).
