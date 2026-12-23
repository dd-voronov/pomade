---
doc: docs/modules/browser/agent-pages-view.md
audience: engineers, product
holds: the view of a page an app's agent works on, in a tab and in a popup — the row that says who has the page, Take control and Return control, the bar, live pictures, the user's mouse, keys, text and clipboard, dialogs, permissions, keeping a sign-in, a stopped page, the red dot, Settings ▸ Agents' pages, invariants, tests, known limits
kind: reference
---

# The view of an agent's page

**Module:** `browser` · **UI:** `agent-page`, in a tab (`agent-page` kind) or a popup of the app's screen · **Code:** `src/renderer/modules/agent-pages/`:
`AgentPageView` with `WhoRow`, `AgentPageBar` and `AgentPageDialogs`; `usePagePicture` over `page-watch.ts`, `usePageInput` over `page-keys.ts` and `page-points.ts`, `page-refusals.ts`,
the words in `page-words.ts`, the state in `agent-pages-store.ts`; `AgentPagesSection` (settings) ·
**e2e:** `agent-pages-view.spec.ts` · **Contract:** [agent-pages](../../contracts/agent-pages.md) · The pages themselves: [agent-pages](./agent-pages.md)

## What it does

The user watches the page live, and takes it over when they want to or when the agent asks. The same view serves the tab and the popup.

**Who has the page** is a row at the top:

| `data-holder` | Row | When |
|---|---|---|
| `agent` | white, "The agent is using this page" and its last step, **Take control** | the agent is on a turn |
| `finishing` | the same, waiting | control was asked for; the agent's running step ends first |
| `rest` | white, **Take control** | the agent's turn is over |
| `help` | amber: the site, why, and what the agent does after that | the agent asked for help |
| `user` | blue, "You have control", **Return control** | the user holds the page |
| `stopped`, `none` | — | the page stopped, or the key has none yet |

**The bar** under it is locked while the agent has the page: it shows the address and nothing on it acts but ⋯ (Copy address, Stop this page) and ×. While the user has the page, Back, Forward, Reload and
the address work. With two pages a strip lets the user choose one; while the agent has the page the strip only shows which it uses.

**A stopped page** says why (the user, 30 minutes unused, a crash, the app, Pomade's quit) with **Open again**, which opens it at its address, signed out.

**What a page asks** appears only while the user holds it: its dialogs over the page, its permission questions in the browser tab's row (a permission holds until control is returned), a file through the Mac's own file window.
Any input that could not be done, a click or a key too, says why in the same row; a refused address does so with **Open over http** where the rules offer it.

**Return control** asks "Keep your sign-in for \<site\>?" when the page runs in the lasting profile and the site is not on the list yet. "Ask me each time" is chosen beforehand.
**Cancel** leaves the page with the user; **Don't keep** and **Keep** return it, and the agent goes on signed in either way.

**The red dot** marks a tab whose agent waits for help while the tab is not in front, as with a terminal that needs the user. It goes when the user takes the page or the request is withdrawn, and comes back when the
user leaves the tab with the agent still waiting.

## Pictures

- The view watches only while it can be seen: `frame-visible.ts` tells (tab in front, popup not rolled up, window visible). Hidden, it calls `unwatch`.
- `drawn` follows the paint of each picture, so a slow window gets fewer pictures and no late ones.
- The page keeps 1280×800 and shrinks to fit. An expanded popup, or a tab at least 1280 px wide, gives the page the size of its own room, once that has stood still for 120 ms.

## Mouse and keys

- Points go from the window to the page's own px. Moves go once per frame; a drag goes on outside the page until the button is up. Ctrl+click is a right click, which opens Copy, Paste and Select all.
- The keyboard is on a hidden text field over the page. A plain key goes to the page as a key. What an input method, a dead key or the emoji window makes lands in the field and goes as text, at most
  three UTF-16 units a key: Chromium drops the text of a longer one.
- Esc and Tab are the page's; Esc closes the popup only when the page does not have the keyboard.
- Pomade keeps the chords of its menu and tabs and the apps' shortcuts, Cmd+L (the address) and Cmd+R (reloads this page). A browser tab gives a page its chords first and takes back those it does not use;
  here the page cannot say that it left a key alone, so Pomade's own come first. Every other key is the page's.

## Settings ▸ Agents' pages

- **Private addresses** — names on the user's network an agent may open; `.home.example` stands for every name that ends with it.
- **Kept sign-ins** — each site with its rule (Ask me each time / Use it without asking). **Remove** acts at once; **Remove all** asks first.

Both lists live in user data, not in the workspace ([contract](../../contracts/agent-pages.md) "Kept in user data").

## Invariants

- Input goes to the page only while the user holds it.
- Nothing the user types is kept in the window: the field is emptied as it is sent.
- A hidden view asks for no pictures.
- The view shows what `onChanged` says; a press never changes the row by itself.

## Tests

`agent-pages-view.spec.ts` drives the view over a stand-in app and two local sites, clipboard commands answered in main so the Mac's clipboard is not touched. Units beside the code hold the points, the keys, the refusals, the words and the watching.

## Known limits

- Back and Forward are not dimmed when there is nowhere to go: the page's history is not told.
- A tab restored after a restart shows the app's title until its page opens again.
