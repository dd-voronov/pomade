import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MAIN_ENV, crossFlavorInput, stableWorkspaceIs, stripOtherBin, takeMainInputs } from './main-inputs-core'

const HOME = '/Users/u'
const APP_DATA = '/Users/u/Library/Application Support'

describe("main's inputs", () => {
  it("takes the POMADE_MAIN_* inputs out, drops what a Pomade terminal or client carries, keeps the test hooks and the rest", () => {
    const env: Record<string, string | undefined> = {
      // A terminal of the installed Pomade, and a backend's identity.
      POMADE_HOME: '/Users/u/.pomade',
      POMADE_WORKSPACE: '/Users/u/ws',
      POMADE_TAB_ID: 't1',
      POMADE_PROJECT_ID: 'p1',
      POMADE_APP_ID: 'pomade-runner',
      POMADE_APP_KEY_FILE: '/k',
      POMADE_CLIENT: 'backend',
      POMADE_SOCKET: '/s',
      POMADE_APP_STATE: '/st',
      POMADE_KEEPER_SOCKET: '/ks',
      POMADE_USER_DATA: '/ud',
      POMADE_SHELL_RC: '/rc',
      POMADE_LAUNCH_AGENTS: '/la',
      POMADE_LAUNCHD_PREFIX: 'x.',
      POMADE_ZDOTDIR: '/z',
      // Main's own.
      POMADE_MAIN_HOME: '/t/home',
      POMADE_MAIN_WORKSPACE: '/t/ws',
      POMADE_MAIN_USER_DATA: '/t/ud',
      POMADE_MAIN_SHELL_RC: '/t/rc',
      POMADE_MAIN_LAUNCH_AGENTS: '/t/la',
      POMADE_MAIN_LAUNCHD_PREFIX: 'io.github.dd-voronov.pomade.test.x.',
      POMADE_ALLOW_STABLE_WORKSPACE: '1',
      POMADE_MAIN_UNKNOWN: 'x',
      // Test hooks and everything else.
      POMADE_TEST_POLL_MS: '50',
      POMADE_DEV_APPS: '/apps/a',
      POMADE_BUNDLED_APPS: '/b',
      POMADE_PICK_ROOT: '/pr',
      POMADE_PICK_PATH: '/pp',
      POMADE: '1',
      PATH: '/usr/bin',
      NODE_ENV: 'test'
    }
    expect(takeMainInputs(env)).toEqual({
      POMADE_MAIN_HOME: '/t/home',
      POMADE_MAIN_WORKSPACE: '/t/ws',
      POMADE_MAIN_USER_DATA: '/t/ud',
      POMADE_MAIN_SHELL_RC: '/t/rc',
      POMADE_MAIN_LAUNCH_AGENTS: '/t/la',
      POMADE_MAIN_LAUNCHD_PREFIX: 'io.github.dd-voronov.pomade.test.x.',
      POMADE_ALLOW_STABLE_WORKSPACE: '1'
    })
    expect(env).toEqual({
      POMADE_TEST_POLL_MS: '50',
      POMADE_DEV_APPS: '/apps/a',
      POMADE_BUNDLED_APPS: '/b',
      POMADE_PICK_ROOT: '/pr',
      POMADE_PICK_PATH: '/pp',
      POMADE: '1',
      PATH: '/usr/bin',
      NODE_ENV: 'test'
    })
  })

  it('under test only, POMADE_HOME / POMADE_WORKSPACE / POMADE_USER_DATA stand in for an absent input; POMADE_MAIN_* wins', () => {
    const old = { POMADE_HOME: '/t/old-home', POMADE_WORKSPACE: '/t/old-ws', POMADE_USER_DATA: '/t/old-ud', POMADE_SHELL_RC: '/t/rc' }
    const test: Record<string, string | undefined> = { ...old, NODE_ENV: 'test' }
    expect(takeMainInputs(test)).toEqual({ POMADE_MAIN_HOME: '/t/old-home', POMADE_MAIN_WORKSPACE: '/t/old-ws', POMADE_MAIN_USER_DATA: '/t/old-ud' })
    expect(test).toEqual({ NODE_ENV: 'test' })

    const run: Record<string, string | undefined> = { ...old }
    expect(takeMainInputs(run)).toEqual({})
    expect(run).toEqual({})

    const both: Record<string, string | undefined> = { ...old, NODE_ENV: 'test', POMADE_MAIN_HOME: '/t/home', POMADE_MAIN_WORKSPACE: ' ' }
    expect(takeMainInputs(both)).toEqual({ POMADE_MAIN_HOME: '/t/home', POMADE_MAIN_WORKSPACE: '/t/old-ws', POMADE_MAIN_USER_DATA: '/t/old-ud' })
    expect(both).toEqual({ NODE_ENV: 'test' })
  })

  it('a blank input is no input', () => {
    const env: Record<string, string | undefined> = { POMADE_MAIN_HOME: ' ', POMADE_MAIN_WORKSPACE: '' }
    expect(takeMainInputs(env)).toEqual({})
    expect(env).toEqual({})
  })

  it('names every input POMADE_MAIN_*, but the opt-in to the stable workspace', () => {
    for (const [key, name] of Object.entries(MAIN_ENV)) {
      if (key !== 'allowStableWorkspace') expect(name).toMatch(/^POMADE_MAIN_/)
    }
  })
})

