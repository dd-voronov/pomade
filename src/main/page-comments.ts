// Pomade — T-390 (E-057): runs the kit's comment script in the pages that take comments
// (`shared/page-comments.ts`) and carries messages between it and the page's tab. The script lives in
// Pomade's isolated world, where the page neither sees nor changes it, and is given ids and anchors of the
// comments, never their words. What it says is the page's word: `readPageMessages` drops all that is no message.
//
// A document gets the script once, when it has loaded. A code that waits for a page still loading would run
// in whatever document has loaded by then, another website's included, so nothing is handed to Electron before
// the page has settled, and then only when the document is still the same one.
//
// The picture of an area (`shootArea`) is of the page alone: the script takes its marks and outlines off, says
// where the area is in what is painted then, and puts them back whatever became of the picture. Its answer comes
// through the loop that reads the script's messages, which therefore never waits for a picture.

import type { WebContents } from 'electron'
import {
  PAGE_COMMENTS_NEXT,
  pageCommentsCall,
  pageCommentsScript,
  pictureBox,
  readPageMessages,
  type HostMessage,
  type PageMessage,
  type SelectionPlace
} from 'pomade-kit/page-comments'

import { shownAddress } from '@shared/local-pages'
import { commentedPage } from '@shared/page-comments'

const SCRIPT = pageCommentsScript({ host: 'pull' })

/** The script's answer and the capture each get this long. */
const SHOT_WAIT_MS = 3000

interface CommentedPage {
  /** Hands the page's script a message. */
  send: (message: HostMessage) => void
  shoot: () => Promise<Buffer | null>
}

/** By guest id. */
const watched = new Map<number, CommentedPage>()

/** What `work` comes to; null when it takes longer than a picture may. */
async function inTime<T>(work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), SHOT_WAIT_MS)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** The message with the addresses Pomade shows: a local page's own carries its key. */
function shown(message: PageMessage): PageMessage {
  if (message.type === 'marks') return { ...message, address: shownAddress(message.address) }
  if (message.type === 'pick') return { ...message, pick: { ...message.pick, address: shownAddress(message.pick.address) } }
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

  /** Waits for the script to say that marks and outlines are off, and where the last pick is then. */
  let bare: ((place: SelectionPlace | null) => void) | null = null

  const listen = async (mine: number): Promise<void> => {
    await settled()
    if (!stands(mine) || !takesComments()) return
    await run(SCRIPT)
    for (;;) {
      await settled()
      if (!stands(mine)) return
      const said = await run(PAGE_COMMENTS_NEXT)
      if (!said || !stands(mine)) return
      const messages: PageMessage[] = []
      for (const message of readPageMessages(said).map(shown)) {
        if (message.type !== 'outlines') messages.push(message)
        else if (!message.shown) bare?.(message.place)
      }
      if (messages.length > 0 && takesComments()) tell(messages)
    }
  }
  const send = async (message: HostMessage): Promise<void> => {
    const mine = document
    await settled()
    if (stands(mine) && takesComments()) await run(pageCommentsCall(message))
  }

  const picture = async (): Promise<Buffer | null> => {
    await settled()
    const mine = document
    if (!stands(mine) || !takesComments()) return null
    const answer = new Promise<SelectionPlace | null>((done) => {
      bare = done
    })
    try {
      const place = await inTime(run(pageCommentsCall({ type: 'outlines', shown: false })).then(() => answer))
      if (!place || !stands(mine) || loading()) return null
      const view = await inTime(page.capturePage())
      if (!view || !stands(mine) || loading()) return null
      // The picture has the screen's pixels, so the area is worked out in its own size.
      const box = pictureBox(place, view.getSize())
      return box && view.crop(box).toPNG()
    } finally {
      bare = null
      if (stands(mine)) void run(pageCommentsCall({ type: 'outlines', shown: true })).catch(() => undefined)
    }
  }
  let shooting: Promise<unknown> = Promise.resolve()

  page.on('did-navigate', () => {
    document++
  })
  page.on('dom-ready', () => {
    void listen(++document).catch(() => undefined) // the page is gone
  })
  watched.set(id, {
    send: (message) => void send(message).catch(() => undefined),
    // One after the other: the script answers for the last pick only.
    shoot: () => {
      const shot = shooting.then(picture)
      shooting = shot.catch(() => undefined)
      return shot
    }
  })
  page.once('destroyed', () => watched.delete(id))
}

/** Hand the script in the page `id` a message; nothing happens in a page without one. */
export function tellPageComments(id: number, message: HostMessage): void {
  watched.get(id)?.send(message)
}

/** The area drawn last in the page `id`, as the page shows it now, as a PNG without marks and outlines; null when it
 *  cannot be taken. */
export async function shootArea(id: number): Promise<Buffer | null> {
  return (await watched.get(id)?.shoot()) ?? null
}
