// Pomade e2e — agent pages, driven inside Electron's main process. Nothing in Pomade opens such a page
// by itself, so a spec bundles this file with the engine (`bundleForMain`) and loads it into the main
// process it tests; it is never part of the app's build. It stands in for what the engine asks: the
// rules (`allow`), the connection guard, and the answers to dialogs, popups, files and downloads.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { app, BrowserWindow, nativeImage, session, webContents } from 'electron'

import type { HostBrowserFrame, HostBrowserOpen, HostBrowserPage, HostPageEvents } from '../../src/main/agent-pages/ported/core/host'
import { GUARD_SIGN_IN_HOST } from '../../src/main/agent-pages/ported/core/browser/connectionGuard'
import { createTaskBrowserHost } from '../../src/main/agent-pages/host/taskBrowser'

/** What one page told, in the order it told it. */
export interface Told {
  what: string
  detail: unknown
}

interface Held {
  page: HostBrowserPage
  contentsId: number
  told: Told[]
  frames: { count: number; last?: HostBrowserFrame; stop?: () => void }
}

export interface OpenOptions {
  /** Origins the page may ask; everything else is refused. */
  origins: string[]
  width?: number
  height?: number
  /** Let a page open a second one. */
  popups?: boolean
  /** The folder a download is saved in; none: refused. */
  downloads?: string
  /** What a prompt gets; none: Cancel. */
  answer?: string
}

export type Rgb = [number, number, number]

