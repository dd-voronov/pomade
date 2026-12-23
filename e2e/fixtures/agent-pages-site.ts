// Pomade e2e — the website the agent page specs open: a seed shop on a loopback port. `127.0.0.1` and
// `localhost` name the same server and are two sites to the browser, so a frame of the other one runs
// in a process of its own. It notes each request it got.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface SiteRequest {
  method: string
  path: string
  host: string
  userAgent: string
  cookie: string
}

/** A page whose colour, counters and controls tell whether it paints, runs and takes real input. */
const SHOP = `<!doctype html><title>Seed shop</title>
<style>
  body { margin: 0; font: 16px system-ui; height: 3000px }
  #swatch { width: 200px; height: 200px; background: rgb(200, 30, 30) }
  #bar { width: 300px }
  #spin { width: 20px; height: 20px; background: #06c; animation: go 1s linear infinite }
  @keyframes go { to { transform: translateX(200px) } }
  #far { position: absolute; top: 2600px }
</style>
<div id="swatch"></div><div id="spin"></div>
<h1>Seed shop</h1>
<label>Your name <input id="name"></label>
<button id="keep">Keep name</button><p id="kept">Nothing kept</p>
<label>Seed <select id="seed"><option>Bean</option><option>Pea</option></select></label>
<label>Amount <input id="bar" type="range" min="0" max="100" value="0"></label>
<button id="hint">Hover me</button>
<button id="file-button">Add a file</button><input id="file" type="file" hidden>
<button id="ask">Ask me</button><button id="say">Say hello</button><p id="answer"></p>
<button id="camera">Camera</button><p id="camera-answer"></p>
<button id="write">Copy the order</button><p id="write-answer"></p>
<a id="more" href="/more" target="_blank">More seeds</a>
<a id="next" href="/next">Next page</a>
<a id="list" href="/list.csv" download>Price list</a>
<form method="post" action="/order"><button>Send order</button></form>
<button id="mind">Mind leaving</button>
<p id="bridge"></p><p id="far">End of the shop</p>
<img src="https://pictures.invalid/seed.png" alt="">
<script>
  const $ = (id) => document.getElementById(id)
  window.drawn = 0; window.ticks = 0; window.hovered = 0
  const draw = () => { drawn++; requestAnimationFrame(draw) }; requestAnimationFrame(draw)
  setInterval(() => ticks++, 10)
  $('bridge').textContent = typeof process + ' ' + typeof require + ' ' + typeof window.pomade
  $('keep').onclick = (e) => {
    if (!e.isTrusted) return
    localStorage.setItem('name', $('name').value)
    $('kept').textContent = 'Kept ' + localStorage.getItem('name')
    $('swatch').style.background = 'rgb(20, 160, 60)'
  }
  $('hint').onmouseenter = (e) => { if (e.isTrusted) hovered++ }
  $('file-button').onclick = () => $('file').click()
  $('file').onchange = async () => { $('answer').textContent = $('file').files[0].name + ': ' + await $('file').files[0].text() }
  $('ask').onclick = () => { $('answer').textContent = 'Answer: ' + prompt('Which seed?', 'Bean') }
  $('say').onclick = () => { alert('Hello'); $('answer').textContent = 'Said' }
  $('camera').onclick = () => navigator.mediaDevices.getUserMedia({ video: true })
    .then(() => 'given', (e) => e.name).then((t) => { $('camera-answer').textContent = t })
  $('write').onclick = () => navigator.clipboard.writeText('an order')
    .then(() => 'written', (e) => e.name).then((t) => { $('write-answer').textContent = t })
  $('mind').onclick = () => addEventListener('beforeunload', (e) => e.preventDefault())
  console.error('the shop is out of beans')
</script>`

const page = (title: string, body = ''): string => `<!doctype html><title>${title}</title><h1>${title}</h1>${body}`

export class AgentPagesSite {
  port = 0
  readonly requests: SiteRequest[] = []
  private server: Server | null = null

  /** The shop's own address; `other` names the same server as another site. */
  url(path = '/', other = false): string {
    return `http://${other ? 'localhost' : '127.0.0.1'}:${this.port}${path}`
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      const path = req.url ?? '/'
      this.requests.push({
        method: req.method ?? '',
        path,
        host: req.headers.host ?? '',
        userAgent: req.headers['user-agent'] ?? '',
        cookie: req.headers.cookie ?? ''
      })
      if (path === '/list.csv') {
        res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment' }).end('Bean,2\n')
        return
      }
      const body: Record<string, string> = {
        '/': SHOP,
        '/next': page('Next page'),
        '/more': page('More seeds'),
        '/order': page('Order taken'),
        '/frames': page('Frames', `<iframe src="${this.url('/till', true)}" width="400" height="200"></iframe>`),
        '/till': page(
          'Till',
          `<label>Card name <input id="card"></label><button onclick="paid.textContent='Paid by '+card.value">Pay</button><p id="paid"></p>`
        )
      }
      if (body[path] === undefined) {
        res.writeHead(404).end()
        return
      }
      if (path === '/') res.setHeader('set-cookie', 'visitor=nora; Path=/')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body[path])
    })
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(0, '127.0.0.1', done)
    })
    this.server = server
    this.port = (server.address() as AddressInfo).port
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>((done) => {
      server.close(() => done())
      server.closeAllConnections()
    })
  }
}
