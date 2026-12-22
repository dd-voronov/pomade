---
doc: docs/modules/browser/page-quotes.md
audience: engineers, product
holds: the page quote — Copy for agent and New agent chat from a page in the browser tab: what is quoted, how the text is read and cleaned, the text an agent gets, how an agent is started with it; how it is built, invariants, tests, known limits
kind: reference
---

# Page quotes — handing part of a page to an agent

**Module:** `browser` · **UI:** `Copy for agent` and `New agent chat ▸` in the page's right-click menu, the toast `Copied for agent: “…”` · **Code:** `src/shared/page-quote.ts` (`quotedWords`,
`pageQuote`, `pageQuoteText`), `src/main/page-quote.ts` (the script that reads a right-click), `src/renderer/modules/browser/` `PageView.tsx` (`spotRead`), `page-menu.ts`, `BrowserPane.tsx` (`quoteActions`),
`src/renderer/modules/terminal/agent-chat.tsx` (`agentChatItem`, `startAgentChat`), `src/renderer/modules/agents/first-message.ts` (`handOver`), `src/renderer/stores/terminals-store.ts` (`startAgentWithContext`) · **e2e:**
`browser-page-quote.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser" (`spot`), [renderer](../../contracts/renderer.md) "Browser page" (Page quote)

## What it does

Right-click on a page (a web page or a local html file) with text selected, or over a block of text, and the menu offers `Copy for agent` and `New agent chat ▸`. A page that takes comments also offers `Comment` over a selection; a comment's quote is cleaned the same way ([page-comments](./page-comments.md)). `Copy for agent` and `New agent chat ▸` take the same **quote**: the words, the nearest heading above them and where they come from.
`Copy for agent` puts the quote's text on the clipboard and toasts `Copied for agent: “<first 60 characters>…”`. `New agent chat ▸` lists the project's agents (the ones its settings show; `No agents available` when none), starts the one picked in the project's folder
and hands it the quote ([agent-tabs](../agents/agent-tabs.md)). The same `New agent chat ▸` is in the Editor's right-click menu; both read and act the same.

## What is quoted

`quotedWords(selection, inField, read)` picks, at a right-click:

1. the **text the Owner had selected before the press**, with the heading above where the selection starts;
2. else the **block of text under the pointer** — the innermost block that holds text itself, and for a table cell its whole row — with the nearest heading above it.

Nothing is offered over an image, between blocks, or where there is no text. In a form field only the text selected in it is quoted, never the field's other text; a field that keeps its text from `Copy` (a password) keeps it from a quote. A page's source (`view-source:`)
answers no script, so it has no quote. macOS selects the word under the pointer as a menu opens: that word is the system's, not a selection of the Owner's, and the next right-click does not take it for one. The heading is the last heading in the page's order that holds or precedes the spot
(`h1`–`h6`, `[role=heading]`); one in a `nav`, `aside`, `footer` or `dialog` counts only for text in it; a heading that is the quoted text itself is left out. A frame of the page is read for its own text and heading under the page's address, when it is of the same site.

## The script that reads a right-click

`src/main/page-quote.ts` runs in Pomade's isolated world once the page has loaded completely (`watchSpots` asks at `dom-ready`; Electron holds a script back until the load ends); the page neither sees nor changes it, and its answer is read by `browser.spot`, which the menu waits for 300 ms at most (a busy page still gets its menu). At each right-click it notes the text selected before the press and the element under the pointer,
in the page and in its frames of the same site (Electron runs isolated scripts in a page's top frame only: in a frame of another site only the selected text is known, which Chromium reports itself). It reads at most 30,000 characters.

## What is cleaned, what an agent gets

The words are the page's and untrusted, and they end up in an agent's prompt, so `pageQuote` makes them plain text: control, invisible, direction-mark and private-use characters are removed (joiners that emoji and some scripts need stay), tabs between words (table cells) become ` | `, blank lines collapse to one,
other space characters become plain spaces. The text is cut at `QUOTE_MAX` (10,000 characters; the agent is told), the heading is one line of 200 characters at most, a page's address has no user name or password and is 2000 characters at most, a quote with no visible text is none. The agent's text (`pageQuoteText`, the only place that writes it):

```
Quote from file reports/may.html
Section: Spring yield
> Beds 3 and 7 are behind.
> Check the drip lines.
```

`Quote from page <address>` for a website, `Quote from file <path> (with unsaved edits, not in the file on disk yet)` when the page showed the Editor's unsaved text. The path is the file's as `Copy path` gives it: from the workspace, or absolute outside it. `Section:` is left out when there is no heading. Every line of the page starts with `> ` (`>` for an empty one),
so no line of it can pass for Pomade's or the Owner's. A cut quote ends `(The quote is cut at 10,000 characters.)`.

## New agent chat from a page

`startAgentChat` starts the agent in the project (`Starting <agent>…`) and, once the agent's input box is on screen and takes text ([agent-tabs](../agents/agent-tabs.md) "First words"):

- **a file's page:** submits `Read <path>` first, so the agent reads the file;
- **a website's page:** submits nothing.

Then it **types the quote into the agent's input without submitting it**, followed by a blank line, so what the Owner adds is not part of the quote; the quote goes in as one bracketed paste. Nothing is typed into a shell: if the agent ends first, or shows neither its input box nor a dialog for 30 s, nothing is handed over and a toast says `The agent did not start, so nothing was handed over to it.`, because the text may be a website's and one Enter from running at a prompt.

## Invariants

- The page's words reach an agent only through `pageQuote` and `pageQuoteText`; a new use of them goes through them, never around them.
- A page cannot see Pomade's script, change what it reads, or leave the quote (the script runs in an isolated world; `executeJavaScript` never answers in a source).
- Nothing the page wrote is submitted to an agent: it is typed into the input and waits for the Owner.
- A quote of a password field, an image or an empty spot does not exist.

## Tests

`browser-page-quote.spec.ts`: a selection with its heading and the file's path; a block under the pointer without what the page hides; the macOS word; nothing on an image or between blocks; a table row and a selection's cells; a selection across headings; a form field; a frame; `New agent chat` on a report
(the file is read, the quote waits in the input); a website (the address, nothing submitted); a page cannot see the script; an agent that does not start gets nothing; unsaved edits — the agent the stand-in for claude, 2 s slow to start. Unit: `src/shared/page-quote.unit.test.ts`, `src/shared/message-text.unit.test.ts` (`draftKeys`).

## Known limits

- **Until a page has loaded completely a quote has only selected text and no heading**: the script starts then, and before it there is no block under the pointer and no heading to read.
- A frame of another site gives its selected text only: no heading, no block.
- A quote is at most 10,000 characters.
- A page's source and a password field have no quote.

Tickets: E-054, T-371.
