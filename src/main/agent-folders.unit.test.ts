import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it } from 'vitest'

import { APP_FOLDER_MARKER, scanAgentFolders } from './agent-folders'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'pomade-agent-folders-'))
})
afterEach(() => fs.rm(dir, { recursive: true, force: true }))

async function folder(name: string, ...files: string[]): Promise<void> {
  await fs.mkdir(join(dir, name))
  for (const file of files) await fs.writeFile(join(dir, name, file), '')
}

it('lists folders with a CLAUDE.md, not `_shared`, a template or an app\'s own folder', async () => {
  await folder('claude-coder', 'CLAUDE.md')
  await folder('Crew-agent', 'CLAUDE.md', APP_FOLDER_MARKER)
  await folder('_shared', 'CLAUDE.md')
  await folder('agent-Template', 'CLAUDE.md')
  await folder('notes')
  await fs.writeFile(join(dir, 'CLAUDE.md'), '')
  expect(await scanAgentFolders(dir)).toEqual([{ id: 'claude-coder', name: 'claude-coder' }])
})

it('is empty without the folder', async () => {
  expect(await scanAgentFolders(join(dir, 'none'))).toEqual([])
})