/** The connection guard's stand-in: signs the session in, and carries no connection anywhere. */
async function startGuard(asked: string[]): Promise<HostBrowserOpen['proxy']> {
  const proxy = { host: '127.0.0.1', port: 0, username: 'agent', password: 'made-up' }
  const expected = `Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')}`
  const server = createServer((_req, res) => res.writeHead(403).end())
  server.on('connect', (req, socket) => {
    socket.on('error', () => undefined)
    if (req.headers['proxy-authorization'] !== expected) {
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="guard"\r\nContent-Length: 0\r\n\r\n')
      return
    }
    asked.push(req.url ?? '')
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  server.unref()
  proxy.port = (server.address() as AddressInfo).port
  return proxy
}

function colourAt(image: Electron.NativeImage, x: number, y: number): Rgb {
  const { width } = image.getSize()
  const at = (y * width + x) * 4
  const [blue, green, red] = image.toBitmap().subarray(at, at + 3)
  return [red, green, blue]
}

export class AgentPagesProbe {
  private readonly host = createTaskBrowserHost()
  private readonly held = new Map<number, Held>()
  /** Every window that came onto the screen since the probe started. */
  readonly shown: string[] = []
  /** What each page's session asked its guard for. */
  readonly guarded: string[] = []
  readonly refused: string[] = []

  constructor() {
    app.on('browser-window-created', (_event, win) => {
      win.on('show', () => this.shown.push(win.webContents.getURL()))
    })
  }

  async open(options: OpenOptions): Promise<number> {
    const viewport = { width: options.width ?? 1280, height: options.height ?? 800 }
    const proxy = await startGuard(this.guarded)
    const told: Told[] = []
    const before = new Set(webContents.getAllWebContents().map((c) => c.id))
    const page = await this.host.open({
      ...this.events(told, options, viewport),
      viewport,
      proxy,
      allow: ({ url }) => {
        const own = /^(about|data|blob):/.test(url) || options.origins.some((origin) => url.startsWith(`${origin}/`))
        // The session's own sign-in to its guard asks too, before the first page.
        const guardedOnly = url.startsWith('https://pictures.invalid/') || url === `https://${GUARD_SIGN_IN_HOST}/`
        if (!own && !guardedOnly) this.refused.push(url)
        return own || guardedOnly
      },
      onRefused: (refusal) => told.push({ what: 'refused', detail: refusal }),
      onDownload: (offer) => {
        told.push({ what: 'download', detail: offer })
        if (!options.downloads) return undefined
        return {
          path: join(options.downloads, offer.name),
          done: (outcome) => told.push({ what: 'downloaded', detail: outcome })
        }
      }
    })
    return this.keep(page, told, before)
  }

  private keep(page: HostBrowserPage, told: Told[], before: Set<number>): number {
    const made = webContents.getAllWebContents().find((c) => !before.has(c.id) && c.getType() === 'window')
    if (!made) throw new Error('the engine made no page')
    this.held.set(made.id, { page, contentsId: made.id, told, frames: { count: 0 } })
    return made.id
  }

  private events(told: Told[], options: OpenOptions, viewport: { width: number; height: number }): HostPageEvents {
    const tell = (what: string) => (detail: unknown) => void told.push({ what, detail })
    return {
      onNavigated: tell('navigated'),
      onLoadFailed: tell('load failed'),
      onDialog: async ({ kind, message, text }) => {
        told.push({ what: 'dialog', detail: { kind, message, text } })
        return kind === 'prompt' && options.answer === undefined ? { accept: false } : { accept: true, text: options.answer }
      },
      onFileChooser: tell('file asked'),
      onPicker: tell('picker'),
      onPopup: (url) => {
        told.push({ what: 'popup', detail: url })
        if (!options.popups) return undefined
        const events: Told[] = []
        const before = new Set(webContents.getAllWebContents().map((c) => c.id))
        return {
          events: this.events(events, options, viewport),
          viewport,
          opened: (page) => told.push({ what: 'popup opened', detail: this.keep(page, events, before) })
        }
      },
      onPageError: tell('page error'),
      onConsole: (level, text) => void told.push({ what: `console ${level}`, detail: text }),
      onNetwork: tell('network'),
      onGone: tell('gone'),
      onClosed: () => void told.push({ what: 'closed', detail: null }),
      onAsk: async ({ kind, url }) => {
        told.push({ what: 'ask', detail: { kind, url } })
        return false
      }
    }
  }

  private of(id: number): Held {
    const held = this.held.get(id)
    if (!held) throw new Error(`no page ${id}`)
    return held
  }

  told(id: number, what?: string): Told[] {
    return this.of(id).told.filter((each) => what === undefined || each.what === what)
  }

  /** The engine's own handle of a page. */
  engine(id: number): HostBrowserPage {
    return this.of(id).page
  }

  /** The number of the element with this role and name, as an agent finds it. */
  async find(id: number, role: string, name: string): Promise<number> {
    const nodes = await this.of(id).page.nodes()
    const node = nodes.find((each) => !each.ignored && each.role === role && each.name.trim() === name && each.target !== undefined)
    if (node?.target === undefined) throw new Error(`no ${role} "${name}" among ${nodes.length} nodes`)
    return node.target
  }

  /** A real click in the middle of an element. */
  async click(id: number, role: string, name: string): Promise<void> {
    const box = await this.engine(id).box(await this.find(id, role, name))
    if (!box) throw new Error(`"${name}" has no box`)
    await this.engine(id).click({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  }

  /** Read out of the page by Electron, apart from the engine. */
  read(id: number, expression: string): Promise<unknown> {
    return webContents.fromId(this.of(id).contentsId)?.executeJavaScript(expression) ?? Promise.resolve(null)
  }

  watch(id: number): void {
    const { page, frames } = this.of(id)
    frames.stop = page.watch((frame) => {
      frames.count += 1
      frames.last = frame
    })
  }

  unwatch(id: number): void {
    this.of(id).frames.stop?.()
  }

  /** The stream so far: how many pictures, the last one's size and one of its pixels. */
  stream(id: number, x: number, y: number): { count: number; width: number; height: number; colour: Rgb } | null {
    const { count, last } = this.of(id).frames
    if (!last) return null
    const image = nativeImage.createFromBuffer(Buffer.from(last.data, 'base64'))
    return { count, ...image.getSize(), colour: colourAt(image, x, y) }
  }

  async capture(
    id: number,
    options: { fullPage: boolean; target?: number },
    x: number,
    y: number
  ): Promise<{ width: number; height: number; colour: Rgb; png: string } | null> {
    const shot = await this.of(id).page.capture(options)
    if (!shot) return null
    const png = Buffer.from(shot.png)
    return { width: shot.width, height: shot.height, colour: colourAt(nativeImage.createFromBuffer(png), x, y), png: png.toString('base64') }
  }

  /** The page's window and profile, as Electron has them. */
  state(id: number): { visible: boolean; focused: boolean; pid: number; stored: string | null; apart: boolean } {
    const contents = webContents.fromId(this.of(id).contentsId)
    const win = contents && BrowserWindow.fromWebContents(contents)
    if (!contents || !win) throw new Error(`page ${id} has no window`)
    return {
      visible: win.isVisible(),
      focused: win.isFocused(),
      pid: contents.getOSProcessId(),
      stored: contents.session.storagePath,
      apart: contents.session !== session.defaultSession && contents.session !== session.fromPartition('persist:browser')
    }
  }

  close(id: number): void {
    this.of(id).page.close()
    this.held.delete(id)
  }
}
