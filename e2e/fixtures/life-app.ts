// Pomade e2e — E-061: an app whose backend a spec drives over the app's own API, and which notes what
// happens to it: a line per event in `<userData>/app-state/<id>/life.jsonl`, written at once, so it
// is there after the process is gone. A build is made in a temp folder, its backend importing
// pomade-kit from the repo.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { expect } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { alive } from './keeper'

const KIT_NODE = pathToFileURL(resolve(__dirname, '../../node_modules/pomade-kit/dist/node/index.js')).href

export interface LifeAppOptions {
  version?: string
  calls?: string[]
  stopGraceMs?: number
  /** Platform events the backend subscribes to. */
  subscribe?: string[]
  /** SIGTERM is ignored. */
  refuses?: boolean
  /** On SIGTERM: how long the backend goes on working, a call to Pomade every 250 ms. */
  settleMs?: number
  /** More API methods: each answers `{}` and notes who called (`caller`). */
  serves?: string[]
  /** On SIGTERM, after that work: the app whose `note` method is told so. */
  tells?: string
}

/** One line of the backend's record. */
export interface LifeLine {
  at: number
  pid: number
  version: string
  what: 'connected' | 'event' | 'term' | 'saved' | 'told' | 'noted' | 'caller' | 'exit'
  [key: string]: unknown
}

export const LIFE_BACKEND = `import { appendFileSync, readFileSync } from 'node:fs'
const { stayConnected } = await import(${JSON.stringify(KIT_NODE)})
const options = JSON.parse(readFileSync(new URL('./options.json', import.meta.url), 'utf8'))
const say = (what, more = {}) =>
  appendFileSync(process.env.POMADE_APP_STATE + '/life.jsonl', JSON.stringify({ at: Date.now(), pid: process.pid, version: options.version, what, ...more }) + '\\n')
const outcome = (p) => p.then((value) => ({ ok: true, value }), (err) => ({ ok: false, code: err.code ?? String(err) }))
let host = null
stayConnected({}, {
  async onConnect(h) {
    host = h
    for (const name of options.subscribe ?? []) await h.events.subscribe(name, (payload) => say('event', { name, payload }))
    await h.api.serve({
      // Any call of the kit's client, by its path: { path: 'power.hold', args: [{ reason }] }.
      run: ({ path, args }) => outcome(path.split('.').reduce((o, k) => o[k], h)(...args)),
      who: (_params, caller) => ({ ...caller }),
      note: (params, { from }) => { say('noted', { from, params }); return {} },
      ...Object.fromEntries((options.serves ?? []).map((m) => [m, (_params, caller) => { say('caller', { method: m, ...caller }); return {} }]))
    })
    say('connected')
  }
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
process.on('SIGTERM', async () => {
  say('term')
  if (options.refuses) return
  for (let i = 0; i * 250 < (options.settleMs ?? 0); i++) {
    say('saved', { i, ...(await outcome(host.state.set('saved', i))) })
    await sleep(250)
  }
  if (options.tells) say('told', await outcome(host.apps.call(options.tells, 'note', { done: true })))
  say('exit')
  process.exit(0)
})
setInterval(() => undefined, 1000)
`

/** Write a build of the app `id` into `dir` (created). */
export async function buildLifeApp(dir: string, id: string, options: LifeAppOptions = {}): Promise<string> {
  const { version = '1.0.0', calls, stopGraceMs, subscribe } = options
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(join(dir, 'index.html'), `<!doctype html><title>${id}</title><p>${id}</p>`)
  await fs.writeFile(join(dir, 'cli.mjs'), '')
  await fs.writeFile(join(dir, 'backend.mjs'), LIFE_BACKEND)
  await fs.writeFile(join(dir, 'options.json'), JSON.stringify({ ...options, version }))
  await fs.writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id,
      name: id,
      version,
      hostApi: 0,
      capabilities: [],
      strip: [{ id: 'main', title: id, action: 'panel' }],
      commands: [{ name: id, entry: 'cli.mjs', title: 'Nothing' }],
      api: ['run', 'who', 'note', ...(options.serves ?? [])],
      ...(calls ? { calls } : {}),
      ...(subscribe ? { events: { subscribe } } : {}),
      backend: { entry: 'backend.mjs', mode: 'with-pomade', ...(stopGraceMs !== undefined ? { stopGraceMs } : {}) }
    })
  )
  return dir
}

/** The backend of a life app, as the spec sees it. */
export class LifeBackend {
  private readonly pids = new Set<number>()

  constructor(
    private readonly userDataDir: string,
    readonly id: string
  ) {}

  async lines(what?: LifeLine['what']): Promise<LifeLine[]> {
    const text = await fs.readFile(join(this.userDataDir, 'app-state', this.id, 'life.jsonl'), 'utf8').catch(() => '')
    const lines = text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as LifeLine)
    for (const l of lines) this.pids.add(l.pid)
    return what ? lines.filter((l) => l.what === what) : lines
  }

  /** The pid of the backend that is connected now, other than `not`. */
  async connected(not?: number): Promise<number> {
    let pid = 0
    await expect
      .poll(
        async () => {
          pid = (await this.lines('connected')).at(-1)?.pid ?? 0
          return pid !== 0 && pid !== not && alive(pid)
        },
        { timeout: 20_000 }
      )
      .toBe(true)
    return pid
  }

  /** Have the backend make one call of the kit's client; a refusal throws its code. */
  async run(platform: HostClient, path: string, ...args: unknown[]): Promise<unknown> {
    const r = (await platform.apps.call(this.id, 'run', { path, args: args as never })) as { ok: boolean; value?: unknown; code?: string }
    if (!r.ok) throw new Error(r.code)
    return r.value
  }

  /** Teardown: end whatever process of it is left. */
  async kill(): Promise<void> {
    await this.lines()
    for (const pid of this.pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
  }
}
