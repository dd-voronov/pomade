// T-413 — a request says who called, from the connection alone.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppManifest } from '@shared/app-manifest'

const manifests: Record<string, Partial<AppManifest>> = {
  notes: { api: ['add'], calls: [] },
  reader: { api: [], calls: ['notes', 'asleep'] },
  asleep: { api: ['ping'], calls: [] }
}
vi.mock('./app-registry', () => {
  const manifest = (id: string): Partial<AppManifest> | null => manifests[id] ?? null
  return {
    appManifest: manifest,
    backendManifest: manifest,
    isDisabled: (id: string) => id === 'asleep',
    findApp: () => ({ unavailable: 'The app is disabled in Settings' })
  }
})

const { callAppApi, callFromApp, callFromPlatform, respond, serveApi } = await import('./app-broker')

const seen: unknown[] = []
beforeEach(() => {
  seen.length = 0
  serveApi('s1', 'notes', true, (id, caller, method, params) => {
    seen.push({ ...caller, method, params })
    respond('s1', id, { ok: true, value: {} })
  })
})

describe('a disabled app', () => {
  it('is refused as an app that is not there, with the reason, though its backend still serves', async () => {
    serveApi('s2', 'asleep', true, () => seen.push('served'))
    const refusal = { ok: false, error: { code: 'app-absent', message: 'The app "asleep" is not available: The app is disabled in Settings' } }
    expect(await callFromApp('reader', 'backend', { app: 'asleep', method: 'ping' })).toEqual(refusal)
    expect(await callFromPlatform({ app: 'asleep', method: 'ping' })).toEqual(refusal)
    expect(await callAppApi('asleep', 'ping')).toBeNull()
    expect(seen).toEqual([])
  })
})

describe('the caller of a request', () => {
  it('is the kind the connection has: frame, command, backend, or Pomade itself', async () => {
    const call = { app: 'notes', method: 'add' }
    await callFromApp('reader', 'frame', call)
    await callFromApp('reader', 'command', call)
    await callFromApp('reader', 'backend', call)
    await callFromPlatform(call)
    await callAppApi('notes', 'add')
    expect(seen).toEqual([
      { from: 'reader', client: 'frame', method: 'add', params: {} },
      { from: 'reader', client: 'command', method: 'add', params: {} },
      { from: 'reader', client: 'backend', method: 'add', params: {} },
      { from: 'pomade', client: 'command', method: 'add', params: {} },
      { from: 'pomade', client: 'pomade', method: 'add', params: {} }
    ])
  })

  it('is never what the call says: its own `client` and `from` are dropped', async () => {
    await callFromApp('reader', 'command', { app: 'notes', method: 'add', client: 'frame', from: 'pomade' })
    expect(seen).toEqual([{ from: 'reader', client: 'command', method: 'add', params: {} }])
  })
})
