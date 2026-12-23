// T-410 — what `pomade apps install` says about a new version: with a Pomade that stays on the
// version it runs, that the new one starts with Pomade's next start. The test stands in for that
// Pomade by holding the build as the registry does.

import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it } from 'vitest'

import { holdBuild, linkedBuild } from '../main/app-install-core'
import { main } from './pomade'

const ID = 'quizlab'
let tmp: string
let ud: string
let saved: string | undefined
let release: (() => void) | null = null

async function install(version: string): Promise<string> {
  const build = join(tmp, `build-${version}`)
  await fs.mkdir(build)
  await fs.writeFile(join(build, 'index.html'), '')
  await fs.writeFile(
    join(build, 'manifest.json'),
    JSON.stringify({ id: ID, name: 'QuizLab', version, hostApi: 0, capabilities: [], strip: [], backend: { entry: 'main.mjs', mode: 'with-pomade', update: 'next-start' } })
  )
  const out: string[] = []
  expect(await main(['apps', 'install', build], (l) => out.push(l), (l) => out.push(l))).toBe(0)
  return out.join('\n')
}

beforeEach(async () => {
  tmp = await fs.realpath(await mkdtemp(join(tmpdir(), 'pomade-next-start-')))
  ud = join(tmp, 'ud')
  saved = process.env.POMADE_USER_DATA
  process.env.POMADE_USER_DATA = ud
})

afterEach(async () => {
  release?.()
  release = null
  if (saved === undefined) delete process.env.POMADE_USER_DATA
  else process.env.POMADE_USER_DATA = saved
  await fs.rm(tmp, { recursive: true, force: true })
})

it('names the version that waits and the one that runs, over several updates; the running build stays', async () => {
  expect(await install('1.0.0')).not.toContain('next start: the running')
  const first = (await linkedBuild(ud, ID))!
  release = holdBuild(first)
  expect(await install('1.1.0')).toContain("1.1.0 starts with Pomade's next start: the running Pomade stays on 1.0.0.")
  expect(await install('1.2.0')).toContain("1.2.0 starts with Pomade's next start: the running Pomade stays on 1.0.0.")
  expect(await fs.readdir(join(ud, 'apps', '.builds'))).toHaveLength(2)
  expect((await fs.stat(first)).isDirectory()).toBe(true)
})

it('says nothing with no Pomade running', async () => {
  await install('1.0.0')
  expect(await install('1.1.0')).not.toContain('the running Pomade')
})
