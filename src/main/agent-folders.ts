// Pomade — the agents of a workspace by its `Agents/` folder: the roster while the agents app does not
// answer (docs/modules/agents/agent-roster.md "Roster").

import { promises as fs, type Dirent } from 'node:fs'
import { join } from 'node:path'

/** A file by this name in a folder of `Agents/` says that an app keeps its own sessions there: no agent
 *  for the person to start. */
export const APP_FOLDER_MARKER = '.app-folder'

const exists = (path: string): Promise<boolean> =>
  fs.access(path).then(
    () => true,
    () => false
  )

/** The agent folders in `agentsDir`: those with a `CLAUDE.md`, but for `_shared`, templates and apps' own. */
export async function scanAgentFolders(agentsDir: string): Promise<{ id: string; name: string }[]> {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(agentsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const found: { id: string; name: string }[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const name = entry.name
    if (name === '_shared') continue
    if (name.toLowerCase().includes('template')) continue
    if (!(await exists(join(agentsDir, name, 'CLAUDE.md')))) continue
    if (await exists(join(agentsDir, name, APP_FOLDER_MARKER))) continue
    found.push({ id: name, name })
  }
  return found
}
