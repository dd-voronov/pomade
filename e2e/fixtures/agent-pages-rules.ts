// Pomade e2e — the rules for agents' pages over the real engine and the real connection guard, inside
// Electron's main process. Nothing in Pomade uses them by itself, so a spec bundles this file
// (`bundleForMain`) and loads it into the main process it tests; it is never part of the app's build.

import { join } from 'node:path'

import { app } from 'electron'

import type { TaskBrowsers } from '../../src/main/agent-pages/ported/core/browser/taskBrowsers'

export interface RulesUnderTest {
  browsers: TaskBrowsers
  /** One line for each thing the rules put on a task's timeline. */
  notes: string[]
  /** The tasks whose page the Owner returned. */
  returned: string[]
  /** Every window that came onto the screen since the rules started. */
  shown: string[]
}

/** Start the rules; pictures and sign-ins go into `folder`. */
export async function startRules(folder: string): Promise<RulesUnderTest> {
  const [{ createTaskBrowserHost }, { TaskBrowsers: Rules }, { WebSignIns }] = await Promise.all([
    import('../../src/main/agent-pages/host/taskBrowser'),
    import('../../src/main/agent-pages/ported/core/browser/taskBrowsers'),
    import('../../src/main/agent-pages/ported/core/browser/webSignIns')
  ])
  const notes: string[] = []
  const returned: string[] = []
  const shown: string[] = []
  app.on('browser-window-created', (_event, win) => {
    win.on('show', () => shown.push(win.webContents.getURL()))
  })
  const browsers = new Rules({
    host: createTaskBrowserHost(),
    command: () => 'pages',
    evidenceDir: (task) => join(folder, task),
    signIns: new WebSignIns(join(folder, 'sign-ins')),
    max: 4,
    note: (_task, text) => notes.push(text),
    onReturned: (task) => returned.push(task)
  })
  return { browsers, notes, returned, shown }
}
