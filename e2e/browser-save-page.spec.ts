// modules: browser, tabs, core
// T-375 e2e — `Save page as…` in the browser bar's ⋯ menu: the standard Save window with a safe name from the
// page's title, then the page as a complete html (the file and a folder of its resources beside it), saved
// from a website and from a local page. What counts is the copy: opened from disk in a browser tab, in and
// outside the workspace, it looks like the original — its style applied, its images loaded. The saved file
// of a local page holds no address of the private scheme. A failed or interrupted save leaves nothing, a
// save over an earlier one replaces it whole, and the item is disabled where there is nothing to save. The
// Save window cannot be driven, so `dialog.showSaveDialog` is replaced (as in browser-downloads.spec.ts).
// The website is a local one (fixtures/web-server.ts). Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { fileAddress } from '@shared/local-pages'
import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { browserTab, goTo, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const WS = '__workspace__'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64')

interface Answer {
  path: string | null
  gate?: string
}
interface PageSaveHook {
  asked: string[]
  answers: Answer[]
  released: string[]
}
declare global {
  var __savePageHook: PageSaveHook | undefined
}

test.describe('T-375 save page as', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let out: string
  let downloads: string
  const web = new WebServer()

  const answer = (...answers: Answer[]): Promise<void> =>
    app.evaluate((_e, a) => {
      globalThis.__savePageHook!.answers.push(...a)
    }, answers)
  const release = (gate: string): Promise<void> =>
    app.evaluate((_e, g) => {
      globalThis.__savePageHook!.released.push(g)
    }, gate)
  const asked = (): Promise<string[]> => app.evaluate(() => globalThis.__savePageHook!.asked)
  const revealed = (): Promise<string[]> => app.evaluate(() => globalThis.__pomadeRevealedPaths ?? [])
  const noticeTitles = async (): Promise<string[]> => {
    await page.getByTestId('strip-notices').click()
    const titles = await page.getByTestId('notice-row-title').allTextContents()
    await page.getByTestId('strip-files').click()
    return titles
  }
  const read = (...path: string[]): Promise<string> => fs.readFile(join(out, ...path), 'utf8')
  const listing = (...path: string[]): Promise<string[]> => fs.readdir(join(out, ...path)).then((l) => l.sort(), () => [])
  const staged = (): Promise<string[]> => fs.readdir(join(fixture.userDataDir, 'browser-downloads')).catch(() => [])
  /** A save puts the folder in its place first, then the html, and removes its staging folder last: once
   *  the saved files show, an empty staging folder says the save is over. */
  const saveEnds = (): Promise<void> => expect.poll(staged).toEqual([])
  const inPage = <T,>(tab: string, script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const more = (): Locator => page.getByTestId('browser-more').locator('visible=true')
  const activeTab = async (): Promise<string> => present(await activeIdOf(page, WS), 'the active tab')

  /** Open ⋯ in the visible browser tab and press `Save page as…`. */
  const savePageAs = async (): Promise<void> => {
    await more().click()
    await page.getByTestId('browser-save-page').click()
  }
  /** What the page of `tab` shows: its h1's colour, whether its image loaded, and its background's. */
  const look = (tab: string): Promise<{ colour: string; image: boolean; background: boolean | null }> =>
    inPage(
      tab,
      `new Promise((done) => {
        const h = document.querySelector('h1'), im = document.querySelector('img')
        const bg = getComputedStyle(document.body).backgroundImage.match(/url\\("?([^")]+)"?\\)/)
        const result = (background) => done({ colour: getComputedStyle(h).color, image: im.complete && im.naturalWidth > 0, background })
        if (!bg) return result(null)
        const probe = new Image(); probe.onload = () => result(true); probe.onerror = () => result(false); probe.src = bg[1]
      })`
    )
  /** Open the saved file `path` from disk in a new browser tab; the tab. */
  const openSaved = async (path: string): Promise<string> => {
    const tab = await newBrowserTab(page, WS)
    await goTo(page, fileAddress(path))
    await expect.poll(async () => (await browserTab(page, WS, tab))?.title).toBe(path.split('/').pop())
    await expect.poll(() => inPage<string>(tab, "document.readyState")).toBe('complete')
    return tab
  }
  const openWeb = async (path: string, title: string): Promise<string> => {
    const tab = await newBrowserTab(page, WS)
    await goTo(page, web.url(path))
    await expect.poll(async () => (await browserTab(page, WS, tab))?.title).toBe(title)
    return tab
  }

  test.beforeAll(async () => {
    await web.start()
    web.extra['/almanac'] = {
      body: `<!doctype html><title>Garden Almanac / May</title><link rel="stylesheet" href="/almanac.css">
        <h1>Garden Almanac</h1><img src="/icon.png" alt=""><p><a href="/beds">Beds</a></p>`
    }
    web.extra['/almanac.css'] = { type: 'text/css', body: 'h1 { color: rgb(1, 2, 3) }' }
    web.extra['/changed'] = { body: '<!doctype html><title>Changing</title><h1>First version</h1>' }
    fixture = await createFixtureWorkspace()
    out = await tempDir('pomade-save-out-')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    downloads = await app.evaluate(({ app }) => app.getPath('downloads'))
    await app.evaluate(({ dialog }) => {
      const h: PageSaveHook = { asked: [], answers: [], released: [] }
      globalThis.__savePageHook = h
      dialog.showSaveDialog = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { defaultPath: string }
        h.asked.push(options.defaultPath)
        const next = h.answers.shift()
        while (next?.gate !== undefined && !h.released.includes(next.gate)) await new Promise((r) => setTimeout(r, 25))
        return next?.path ? { canceled: false, filePath: next.path } : { canceled: true, filePath: '' }
      }) as typeof dialog.showSaveDialog
    })
  })

  test.afterAll(async () => {
    await fs.chmod(join(out, 'locked'), 0o755).catch(() => undefined)
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('a website is saved as a complete html under a safe name from its title, and the copy opens from disk as the original looks', async () => {
    const tab = await openWeb('/almanac', 'Garden Almanac / May')
    expect(await look(tab)).toEqual({ colour: 'rgb(1, 2, 3)', image: true, background: null })
    await more().click()
    const item = page.getByTestId('browser-save-page')
    await expect(item).toBeEnabled()
    await expect(page.getByTestId('browser-more-menu').getByRole('menuitem')).toContainText([
      /Find on page/, /Zoom in/, /Zoom out/, /Reset zoom/, /Copy address/, /Save page as…/, /Site permissions…/
    ])
    await saveShot(SHOTS, page.getByTestId('browser-more-menu'), 'save-page-menu')
    await page.keyboard.press('Escape')

    await answer({ path: join(out, 'almanac.html') })
    await savePageAs()
    await expect.poll(() => listing()).toEqual(['almanac.html', 'almanac_files'])
    await saveEnds()
    // The name from the title, `/` made safe, in the Downloads folder, in a window of the app.
    expect(await asked()).toEqual([join(downloads, 'Garden Almanac _ May.html')])
    const html = await read('almanac.html')
    expect(html).toContain('<title>Garden Almanac / May</title>')
    expect(html).toContain('almanac_files/')
    expect(await listing('almanac_files')).toEqual(expect.arrayContaining(['almanac.css', 'icon.png']))

    const toast = page.getByTestId('notice-toast').filter({ hasText: 'Saved almanac.html' })
    await expect(toast).toBeVisible()
    await expect(toast.getByTestId('notice-toast-body')).toHaveText(`Saved to ${out}`)
    await expect(toast.getByTestId('notice-toast-action')).toHaveText('Reveal in Finder')
    await saveShot(SHOTS, toast, 'save-page-notice')
    await toast.getByTestId('notice-toast-open').click()
    await expect.poll(revealed).toContain(join(out, 'almanac.html'))

    // The copy, outside the workspace, from disk.
    const copy = await openSaved(join(out, 'almanac.html'))
    expect(await look(copy)).toEqual({ colour: 'rgb(1, 2, 3)', image: true, background: null })
    await saveShot(SHOTS, page, 'saved-copy-opened')
  })

  test('the copy keeps finding its folder under the name it was saved with, a name with spaces and brackets too', async () => {
    const tab = await openWeb('/almanac', 'Garden Almanac / May')
    await answer({ path: join(out, 'May beds (2).html') })
    await savePageAs()
    await expect.poll(() => listing()).toContain('May beds (2)_files')
    await saveEnds()
    const copy = await openSaved(join(out, 'May beds (2).html'))
    expect(await look(copy)).toEqual({ colour: 'rgb(1, 2, 3)', image: true, background: null })
    expect(tab).not.toBe(copy)
  })

  test('saving over an earlier save replaces the file and its folder whole', async () => {
    web.extra['/changed'] = { body: '<!doctype html><title>Changing</title><link rel="stylesheet" href="/first.css"><h1>First version</h1>' }
    web.extra['/first.css'] = { type: 'text/css', body: 'h1 { color: red }' }
    await openWeb('/changed', 'Changing')
    await answer({ path: join(out, 'changing.html') })
    await savePageAs()
    await expect.poll(() => listing('changing_files')).toEqual(['first.css'])
    await saveEnds()

    web.extra['/changed'] = { body: '<!doctype html><title>Changing</title><link rel="stylesheet" href="/second.css"><h1>Second version</h1>' }
    web.extra['/second.css'] = { type: 'text/css', body: 'h1 { color: blue }' }
    await page.getByTestId('browser-reload').locator('visible=true').click()
    const current = await activeTab()
    await expect.poll(() => inPage<string>(current, "document.querySelector('h1')?.textContent ?? ''")).toBe('Second version')
    await answer({ path: join(out, 'changing.html') })
    await savePageAs()
    await expect.poll(() => listing('changing_files')).toEqual(['second.css'])
    await saveEnds()
    expect(await read('changing.html')).toContain('Second version')
    expect(await listing()).not.toContain('changing (1).html')
  })

  test('a folder beside the file that no earlier save left is never replaced: the page takes the next name', async () => {
    await openWeb('/almanac', 'Garden Almanac / May')
    await fs.mkdir(join(out, 'mine_files'))
    await fs.writeFile(join(out, 'mine_files/notes.txt'), 'mine')
    await answer({ path: join(out, 'mine.html') })
    await savePageAs()
    await expect.poll(() => listing()).toContain('mine (1).html')
    expect(await listing('mine_files')).toEqual(['notes.txt'])
    expect(await listing('mine (1)_files')).toEqual(expect.arrayContaining(['almanac.css']))
    const notice = page.getByTestId('notice-toast').filter({ hasText: 'Saved mine (1).html' })
    await expect(notice.getByTestId('notice-toast-body')).toHaveText(`Saved to ${out}, since mine_files is already there`)
  })

  test('Cancel saves nothing and posts no notice', async () => {
    await openWeb('/almanac', 'Garden Almanac / May')
    const titles = await noticeTitles()
    const before = (await asked()).length
    const files = await listing()
    await answer({ path: null })
    await savePageAs()
    await expect.poll(async () => (await asked()).length).toBe(before + 1)
    await expect.poll(staged).toEqual([])
    expect(await listing()).toEqual(files)
    expect(await noticeTitles()).toEqual(titles)
  })

  test('a save that cannot be placed says so and leaves no file, no folder and no part of the page', async () => {
    await openWeb('/almanac', 'Garden Almanac / May')
    await fs.mkdir(join(out, 'locked'))
    await fs.chmod(join(out, 'locked'), 0o555)
    await answer({ path: join(out, 'locked/almanac.html') })
    await savePageAs()
    const toast = page.getByTestId('notice-toast').filter({ hasText: 'Could not save almanac.html' })
    await expect(toast).toBeVisible()
    await expect(toast.getByTestId('notice-toast-body')).toHaveText(`Pomade cannot write to ${join(out, 'locked')}. Nothing was saved.`)
    await expect(toast.getByTestId('notice-toast-action')).toHaveCount(0)
    await saveShot(SHOTS, toast, 'save-page-failed')
    expect(await listing('locked')).toEqual([])
    await saveEnds()
    await fs.chmod(join(out, 'locked'), 0o755)
  })

  test('a page whose tab closes while the Save window is open is not saved, and says so', async () => {
    const tab = await openWeb('/almanac', 'Garden Almanac / May')
    await answer({ path: join(out, 'closed.html'), gate: 'closed' })
    await savePageAs()
    await expect.poll(async () => (await asked()).at(-1)).toBe(join(downloads, 'Garden Almanac _ May.html'))
    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t!), [WS, tab])
    await expect.poll(() => browserTab(page, WS, tab)).toBeUndefined()
    await release('closed')
    await expect(page.getByTestId('notice-toast').filter({ hasText: 'Could not save closed.html' })).toBeVisible()
    expect(await listing()).not.toContain('closed.html')
    expect(await listing()).not.toContain('closed_files')
    await saveEnds()
  })

  test('the item is disabled where there is nothing to save: a new tab, a page that failed to load, a source', async () => {
    const tab = await newBrowserTab(page, WS)
    await more().click()
    await expect(page.getByTestId('browser-save-page')).toBeDisabled()
    await page.keyboard.press('Escape')

    await goTo(page, 'http://localhost:1/')
    await expect(page.getByTestId('browser-failure').locator('visible=true')).toBeVisible()
    await more().click()
    await expect(page.getByTestId('browser-save-page')).toBeDisabled()
    await saveShot(SHOTS, page.getByTestId('browser-more-menu'), 'save-page-disabled')
    await page.keyboard.press('Escape')

    await goTo(page, `view-source:${web.url('/almanac')}`)
    await expect.poll(async () => (await browserTab(page, WS, tab))?.title).toBe(`Source: ${web.host}/almanac`)
    await more().click()
    await expect(page.getByTestId('browser-save-page')).toBeDisabled()
    await page.keyboard.press('Escape')
  })

  test('a local page is saved as a complete html that holds no address of the private scheme, under the reading rules', async () => {
    const dir = join(fixture.workspaceRoot, 'Projects/alpha/report')
    await fs.mkdir(join(dir, 'img'), { recursive: true })
    await fs.writeFile(join(dir, 'img/logo.png'), PNG)
    await fs.writeFile(join(dir, 'img/bg.png'), PNG)
    await fs.writeFile(join(dir, '.secret.png'), 'SECRET')
    await fs.writeFile(join(dir, 'other.html'), '<title>Other</title>')
    await fs.writeFile(join(dir, 'report.css'), 'h1 { color: rgb(4, 5, 6) } body { background: url(img/bg.png) } ')
    await fs.writeFile(
      join(dir, 'report.html'),
      `<!doctype html><html><head><title>Yield report</title><link rel="stylesheet" href="report.css"></head>
       <body><h1>Yield report</h1><img src="img/logo.png" alt=""><img id="refused" src=".secret.png" alt="">
       <p><a id="other" href="other.html">Other</a></p><p id="where" hidden></p>
       <script>document.getElementById('where').textContent = 'shown at ' + location.href</script></body></html>`
    )
    const tab = await newBrowserTab(page, WS)
    await goTo(page, fileAddress(join(dir, 'report.html')))
    await expect.poll(() => inPage<string>(tab, "document.querySelector('#where')?.textContent ?? ''")).toContain('shown at local-page://')
    expect(await look(tab)).toEqual({ colour: 'rgb(4, 5, 6)', image: true, background: true })

    await answer({ path: join(out, 'report.html') })
    await savePageAs()
    await expect.poll(() => listing()).toContain('report_files')
    await saveEnds()
    expect(await asked()).toContain(join(downloads, 'Yield report.html'))
    const html = await read('report.html')
    const files = await listing('report_files')
    expect(files).toEqual(['bg.png', 'logo.png', 'report.css'])
    // No secret key, no private scheme: the page's own address in its text became a file address, and a link to a local
    // file is the file's address; the refused file was not copied.
    for (const text of [html, await read('report_files/report.css')]) expect(text).not.toMatch(/local-page:|[0-9a-f]{48}/)
    expect(html).toContain(`href="${fileAddress(join(dir, 'other.html'))}"`)
    expect(html).toContain(`shown at file://${dir}/report.html`)
    expect(html).toContain(`src="${fileAddress(join(dir, '.secret.png'))}"`)
    expect((await Promise.all(files.map((f) => read('report_files', f)))).join('')).not.toContain('SECRET')
    await expect(page.getByTestId('notice-toast').filter({ hasText: 'Saved report.html' })).toBeVisible()

    // Saved inside the workspace too, where the copy is a local page of its own.
    const inside = join(fixture.workspaceRoot, 'Projects/alpha/saved-report.html')
    await answer({ path: inside })
    await savePageAs()
    await expect.poll(() => fs.readdir(join(fixture.workspaceRoot, 'Projects/alpha')).then((l) => l.includes('saved-report_files'))).toBe(true)

    for (const [name, path] of [['outside', join(out, 'report.html')], ['inside', inside]] as const) {
      const copy = await openSaved(path)
      expect(await look(copy)).toEqual({ colour: 'rgb(4, 5, 6)', image: true, background: true })
      expect(await inPage<boolean>(copy, "document.querySelector('link[rel=stylesheet]').href.includes('_files/report.css')")).toBe(true)
      await saveShot(SHOTS, page, `saved-local-copy-${name}`)
    }
  })
})
