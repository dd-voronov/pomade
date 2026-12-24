import { expect, it, vi } from 'vitest'

import { docsFree, docsHeld, holdDocs, registerDocChannel, type DocChannel } from './doc-buffers'

it('saves wait for the last hold, and every document then looks at the disk', async () => {
  const checkDisk = vi.fn(async () => {})
  const off = registerDocChannel({ tabId: 't', checkDisk } as unknown as DocChannel)
  await docsFree()
  const [first, second] = [holdDocs(), holdDocs()]
  const free = vi.fn()
  const waiting = docsFree().then(free)
  first()
  first()
  await Promise.resolve()
  expect([docsHeld(), free.mock.calls.length, checkDisk.mock.calls.length]).toEqual([true, 0, 0])
  second()
  await waiting
  expect([docsHeld(), free.mock.calls.length, checkDisk.mock.calls.length]).toEqual([false, 1, 1])
  off()
})
