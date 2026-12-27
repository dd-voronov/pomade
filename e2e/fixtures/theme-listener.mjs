// A program that asks its terminal about the theme, as an agent CLI does, and prints all it hears
// (e2e/terminal-theme-reports.spec.ts). `<name>` marks its lines, so several can share a spec.
//
//   node theme-listener.mjs <name>
//
// It asks for the colours and light or dark, last for the device attributes, and switches the reports on
// (mode 2031). Keys: `a` asks again, `o` / `s` switch the reports off / on, `q` ends it properly.

const name = process.argv[2]
const ASK = '\x1b]10;?\x1b\\\x1b]11;?\x07\x1b[?996n\x1b[?2031$p\x1b[c'
const say = (text) => process.stdout.write(`${name} ${text}\r\n`)

process.stdin.setRawMode(true)
process.stdin.on('data', (bytes) => {
  // A key, or one or more answers, each starting with an ESC.
  for (const heard of bytes.toString('latin1').split(/(?=\x1b[[\]])/)) {
    if (heard === 'a') process.stdout.write(ASK)
    else if (heard === 'o') process.stdout.write('\x1b[?2031l', () => say('off'))
    else if (heard === 's') process.stdout.write('\x1b[?2031h', () => say('on'))
    else if (heard === 'q') process.stdout.write('\x1b[?2031l', () => process.exit(0))
    else say(`hears ${heard.replaceAll('\x1b', '^')}.`)
  }
})
process.stdout.write(`\x1b[?2031h${ASK}`)
say(`runs as ${process.pid}.`)
