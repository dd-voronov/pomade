// Pomade e2e — the agent page engine in a bare Electron: no Pomade, no Playwright attached to its pages,
// and none of the switches a Pomade under test starts with (they keep hidden pages awake). What works
// here works because of the engine. Started with the site's origin and a results folder; writes
// `result.json` there and quits.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { app } from 'electron'

import { AgentPagesProbe, type Rgb } from './agent-pages-probe'

export interface StandaloneResult {
  electron: string
  visibility: unknown
  /** Frames the page drew and timers it ran in one second, hidden. */
  drawn: number
  ticks: number
  streamed: number
  before: Rgb | undefined
  after: Rgb | undefined
  kept: unknown
  capture: { width: number; height: number; colour: Rgb } | null
  shown: string[]
  dock: boolean
}

const [origin, out] = process.argv.slice(-2)

async function run(): Promise<StandaloneResult> {
  const probe = new AgentPagesProbe()
  const id = await probe.open({ origins: [origin] })
  const loaded = await probe.engine(id).load(`${origin}/`)
  if (!loaded.ok) throw new Error(`not loaded: ${loaded.code}`)
  const counts = async (): Promise<[number, number]> => (await probe.read(id, '[drawn, ticks]')) as [number, number]
  const [drawn, ticks] = await counts()
  probe.watch(id)
  await sleep(1000)
  const [drawnLater, ticksLater] = await counts()
  const before = probe.stream(id, 50, 50)
  const field = await probe.find(id, 'textbox', 'Your name')
  await probe.engine(id).focus(field)
  await probe.engine(id).insertText('Nora')
  await probe.engine(id).press('Tab')
  await probe.engine(id).press('Enter')
  await sleep(500)
  const after = probe.stream(id, 50, 50)
  const shot = await probe.capture(id, { fullPage: false }, 50, 50)
  if (shot) writeFileSync(join(out, 'capture.png'), Buffer.from(shot.png, 'base64'))
  const result: StandaloneResult = {
    electron: process.versions.electron,
    visibility: await probe.read(id, 'document.visibilityState'),
    drawn: drawnLater - drawn,
    ticks: ticksLater - ticks,
    streamed: before?.count ?? 0,
    before: before?.colour,
    after: after?.colour,
    kept: await probe.read(id, `document.getElementById('kept').textContent`),
    capture: shot && { width: shot.width, height: shot.height, colour: shot.colour },
    shown: probe.shown,
    dock: app.dock?.isVisible() ?? false
  }
  probe.close(id)
  return result
}

app.setPath('userData', join(out, 'user-data'))
app.on('window-all-closed', () => undefined)
void app.whenReady().then(async () => {
  // No Dock icon and never the active app, as every Pomade under test.
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
  const result = await run().catch((error: unknown) => ({ error: String(error) }))
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2))
  app.exit(0)
})
