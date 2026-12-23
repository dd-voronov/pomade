import { describe, expect, it } from 'vitest'

import { launchSpec } from './app-commands-core'
import { POWER_OFF_MS, reopenCommand, startsAgain } from './quit-reopen'

describe('startsAgain', () => {
  const NOW = 1_000_000_000
  it.each([
    ['a plain quit', false, null, false],
    ['asked to open during the quit', true, null, true],
    ['asked, but the Mac is logging out', true, NOW - 20_000, false],
    ['a logout nobody asked anything in', false, NOW - 20_000, false],
    ['asked, long after a logout that was given up', true, NOW - POWER_OFF_MS - 1, true]
  ])('%s', (_name, asked, powerOffAt, again) => {
    expect(startsAgain(asked, powerOffAt, NOW)).toBe(again)
  })
})

describe('reopenCommand', () => {
  const ENV = { HOME: '/Users/me', PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', ELECTRON_RENDERER_URL: 'http://localhost:5173', POMADE_TAB_ID: 't1' }

  it('the installed Pomade: through macOS, handing no environment on', () => {
    const spec = launchSpec('/Applications/Pomade.app/Contents/MacOS/Pomade', ['x'], { POMADE_MAIN_WORKSPACE: '/w' }, true, '/')
    expect(reopenCommand(spec, ENV, '/w2')).toEqual({ argv: ['/usr/bin/open', '-a', '/Applications/Pomade.app'], env: {} })
  })

  it('a dev Pomade: directly, with its inputs and the workspace open now, without its dev server', () => {
    const inputs = { POMADE_MAIN_WORKSPACE: '/w', POMADE_MAIN_USER_DATA: '/ud', NODE_ENV: 'test' }
    const spec = launchSpec('/e/Electron', ['/e/Electron', '--inspect=0', 'out/main.js'], inputs, false, '/repo')
    expect(reopenCommand(spec, ENV, '/w2')).toEqual({
      argv: ['/e/Electron', '/repo/out/main.js'],
      env: { HOME: '/Users/me', PATH: '/bin', ...inputs, POMADE_MAIN_WORKSPACE: '/w2' }
    })
    expect(reopenCommand(spec, ENV, null).env.POMADE_MAIN_WORKSPACE).toBe('/w')
  })
})
