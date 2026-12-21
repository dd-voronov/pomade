// modules: browser, tabs, core
// T-372 e2e — a page and the Owner's files: an ordinary file input gives a page the picked file alone; a
// page changes a file only after it was handed over and Pomade's question was answered; an answer covers
// that file, that page and nothing after it; a folder is never opened.
// The system's file window cannot be driven, so a file is handed over by dropping it on the page: the
// page gets the same handle as from `showOpenFilePicker`, with no right to it.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { browserTab, goTo, guestId, newBrowserTab, runInPage, startInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-372 a page and the Owner’s files', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let files: string
  let tab: string
  const web = new WebServer()

  test.beforeAll(async () => {
    web.extra['/draw'] = {
      body: `<!doctype html><title>Draw</title><h1>Draw</h1><input type="file" id="file"><script>
        addEventListener('dragover', (e) => e.preventDefault())
        addEventListener('drop', (e) => { e.preventDefault(); e.dataTransfer.items[0].getAsFileSystemHandle().then((h) => { handle = h }) })
        const write = async (h, text) => { const w = await h.createWritable(); await w.write(text); await w.close(); return 'written' }
        const db = (mode, act) => new Promise((done) => {
          const open = indexedDB.open('files', 1)
          open.onupgradeneeded = () => open.result.createObjectStore('s')
          open.onsuccess = () => { const r = act(open.result.transaction('s', mode).objectStore('s')); r.onsuccess = () => done(r.result) }
        })
      </script>`
    }
    await web.start()
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    files = await tempDir('pomade-e2e-files-')
    await fs.writeFile(join(files, 'plan.txt'), 'first plan')
    await fs.writeFile(join(files, 'other.txt'), 'other')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    app.context().on('dialog', () => undefined)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    tab = await newBrowserTab(page, alpha)
    await open()
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
    await fs.rm(files, { recursive: true, force: true })
  })

  const inPage = <T,>(script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const start = (script: string): Promise<void> => startInPage(app, page, tab, script)
  const result = (): Promise<unknown> => inPage('window.result')
  const dialog = () => page.getByTestId('page-dialog').locator('visible=true')
  const plan = (): Promise<string> => fs.readFile(join(files, 'plan.txt'), 'utf8')
  async function open(): Promise<void> {
    await goTo(page, web.url('/draw'))
    await expect.poll(async () => (await browserTab(page, alpha, tab))?.title).toBe('Draw')
    await expect.poll(() => inPage('document.readyState')).toBe('complete')
  }
  const command = async (method: string, params: object): Promise<unknown> =>
    app.evaluate(({ webContents }, { guest, method, params }) => webContents.fromId(guest)!.debugger.sendCommand(method, params), {
      guest: await guestId(page, tab),
      method,
      params
    })
  const drop = async (path: string): Promise<void> => {
    await inPage('window.handle = null; 1')
    const data = { items: [], files: [path], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) await command('Input.dispatchDragEvent', { type, x: 60, y: 200, data })
    await expect.poll(() => inPage('!!window.handle')).toBe(true)
  }

  test('an ordinary file input reads the picked file, with no question', async () => {
    const { root } = (await command('DOM.getDocument', {})) as { root: { nodeId: number } }
    const { nodeId } = (await command('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' })) as { nodeId: number }
    await command('DOM.setFileInputFiles', { nodeId, files: [join(files, 'plan.txt')] })
    expect(await inPage(`file.files[0].text()`)).toBe('first plan')
    await expect(dialog()).toHaveCount(0)
  })

  test('a file handed over is not changed until the Owner allows it; a no holds', async () => {
    await drop(join(files, 'plan.txt'))
    expect(await inPage(`handle.queryPermission({ mode: 'readwrite' })`)).toBe('prompt')
    await start(`write(handle, 'changed')`)
    await expect(dialog()).toContainText(`Let ${web.host} change plan.txt?`)
    await expect(dialog()).toContainText(join(files, 'plan.txt'))
    await expect(page.getByTestId('page-dialog-cancel')).toBeFocused()
    await saveShot(SHOTS, page, '01-change-file')
    expect(await plan()).toBe('first plan')
    await page.getByTestId('page-dialog-cancel').click()
    await expect.poll(result).toMatch(/NotAllowedError/)
    await start(`write(handle, 'changed')`)
    await expect.poll(result).toMatch(/NotAllowedError/)
    await expect(dialog()).toHaveCount(0)
    expect(await plan()).toBe('first plan')
  })

  test('Allow changes lets the page read and write that file, again without a question, and no other', async () => {
    await open()
    await drop(join(files, 'plan.txt'))
    await start(`write(handle, 'second plan')`)
    await page.getByTestId('page-file-change').click()
    await expect.poll(result).toBe('written')
    expect(await plan()).toBe('second plan')
    await start(`write(handle, 'third plan')`)
    await expect.poll(result).toBe('written')
    expect(await inPage('handle.getFile().then((f) => f.text())')).toBe('third plan')
    await inPage(`db('readwrite', (s) => s.put(handle, 'plan')).then(() => 1)`)

    await drop(join(files, 'other.txt'))
    await start('handle.getFile().then((f) => f.text())')
    await expect(dialog()).toContainText(`Let ${web.host} read other.txt?`)
    await saveShot(SHOTS, page, '02-read-file')
    await page.getByTestId('page-file-read').click()
    await expect.poll(result).toBe('other')
    await start(`write(handle, 'changed')`)
    await expect(dialog()).toContainText('change other.txt?')
    await page.getByTestId('page-dialog-cancel').click()
    await expect.poll(result).toMatch(/NotAllowedError/)
    expect(await fs.readFile(join(files, 'other.txt'), 'utf8')).toBe('other')
  })

  test('the answer ends with the page: a stored handle asks again', async () => {
    await goTo(page, web.url('/beds'))
    await expect.poll(async () => (await browserTab(page, alpha, tab))?.title).toBe('Beds')
    await open()
    await start(`db('readonly', (s) => s.get('plan')).then((h) => write(h, 'late plan'))`)
    await expect(dialog()).toContainText('change plan.txt?')
    await page.getByTestId('page-dialog-cancel').click()
    await expect.poll(result).toMatch(/NotAllowedError/)
    expect(await plan()).toBe('third plan')
  })

  test('the page’s own confirm cannot stand in for Pomade’s question', async () => {
    await drop(join(files, 'plan.txt'))
    // The browser's own functions, which know nothing of the question, are refused.
    await start(`(async () => {
      const f = document.createElement('iframe'); document.body.append(f)
      const clean = f.contentWindow.FileSystemFileHandle.prototype.createWritable
      f.contentWindow.confirm = () => true
      return clean.call(handle).then(() => 'open')
    })()`)
    await expect.poll(async () => ((await dialog().count()) > 0 ? 'asked' : result())).toMatch(/asked|Error/)
    expect(await plan()).toBe('third plan')
    await open()
  })

  test('a folder is never opened, and no picker empties a file', async () => {
    const pickers = '[typeof window.showDirectoryPicker, typeof window.showSaveFilePicker].join()'
    expect(await inPage(pickers)).toBe('undefined,undefined')
    const inFrame = `(() => { const f = document.createElement('iframe'); document.body.append(f); return f.contentWindow })()`
    expect(await inPage(`(${inFrame}).eval(${JSON.stringify(pickers)})`)).toBe('undefined,undefined')
    await drop(files)
    expect(await inPage(`handle.getFileHandle('plan.txt').then(() => 'open', (e) => e.name)`)).toBe('NotAllowedError')
    expect(await inPage(`handle.getFileHandle('new.txt', { create: true }).then(() => 'made', (e) => e.name)`)).toBe('NotAllowedError')
    expect((await fs.readdir(files)).sort()).toEqual(['other.txt', 'plan.txt'])
    await expect(dialog()).toHaveCount(0)
  })
})