describe('PATH', () => {
  const path = '/Users/u/.pomade/bin:/opt/homebrew/bin:/Users/u/.pomade-dev/bin:/usr/bin'

  it.each([
    ['dev', '/opt/homebrew/bin:/Users/u/.pomade-dev/bin:/usr/bin'],
    ['stable', '/Users/u/.pomade/bin:/opt/homebrew/bin:/usr/bin']
  ] as const)("a %s Pomade drops the other one's command folder", (flavor, want) => {
    expect(stripOtherBin(path, flavor, HOME)).toBe(want)
  })

  it('matches however the entry is spelled, and keeps every other entry as it was', () => {
    expect(stripOtherBin('/Users/u/.pomade/bin/:/USERS/U/.Pomade/bin:/Users/u/.pomade/../.pomade/bin::/a/./b', 'dev', HOME)).toBe(':/a/./b')
    expect(stripOtherBin('/Users/u/.pomade/binx:/Users/u/.pomade:/t/.pomade/bin', 'dev', HOME)).toBe('/Users/u/.pomade/binx:/Users/u/.pomade:/t/.pomade/bin')
    expect(stripOtherBin(undefined, 'dev', HOME)).toBeUndefined()
  })
})

describe('the flavor guard', () => {
  it.each([
    // [flavor, variable, value, refused]
    ['dev', MAIN_ENV.home, '/Users/u/.pomade', true],
    ['dev', MAIN_ENV.home, '/Users/u/.Pomade/sub', true],
    ['dev', MAIN_ENV.home, '/Users/u/Library/Application Support/Pomade', true],
    ['dev', MAIN_ENV.userData, '/Users/u/Library/Application Support/Pomade', true],
    ['dev', MAIN_ENV.userData, '/Users/u/library/application support/POMADE', true],
    ['dev', MAIN_ENV.userData, '/Users/u/.pomade', true],
    ['dev', MAIN_ENV.home, '/Users/u/.pomade-dev', false],
    ['dev', MAIN_ENV.userData, '/Users/u/Library/Application Support/pomade-dev', false],
    ['dev', MAIN_ENV.home, '/var/folders/x/T/home', false],
    ['stable', MAIN_ENV.home, '/Users/u/.pomade-dev', true],
    ['stable', MAIN_ENV.userData, '/Users/u/Library/Application Support/pomade-dev', true],
    ['stable', MAIN_ENV.home, '/Users/u/.pomade', false],
    ['stable', MAIN_ENV.userData, '/Users/u/Library/Application Support/Pomade', false],
    ['stable', MAIN_ENV.home, '/var/folders/x/T/home', false]
  ] as const)('a %s Pomade given %s=%s: refused %s', (flavor, name, value, refused) => {
    const why = crossFlavorInput({ [name]: value }, flavor, HOME, APP_DATA)
    if (refused) expect(why).toMatch(new RegExp(`refused ${name}=.* the ${flavor === 'dev' ? 'stable' : 'dev'} Pomade's; quitting`))
    else expect(why).toBeNull()
  })

  it('looks only at the home and user-data inputs', () => {
    expect(crossFlavorInput({ [MAIN_ENV.workspace]: '/Users/u/.pomade', [MAIN_ENV.shellRc]: '/Users/u/.pomade/rc' }, 'dev', HOME, APP_DATA)).toBeNull()
    expect(crossFlavorInput({}, 'dev', HOME, APP_DATA)).toBeNull()
  })
})

describe("the installed Pomade's workspace", () => {
  let tmp: string
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 't346-'))
    await mkdir(join(tmp, 'home', '.pomade'), { recursive: true })
    await mkdir(join(tmp, 'ws'))
    await mkdir(join(tmp, 'other'))
    await symlink(join(tmp, 'ws'), join(tmp, 'link'))
  })
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true })
  })

  it('is what its pointer names, compared by realpath', async () => {
    const home = join(tmp, 'home')
    await writeFile(join(home, '.pomade', 'workspace'), `${join(tmp, 'link')}\n`)
    expect(await stableWorkspaceIs(join(tmp, 'ws'), home)).toBe(join(tmp, 'link'))
    expect(await stableWorkspaceIs(join(tmp, 'ws/'), home)).toBe(join(tmp, 'link'))
    expect(await stableWorkspaceIs(join(tmp, 'link'), home)).toBe(join(tmp, 'link'))
    expect(await stableWorkspaceIs(join(tmp, 'other'), home)).toBeNull()
  })

  it('is none without a pointer', async () => {
    const home = join(tmp, 'home')
    expect(await stableWorkspaceIs(join(tmp, 'ws'), home)).toBeNull()
    await writeFile(join(home, '.pomade', 'workspace'), '\n')
    expect(await stableWorkspaceIs(join(tmp, 'ws'), home)).toBeNull()
  })
})
