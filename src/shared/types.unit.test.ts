// Pomade — the tunables in types.ts whose value is a promise to the user, pinned: the e2e specs run them short.

import { describe, expect, it } from 'vitest'

import { SESSION_BIND_WINDOW_MS } from './types'

describe('the session bind window', () => {
  it('is 30 s each way (session-capture.spec.ts waits out a shorter one)', () => {
    expect(SESSION_BIND_WINDOW_MS).toBe(30_000)
  })
})
