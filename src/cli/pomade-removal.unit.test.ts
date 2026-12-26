// E-052 — `pomade apps remove` / `unlink` stop what an app runs only once they could read that no
// copy of it is left. The login item is a plist in a temp folder under a test label that launchd
// never loaded, so the only trace of a teardown is that plist going.

import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { writeLoginItemsRecord } from '../main/app-teardown-core'
import { main } from './pomade'

const ID = 'quizlab'
let tmp: string
let ud: string
let plist: string
let saved: string | undefined

const MANIFEST = JSON.stringify({ id: ID, name: 'QuizLab', version: '0.1.0', hostApi: 0, capabilities: [], strip: [{ id: 'main', title: 'QuizLab', action: 'panel' }] })

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const out: string[] = []
  const code = await main(args, (l) => out.push(l), (l) => out.push(l))
  return { code, out: out.join('\n') }
}

beforeEach(async () => {
  tmp = await fs.realpath(await mkdtemp(join(tmpdir(), 'pomade-removal-')))
  ud = join(tmp, 'ud')
  saved = process.env.POMADE_USER_DATA
  process.env.POMADE_USER_DATA = ud
  const build = join(tmp, 'build')
  await fs.mkdir(build, { recursive: true })
  await fs.writeFile(join(build, 'manifest.json'), MANIFEST)
  await fs.writeFile(join(build, 'index.html'), '<!doctype html>')
  const prefix = `io.github.dd-voronov.pomade.test.unit${randomBytes(3).toString('hex')}.`
  const agentsDir = join(tmp, 'LaunchAgents')
  await fs.mkdir(agentsDir, { recursive: true })
  plist = join(agentsDir, `${prefix}${ID}.plist`)
  await fs.writeFile(plist, '<plist/>')
  expect((await run('apps', 'install', build)).code).toBe(0)
  await writeLoginItemsRecord(ud, { agentsDir, labelPrefix: prefix })
})

afterEach(async () => {
  await fs.chmod(join(ud, 'apps'), 0o755).catch(() => undefined)
  await fs.chmod(join(ud, 'app-links.json'), 0o644).catch(() => undefined)
  if (saved === undefined) delete process.env.POMADE_USER_DATA
  else process.env.POMADE_USER_DATA = saved
  await fs.rm(tmp, { recursive: true, force: true })
})

const plistThere = (): Promise<boolean> => fs.stat(plist).then(() => true, () => false)

describe('removing the last copy', () => {
  it('remove with no links file: the last copy — its login item goes', async () => {
    const r = await run('apps', 'remove', ID)
    expect(r).toMatchObject({ code: 0 })
    expect(r.out).toContain(`Removed ${ID}`)
    expect(r.out).not.toContain('Left')
    expect(await plistThere()).toBe(false)
  })

  it('remove with a links file that cannot be read: removed as asked, everything left running, and why', async () => {
    await fs.writeFile(join(ud, 'app-links.json'), JSON.stringify({ links: [] }))
    await fs.chmod(join(ud, 'app-links.json'), 0o000)
    const r = await run('apps', 'remove', ID)
    expect(r.code).toBe(0)
    expect(r.out).toContain(`Left ${ID}'s background job and keeper running: cannot read ${join(ud, 'app-links.json')}`)
    expect(r.out).toContain('EACCES')
    expect(r.out).toContain(`Removed ${ID}`)
    expect(await plistThere()).toBe(true)
  })

  it('unlink with an apps folder that cannot be read: unlinked as asked, everything left running, and why', async () => {
    await fs.writeFile(join(ud, 'app-links.json'), JSON.stringify({ links: [{ id: ID, target: join(tmp, 'build') }] }))
    await fs.chmod(join(ud, 'apps'), 0o000)
    const r = await run('apps', 'unlink', ID)
    expect(r.code).toBe(0)
    expect(r.out).toContain(`Left ${ID}'s background job and keeper running: cannot read ${join(ud, 'apps')}`)
    expect(r.out).toContain(`Unlinked ${ID}`)
    expect(await plistThere()).toBe(true)
    expect(JSON.parse(await fs.readFile(join(ud, 'app-links.json'), 'utf8'))).toMatchObject({ links: [] })
  })

  it('unlink with no installed copy left: its login item goes', async () => {
    await run('apps', 'remove', ID)
    await fs.writeFile(plist, '<plist/>')
    await fs.writeFile(join(ud, 'app-links.json'), JSON.stringify({ links: [{ id: ID, target: join(tmp, 'build') }] }))
    const r = await run('apps', 'unlink', ID)
    expect(r.out).toContain(`Unlinked ${ID}`)
    expect(await plistThere()).toBe(false)
  })
})

describe('a disabled app', () => {
  const file = (): string => join(ud, 'app-disabled.json')
  const disabled = async (): Promise<unknown> => (JSON.parse(await fs.readFile(file(), 'utf8')) as { disabled: unknown }).disabled
  beforeEach(() => fs.writeFile(file(), JSON.stringify({ disabled: [ID, 'other'] })))

  it('is marked in the list, and an install over it leaves it disabled', async () => {
    expect((await run('apps', 'list')).out).toMatch(/quizlab {2}0\.1\.0 {2}QuizLab {2}\[disabled\]/)
    const r = await run('apps', 'install', join(tmp, 'build'))
    expect(r.out).toContain("quizlab stays disabled: enable it in Pomade's Settings.")
    expect(await disabled()).toEqual([ID, 'other'])
  })

  it('removed, it is forgotten: installed again, it is enabled', async () => {
    await run('apps', 'remove', ID)
    expect(await disabled()).toEqual(['other'])
    expect((await run('apps', 'install', join(tmp, 'build'))).out).not.toContain('disabled')
  })

  it('keeps its mark while a copy of it is left', async () => {
    expect((await run('apps', 'link', join(tmp, 'build'))).out).toContain('quizlab stays disabled')
    expect((await run('apps', 'list')).out).toMatch(/quizlab {2}→ .*\[disabled\]/)
    await run('apps', 'remove', ID)
    expect(await disabled()).toEqual([ID, 'other'])
    await run('apps', 'unlink', ID)
    expect(await disabled()).toEqual(['other'])
  })

  it('a file that cannot be read is said, and left as it is', async () => {
    await fs.writeFile(file(), '{')
    const list = await run('apps', 'list')
    expect(list.code).toBe(0)
    expect(list.out).toContain('Cannot tell which apps are disabled')
    const r = await run('apps', 'remove', ID)
    expect(r.code).toBe(0)
    expect(r.out).toContain('Cannot tell which apps are disabled')
    expect(await fs.readFile(file(), 'utf8')).toBe('{')
  })
})
