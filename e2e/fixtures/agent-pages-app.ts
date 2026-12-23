// Pomade e2e — T-420: an app whose agents open web pages: the hello fixture's frames with a life app's
// backend (`life-app.ts`), which a spec drives over the app's API and which notes every event it hears.
// Also a website on https with a certificate made here, reached as `shop.example` (POMADE_TEST_AGENT_PAGES).

import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { HELLO_DIR } from './hello-app'
import { LIFE_BACKEND } from './life-app'

export const BROWSER_EVENTS = ['browsers.changed', 'browsers.returned', 'browsers.slotFree', 'browsers.unanswered']

/** Write the app `id` into `dir`; `command` null = its manifest has no `browsers`. */
export async function buildAgentPagesApp(dir: string, id: string, command: string | null): Promise<string> {
  await fs.cp(HELLO_DIR, dir, { recursive: true })
  const { shortcuts: _shortcuts, ...hello } = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  await fs.writeFile(join(dir, 'backend.mjs'), LIFE_BACKEND)
  await fs.writeFile(join(dir, 'cli.mjs'), '')
  await fs.writeFile(join(dir, 'options.json'), JSON.stringify({ version: '1.0.0', subscribe: BROWSER_EVENTS }))
  await fs.writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      ...hello,
      id,
      name: id,
      capabilities: ['tabs.open', 'project.read', 'files.read'],
      api: ['run', 'who', 'note'],
      commands: [{ name: id, entry: 'cli.mjs' }],
      events: { subscribe: BROWSER_EVENTS },
      backend: { entry: 'backend.mjs', mode: 'with-pomade' },
      ...(command === null ? {} : { browsers: { command } })
    })
  )
  return dir
}

export const SECURE_HOST = 'shop.example'

/** `https://shop.example/`: a page with one field; `/sign-in` signs in, and `/account` says whether you are. */
export class SecureSite {
  port = 0
  private server: Server | null = null

  async start(folder: string): Promise<void> {
    const key = join(folder, 'key.pem')
    const cert = join(folder, 'cert.pem')
    const subject = ['-subj', `/CN=${SECURE_HOST}`, '-days', '2', '-nodes']
    execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert, ...subject], { stdio: 'ignore' })
    const server = createServer({ key: await fs.readFile(key), cert: await fs.readFile(cert) }, (req, res) => {
      const at = new URL(req.url ?? '/', `https://${SECURE_HOST}`)
      if (at.pathname === '/sign-in') {
        res.writeHead(302, { location: '/account', 'set-cookie': 'session=ann; Path=/; Max-Age=3600; Secure; HttpOnly' })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      if (at.pathname === '/account') {
        const who = req.headers.cookie?.includes('session=ann') ? 'Signed in as Ann' : 'Signed out'
        res.end(`<!doctype html><title>${who}</title><h1>${who}</h1>`)
        return
      }
      res.end(
        at.pathname === '/find'
          ? `<!doctype html><title>Found ${at.searchParams.get('q')}</title><h1>Found</h1>`
          : `<!doctype html><title>Secure shop</title><h1>Secure shop</h1>
             <form action="/find"><input name="q" aria-label="Search" autofocus><button>Find</button></form>`
      )
    })
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', done)
    })
    this.server = server
    this.port = (server.address() as AddressInfo).port
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections()
    await new Promise<void>((done) => (this.server ? this.server.close(() => done()) : done()))
  }
}
