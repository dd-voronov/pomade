// An app's backend that runs agents itself, without a terminal, for `git-app-sessions.spec.ts`: this
// process with two crewmates under it, each a process that runs a command when told to — as an
// agent's own shell call does. IPC: it tells `{ pids }` once both stand; `{ id, mate, args, cwd, env }`
// runs `node <args>` (`mate` 0 or 1 = by that crewmate, null = by the backend itself) and answers
// `{ id, stdout, stderr }`. It ends with its parent.
import { fork, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const run = ({ id, args, cwd, env }) => {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' })
  process.send({ id, stdout: r.stdout, stderr: r.stderr })
}

process.on('disconnect', () => process.exit(0))
if (process.argv[2] === 'crewmate') {
  process.on('message', run)
} else {
  const mates = [0, 1].map(() => fork(fileURLToPath(import.meta.url), ['crewmate']))
  for (const m of mates) m.on('message', (answer) => process.send(answer))
  process.on('message', (msg) => (msg.mate === null ? run(msg) : mates[msg.mate].send(msg)))
  process.send({ pids: mates.map((m) => m.pid) })
}
