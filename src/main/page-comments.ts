// Pomade — T-390 (E-057): runs the kit's comment script in the pages that take comments
// (`shared/page-comments.ts`) and carries messages between it and the page's tab. The script lives in
// Pomade's isolated world, where the page neither sees nor changes it, and is given ids and anchors of the
// comments, never their words. What it says is the page's word: `readPageMessages` drops all that is no message.
//
// A document gets the script once, when it has loaded. A code that waits for a page still loading would run
// in whatever document has loaded by then, another website's included, so nothing is handed to Electron before
// the page has settled, and then only when the document is still the same one.

import type { WebContents } from 'electron'
import { PAGE_COMMENTS_NEXT, pageCommentsCall, pageCommentsScript, readPageMessages, type HostMessage, type PageMessage } from 'pomade-kit/page-comments'

import { shownAddress } from '@shared/local-pages'
import { commentedPage } from '@shared/page-comments'

const SCRIPT = pageCommentsScript({ host: 'pull' })

/** By guest id: hands the page's script a message. */
const senders = new Map<number, (message: HostMessage) => void>()

/** The message with the addresses Pomade shows: a local page's own carries its key. */
function shown(message: PageMessage): PageMessage {
  if (message.type === 'marks') return { ...message, address: shownAddress(message.address) }
  if (message.type !== 'selection' || !message.selection) return message
  return { ...message, selection: { ...message.selection, address: shownAddress(message.selection.address) } }
}

/** Run the script in every document of the page that takes comments, and `tell` what it says. */
export function watchPageComments(page: WebContents, world: number, tell: (messages: PageMessage[]) => void): void {
  const { id } = page
  let document = 0
  let settling: Promise<void> | null = null
  const loading = (): boolean => !page.isDestroyed() && page.isLoadingMainFrame()
  const settled = async (): Promise<void> => {
    if (!loading()) return
    settling ??= new Promise<void>((done) => {
      const look = (): void => {
        if (loading()) return
        page.off('did-stop-loading', look)
        page.off('destroyed', look)
        settling = null
        done()
      }
      page.on('did-stop-loading', look)
      page.on('destroyed', look)
    })
    await settling
  }
  /** Whether document `mine` is still the page's; the page can change its address without a load. */
  const stands = (mine: number): boolean => mine === document && !page.isDestroyed()
  const takesComments = (): boolean => commentedPage(page.getURL()) !== null
  const run = (code: string): Promise<unknown> => page.executeJavaScriptInIsolatedWorld(world, [{ code }])

  const listen = async (mine: number): Promise<void> => {
    await settled()
    if (!stands(mine) || !takesComments()) return
    await run(SCRIPT)
    for (;;) {
      await settled()
      if (!stands(mine)) return
      const said = await run(PAGE_COMMENTS_NEXT)
      if (!said || !stands(mine)) return
      const messages = readPageMessages(said).map(shown)
      if (messages.length > 0 && takesComments()) tell(messages)
    }
  }
  const send = async (message: HostMessage): Promise<void> => {
    const mine = document
    await settled()
    if (stands(mine) && takesComments()) await run(pageCommentsCall(message))
  }

  page.on('did-navigate', () => {
    document++
  })
  page.on('dom-ready', () => {
    void listen(++document).catch(() => undefined) // the page is gone
  })
  senders.set(id, (message) => {
    void send(message).catch(() => undefined)
  })
  page.once('destroyed', () => senders.delete(id))
}

/** Hand the script in the page `id` a message; nothing happens in a page without one. */
export function tellPageComments(id: number, message: HostMessage): void {
  senders.get(id)?.(message)
}
