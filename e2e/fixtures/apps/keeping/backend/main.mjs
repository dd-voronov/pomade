// E-052 test always-on backend (a launchd login item in the spec, with a test label): keeps its
// keeper running and two sessions in it, `one` and `two`, each a long sleep. It reports to
// `<POMADE_HOME>/e052-keeping.json`: its pid, the keeper's pid and each session's pid (the shim
// that leads the session's process group).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { connectKeeper, pomadeHome, startKeeper } from 'pomade-kit/node'

const home = pomadeHome()
const appId = process.env.POMADE_APP_ID
const report = { backend: process.pid, keeper: null, sessions: {}, error: null }
const write = () => writeFileSync(join(home, `${appId}.json`), JSON.stringify(report))
write()

process.on('SIGTERM', () => process.exit(0))
setInterval(() => {}, 60000)

const started = await startKeeper({ entry: new URL('./keeper.mjs', import.meta.url).pathname })
if (started.status === 'running') {
  report.keeper = started.pid
  const key = readFileSync(process.env.POMADE_APP_KEY_FILE, 'utf8').trim()
  const r = await connectKeeper({ socketPath: process.env.POMADE_KEEPER_SOCKET, app: appId, role: 'owner', key })
  if (r.status === 'connected') {
    for (const id of ['one', 'two']) {
      // A restarted backend finds them running: the keeper refuses a running id.
      await r.keeper.spawn({ id, title: `Sleeper ${id}`, argv: ['/bin/sleep', '600'], cwd: home }).catch(() => undefined)
    }
    for (const s of await r.keeper.list()) report.sessions[s.id] = s.pid
    r.keeper.close()
  } else report.error = JSON.stringify(r)
} else report.error = started.reason
write()
