// Pomade e2e — a stand-in for claude's full-screen interface, as far as a text sent to it is concerned
// (T-382). It draws what claude 2.1.354 draws — the title, the composer between two rules with its gray
// placeholder, a permission dialog, "draft stashed" — and reads its terminal raw, like claude: a
// bracketed paste is one text, Enter submits the composer, Ctrl+S sets a draft aside and the next
// submission puts it back, and in a dialog Enter picks the highlighted option. A text that starts with "!" is run as a shell command (here: only logged), and an Enter after a
// trailing "\" is a line break.
//
// Every message, every paste into the composer and every dialog answer goes to `$CLAUDE_TUI_LOG`, one JSON
// line each — the spec's oracle: what the agent got, not what the screen shows. A message of these words is also an order:
//   /work   a turn that lasts until /done; messages meanwhile are queued, and logged when it ends
//   /ask    a permission dialog; Enter answers "yes", Esc "no", and the turn is over
//   /menu   a screen without the composer; Esc leaves it
//   /exit   quit
// `--resume <id>` goes on with that session. In a folder with a `.untrusted` file it asks before anything
// else, like claude's folder-trust dialog. `$CLAUDE_TUI_AGENT` names the agent in its messages' log lines.
// SIGUSR1 opens the permission dialog too, without anything typed. The first message of a session
// writes its transcript, as claude does.
//
// `$CLAUDE_TUI_START_MS` makes it start slowly, as claude and codex do on a cold start: it draws nothing
// and leaves its terminal as the shell left it — cooked, where an Enter is a new line — for that long, then
// turns raw and draws. `$CLAUDE_TUI_LOOK=codex` draws codex's screen instead (codex-cli 0.153.2, as far as
// the agent scanner reads it: the composer "›" with its faint placeholder and its footer, the permission
// dialog); it keys like claude, but has no Ctrl+S.
//
// What it cannot show: whether a real agent could use the message. It logs the text and never opens a file
// named in it. So when a feature's message to a session names a file, its spec also opens that path from the
// session's own folder (a tab's cwd, usually the project's folder): a path relative to the workspace arrives
// intact and is not found there.

import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const log = (entry) => appendFileSync(process.env.CLAUDE_TUI_LOG, `${JSON.stringify(entry)}\n`)
const store = join(process.env.CLAUDE_TUI_STORE, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))

const codex = process.env.CLAUDE_TUI_LOOK === 'codex'
let draft = ''
let stash = null
let screen = existsSync('.untrusted') ? 'ask' : 'composer'
let working = false
let queued = []
const resumed = process.argv.indexOf('--resume')
let session = resumed === -1 ? null : process.argv[resumed + 1]
const transcript = []

const RULE = '─'.repeat(60)

function drawCodex() {
  const rows = transcript.slice(-6)
  if (screen === 'ask') rows.push('Would you like to run the following command?', '', '  $ touch x', '', '› 1. Yes, proceed (y)', '  2. No (esc)', '', 'Press enter to confirm or esc to cancel')
  else if (screen === 'menu') rows.push('Select Model', '', '› 1. default', '  2. other', '', 'press enter to confirm or esc to go back')
  else {
    const shown = draft === '' ? '\x1b[2mAsk Codex to do anything\x1b[22m' : draft.replace(/\n/g, '\r\n  ')
    rows.push('', `› ${shown}`, '', '  ? for shortcuts')
  }
  process.stdout.write(`\x1b[2J\x1b[H${rows.join('\r\n')}`)
}

function draw() {
  if (codex) return drawCodex()
  const rows = transcript.slice(-6)
  if (screen === 'ask') rows.push(RULE, ' Bash command', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel')
  else if (screen === 'menu') rows.push(' Select model', '', ' ❯ 1. Default', '   2. Other', '', ' enter to save · esc to cancel')
  else {
    const shown = draft === '' ? '\x1b[38;2;95;95;95mTry "fix lint errors"\x1b[39m' : draft.replace(/\n/g, '\r\n  ')
    rows.push(stash === null ? '' : '          draft stashed', RULE, `❯ ${shown}`, RULE, '  ? for shortcuts')
  }
  process.stdout.write(`\x1b]0;${working && screen !== 'ask' ? '◐' : '✳'} Claude\x07\x1b[2J\x1b[H${rows.join('\r\n')}`)
}

function got(message) {
  log({ message, agent: process.env.CLAUDE_TUI_AGENT, resumed: resumed === -1 ? undefined : session })
  transcript.push(`> ${message.split('\n')[0].slice(0, 40)}`)
  if (session === null && !message.startsWith('/')) {
    session = randomUUID()
    mkdirSync(store, { recursive: true })
    const line = { type: 'user', message: { role: 'user', content: message }, timestamp: new Date().toISOString() }
    appendFileSync(join(store, `${session}.jsonl`), `${JSON.stringify(line)}\n`)
  }
}

function submit() {
  if (draft.endsWith('\\')) {
    draft = `${draft.slice(0, -1)}\n` // a line break, as claude takes it
    return
  }
  if (draft.startsWith('!')) {
    log({ shell: draft.slice(1) })
    draft = ''
    return
  }
  const message = draft.trim()
  draft = stash ?? ''
  stash = null
  if (message === '/exit') {
    process.stdout.write('\x1b[2J\x1b[H\x1b[?2004l')
    process.exit(0)
  } else if (message === '/work') working = true
  else if (message === '/done') {
    working = false
    for (const m of queued.splice(0)) got(m)
  } else if (message === '/ask') screen = 'ask'
  else if (message === '/menu') screen = 'menu'
  else if (message !== '') {
    if (working) queued.push(message)
    else got(message)
  }
}

function key(k) {
  if (screen === 'ask') {
    if (k !== '\r' && k !== '\x1b') return
    log({ answered: k === '\r' ? 'yes' : 'no' })
    screen = 'composer'
    working = false
  } else if (screen === 'menu') {
    if (k === '\x1b') screen = 'composer'
  } else if (k === '\r') submit()
  else if (k === '\x13' && !codex) [draft, stash] = draft === '' ? [stash ?? '', null] : ['', draft]
  else if (k === '\x15') draft = ''
  else if (k >= ' ' && k !== '\x7f') draft += k
}

let pending = ''
function read(data) {
  pending += data
  while (pending !== '') {
    if (pending.startsWith('\x1b[200~')) {
      const end = pending.indexOf('\x1b[201~')
      if (end === -1) break
      if (screen === 'composer') {
        draft += pending.slice(6, end)
        log({ pasted: pending.slice(6, end), agent: process.env.CLAUDE_TUI_AGENT })
      }
      pending = pending.slice(end + 6)
      continue
    }
    key(pending[0])
    pending = pending.slice(1)
  }
  draw()
}

function begin() {
  process.stdin.setRawMode(true)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', read)
  process.on('SIGUSR1', () => {
    screen = 'ask'
    draw()
  })
  process.stdout.write('\x1b[?2004h')
  draw()
}

log({ started: process.pid })
const startMs = Number(process.env.CLAUDE_TUI_START_MS ?? 0)
if (startMs > 0) setTimeout(begin, startMs)
else begin()
