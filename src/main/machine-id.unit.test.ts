import { afterEach, describe, expect, it } from 'vitest'

import { machineId } from './machine-id'

afterEach(() => {
  delete process.env['POMADE_TEST_MACHINE_ID']
})

describe('machineId', () => {
  it('is one short, plain folder name for this Mac', async () => {
    const id = await machineId()
    expect(id).toMatch(/^[0-9a-f]{12}$/)
    expect(await machineId()).toBe(id)
  })

  it('a test can be another Mac', async () => {
    process.env['POMADE_TEST_MACHINE_ID'] = 'mac-b'
    expect(await machineId()).toBe('mac-b')
  })
})
