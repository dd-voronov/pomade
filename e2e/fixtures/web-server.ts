// Pomade e2e — a small website for the browser specs, on a loopback port of its own. Its pages forbid
// framing (`X-Frame-Options`, `frame-ancestors`), as many sites do; it counts how often each path was
// loaded and keeps the cookies each request brought; `/cut.bin` is a download that stops short and
// `/hold-<name>` one that waits for `release` (T-373). `stop` closes it, `start` serves the same port
// again, so a spec can take a dev server down and bring it back.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==',
  'base64'
)

const PAGES: Record<string, string> = {
  '/garden': `<title>Garden Almanac</title><link rel="icon" href="/icon.png">
    <h1>Garden Almanac</h1><p><input id="note" aria-label="Note"></p>
    <p><a id="next" href="/beds">Beds</a> <a id="blank" target="_blank" href="/seeds">Seeds</a></p>`,
  '/beds': '<title>Beds</title><h1>Beds</h1>',
  '/seeds': '<title>Seeds</title><h1>Seeds</h1>',
  // Keeps every key for itself, and notes the ones it got.
  '/greedy': `<title>Greedy page</title><input id="note"><script>
    window.gotKeys = []
    addEventListener('keydown', (e) => { gotKeys.push(e.code); e.preventDefault() }, true)
  </script>`,
  '/signed-in': '<title>Signed in</title><h1>Signed in</h1>'
}

export class WebServer {
  port = 0
  /** Loads per path. */
  readonly loads: Record<string, number> = {}
  /** What else it serves, by path: a spec's own pages and scripts, or a redirect (`location`). */
  readonly extra: Record<string, { type?: string; body?: string; location?: string; headers?: Record<string, string> }> = {}
  /** Requests per path, the ones that still wait included. */
  readonly arrived: Record<string, number> = {}
  /** Paths that are answered only once their promise settles. */
  readonly waits: Record<string, Promise<void> | undefined> = {}
  /** The held downloads (`/hold-<name>`): each sends its first half at once and the rest when released. */
  private readonly held = new Map<string, ServerResponse>()
  /** The `Cookie` header of each path's last request. */
  readonly cookies: Record<string, string> = {}
  private server: Server | null = null

  get host(): string {
    return `localhost:${this.port}`
  }

  url(path: string): string {
    return `http://${this.host}${path}`
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0]
      this.arrived[path] = (this.arrived[path] ?? 0) + 1
      const wait = this.waits[path]
      if (wait) void wait.then(() => this.answer(req, res))
      else this.answer(req, res)
    })
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(this.port, 'localhost', done)
    })
    this.server = server
    this.port = (server.address() as AddressInfo).port
  }

  /** Finish the held download at `path`; false when nothing waits there. */
  release(path: string): boolean {
    const res = this.held.get(path)
    if (!res) return false
    this.held.delete(path)
    res.end(`-end of ${path}`)
    return true
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>((done) => {
      server.close(() => done())
      server.closeAllConnections()
    })
  }

  private answer(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? '/').split('?')[0]
    this.loads[path] = (this.loads[path] ?? 0) + 1
    this.cookies[path] = req.headers.cookie ?? ''
    if (path === '/icon.png') {
      res.writeHead(200, { 'content-type': 'image/png' }).end(PNG)
      return
    }
    // Answers its head and never ends: a page that keeps loading.
    if (path === '/slow') {
      res.writeHead(200, { 'content-type': 'text/html' }).write('<title>Slow page</title><h1>Slow</h1>')
      return
    }
    // A download that promises more than it sends, then drops the connection.
    if (path === '/cut.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '100000' })
      res.write(Buffer.alloc(1000, 1), () => setTimeout(() => res.socket?.destroy(), 50))
      return
    }
    if (path.startsWith('/hold-')) {
      const head = `start of ${path}`
      const tail = `-end of ${path}`
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(head.length + tail.length) })
      res.write(head)
      this.held.set(path, res)
      return
    }
    const extra = this.extra[path]
    if (extra?.location !== undefined) {
      res.writeHead(302, { location: extra.location }).end()
      return
    }
    if (extra) {
      res.writeHead(200, { 'content-type': extra.type ?? 'text/html; charset=utf-8', ...extra.headers }).end(extra.body)
      return
    }
    const body = PAGES[path]
    if (body === undefined) {
      res.writeHead(404).end()
      return
    }
    if (path === '/signed-in') res.setHeader('set-cookie', 'account=nora; Max-Age=86400; Path=/')
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'"
    })
    res.end(`<!doctype html>${body}`)
  }
}
