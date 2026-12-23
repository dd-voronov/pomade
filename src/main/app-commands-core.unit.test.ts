import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { SHIM_MARKER, launchSpec, rendererProblem, resolvePomadeHome, shimText, terminalEnv } from './app-commands-core'

describe('Pomade home', () => {
  it('stable ~/.pomade, dev ~/.pomade-dev; POMADE_MAIN_HOME wins; off under test without it', () => {
    expect(resolvePomadeHome({}, 'stable', '/Users/u')).toBe('/Users/u/.pomade')
    expect(resolvePomadeHome({}, 'dev', '/Users/u')).toBe('/Users/u/.pomade-dev')
    expect(resolvePomadeHome({ POMADE_MAIN_HOME: '/t/h' }, 'stable', '/Users/u')).toBe('/t/h')
    expect(resolvePomadeHome({ NODE_ENV: 'test' }, 'dev', '/Users/u')).toBeNull()
    expect(resolvePomadeHome({ NODE_ENV: 'test', POMADE_MAIN_HOME: '/t/h' }, 'dev', '/Users/u')).toBe('/t/h')
    expect(resolvePomadeHome({ NODE_ENV: 'test', POMADE_MAIN_HOME: '/Users/u/.pomade' }, 'dev', '/Users/u')).toBeNull()
    expect(resolvePomadeHome({ NODE_ENV: 'test', POMADE_MAIN_HOME: '/Users/u/.pomade-dev' }, 'dev', '/Users/u')).toBeNull()
    expect(resolvePomadeHome({ NODE_ENV: 'test', POMADE_MAIN_HOME: '/Users/u/.pomade-e2e-x' }, 'dev', '/Users/u')).toBe('/Users/u/.pomade-e2e-x')
  })

  it.each([
    ['stable', '/Users/u/.pomade'],
    ['dev', '/Users/u/.pomade-dev']
  ] as const)("a %s Pomade never takes a terminal's POMADE_HOME", (flavor, own) => {
    for (const inherited of ['/Users/u/.pomade', '/Users/u/.pomade-dev', '/t/h']) {
      expect(resolvePomadeHome({ POMADE_HOME: inherited }, flavor, '/Users/u')).toBe(own)
      expect(resolvePomadeHome({ NODE_ENV: 'test', POMADE_HOME: inherited }, flavor, '/Users/u')).toBeNull()
    }
  })
})

describe('shims', () => {
  it('set the identity and exec the program with the arguments', () => {
    const text = shimText({ label: 'x1 (app x1)', env: { A: "it's", B: '/p q' }, argv: ['/bin/node', '/app/cli.js'] })
    expect(text.split('\n')).toEqual([
      '#!/bin/sh',
      `${SHIM_MARKER} — x1 (app x1). Written by Pomade; rewritten whenever its apps change.`,
      `A='it'\\''s' B='/p q' exec '/bin/node' '/app/cli.js' "$@"`,
      ''
    ])
  })

  it('run the fallback entry once the entry is gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pomade-shim-'))
    try {
      const file = (name: string): string => join(dir, name)
      await writeFile(file('held.sh'), 'echo "held $A $1"\n')
      await writeFile(file('new.sh'), 'echo "new $A $1"\n')
      await writeFile(file('shim'), shimText({ label: 'x', env: { A: 'a b' }, argv: ['/bin/sh', file('held.sh')], fallbackEntry: file('new.sh') }))
      const run = (): string => execFileSync('/bin/sh', [file('shim'), 'c d'], { encoding: 'utf8' })
      expect(run()).toBe('held a b c d\n')
      await rm(file('held.sh'))
      expect(run()).toBe('new a b c d\n')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('launch record and terminal env', () => {
  it('a packaged Pomade opens its bundle; a dev one reruns itself with its POMADE_* env', () => {
    expect(launchSpec('/Applications/Pomade.app/Contents/MacOS/Pomade', ['x'], {}, true, '/u')).toEqual({
      argv: ['/usr/bin/open', '-a', '/Applications/Pomade.app'],
      env: {}
    })
    expect(
      launchSpec(
        '/e/Electron',
        ['/e/Electron', '-r', '/pw/loader.js', '--inspect=0', '--remote-debugging-port=0', '/out/main/index.js'],
        { POMADE_MAIN_HOME: '/h', NODE_ENV: 'test', HOME: '/u' },
        false,
        '/u'
      )
    ).toEqual({ argv: ['/e/Electron', '/out/main/index.js'], env: { POMADE_MAIN_HOME: '/h', NODE_ENV: 'test' } })
  })

  it('a dev Pomade records an absolute launch, so it starts from any folder', () => {
    expect(launchSpec('/e/Electron', ['/e/Electron', '.'], {}, false, '/Users/me/Pomade').argv).toEqual([
      '/e/Electron',
      '/Users/me/Pomade'
    ])
    expect(launchSpec('/e/Electron', ['/e/Electron', 'out/main/index.js'], {}, false, '/Users/me/Pomade').argv).toEqual([
      '/e/Electron',
      '/Users/me/Pomade/out/main/index.js'
    ])
    const env = { POMADE_DEV_APPS: 'apps/hello; /abs/quiz ;http://localhost:5173', ELECTRON_RENDERER_URL: 'http://localhost:5173' }
    expect(launchSpec('/e/Electron', ['/e/Electron', '.'], env, false, '/Users/me/Pomade').env).toEqual({
      POMADE_DEV_APPS: '/Users/me/Pomade/apps/hello;/abs/quiz;http://localhost:5173'
    })
  })

  it('a dev Pomade without its dev server needs the built renderer', () => {
    const built = (p: string): boolean => p === '/out/renderer/index.html'
    expect(rendererProblem(false, undefined, '/out/renderer/index.html', built)).toBeNull()
    expect(rendererProblem(false, 'http://localhost:5173', '/x/index.html', built)).toBeNull()
    expect(rendererProblem(true, undefined, '/x/index.html', built)).toBeNull()
    expect(rendererProblem(false, undefined, '/x/index.html', built)).toContain('no built renderer at /x/index.html')
  })

  it("terminals get the command folder first on PATH, the home and the workspace", () => {
    expect(terminalEnv('/usr/bin', '/h', '/ws')).toEqual({ PATH: '/h/bin:/usr/bin', POMADE_HOME: '/h', POMADE_WORKSPACE: '/ws' })
    expect(terminalEnv(undefined, '/h', null)).toEqual({ PATH: '/h/bin', POMADE_HOME: '/h' })
    expect(terminalEnv('/usr/bin', null, '/ws')).toEqual({ POMADE_WORKSPACE: '/ws' })
  })
})
