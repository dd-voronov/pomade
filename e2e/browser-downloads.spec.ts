// modules: browser, tabs, core
// T-373 e2e — downloads from a page: the standard Save window opens with the file's name in the
// Downloads folder, the file lands where the window says and a notice reveals it in Finder. Cancel
// saves nothing and says nothing; a download cut off says so and leaves no file; a download goes on
// when its tab closes; two at once keep their own windows and files; a local page downloads its own
// data. The Save window cannot be driven, so `dialog.showSaveDialog` is replaced (as the specs of the
// folder pickers do): it answers from a queue, and an answer can wait for a release.
// The website is a local one (fixtures/web-server.ts). Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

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

/** What the replaced Save window answers: the path chosen (null: Cancel), once `gate` is released. */
interface Answer {
  path: string | null
  gate?: string
}
interface SaveHook {
  asked: { defaultPath: string; window: boolean }[]
  answers: Answer[]
  released: string[]
}
declare global {
  var __saveHook: SaveHook | undefined
}

test.describe('T-373 downloads from a page', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let out: string
  let downloads: string
  const web = new WebServer()

  const answer = (...answers: Answer[]): Promise<void> =>
    app.evaluate((_e, a) => {
      globalThis.__saveHook!.answers.push(...a)
    }, answers)
  const release = (gate: string): Promise<void> =>
    app.evaluate((_e, g) => {
      globalThis.__saveHook!.released.push(g)
    }, gate)
  const asked = (): Promise<string[]> => app.evaluate(() => globalThis.__saveHook!.asked.map((a) => a.defaultPath))
  /** The titles in the Notices panel, newest first. */
  const noticeTitles = async (): Promise<string[]> => {
    await page.getByTestId('strip-notices').click()
    const titles = await page.getByTestId('notice-row-title').allTextContents()
    await page.getByTestId('strip-files').click()
    return titles
  }
  const revealed = (): Promise<string[]> => app.evaluate(() => globalThis.__pomadeRevealedPaths ?? [])
  const staged = (): Promise<string[]> => fs.readdir(join(fixture.userDataDir, 'browser-downloads')).catch(() => [])
  const read = (name: string): Promise<string> => fs.readFile(join(out, name), 'utf8')
  const inPage = <T,>(tab: string, script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const click = (tab: string, id: string): Promise<void> => inPage(tab, `document.getElementById(${JSON.stringify(id)}).click()`)

  /** A browser tab on the downloads page. */
  const openDownloadsPage = async (): Promise<string> => {
    const tab = await newBrowserTab(page, WS)
    await goTo(page, web.url('/files'))
    await expect.poll(async () => (await browserTab(page, WS, tab))?.title).toBe('Downloads page')
    return tab
  }

  test.beforeAll(async () => {
    await web.start()
    web.extra['/files'] = {
      body: `<title>Downloads page</title><h1>Downloads page</h1>
        <a id="csv" href="/yield.csv">Yield</a> <a id="bare" href="/files/seeds.csv">Seeds</a> <a id="cut" href="/cut.bin">Cut</a>
        <a id="hold-a" href="/hold-a.bin">A</a> <a id="hold-b" href="/hold-b.bin">B</a>`
    }
    web.extra['/yield.csv'] = {
      type: 'text/csv',
      body: 'bed,kg\n1,4\n',
      headers: { 'content-disposition': 'attachment; filename="Spring yield.csv"' }
    }
    web.extra['/files/seeds.csv'] = { type: 'application/octet-stream', body: 'seed,count\nbean,40\n' }
    fixture = await createFixtureWorkspace()
    out = await tempDir('pomade-dl-out-')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    downloads = await app.evaluate(({ app }) => app.getPath('downloads'))
    await app.evaluate(({ dialog }) => {
      const h: SaveHook = { asked: [], answers: [], released: [] }
      globalThis.__saveHook = h
      dialog.showSaveDialog = (async (...args: unknown[]) => {
        const options = args[args.length - 1] as { defaultPath: string }
        h.asked.push({ defaultPath: options.defaultPath, window: args.length > 1 })
        const next = h.answers.shift()
        while (next?.gate !== undefined && !h.released.includes(next.gate)) await new Promise((r) => setTimeout(r, 25))
        return next?.path ? { canceled: false, filePath: next.path } : { canceled: true, filePath: '' }
      }) as typeof dialog.showSaveDialog
    })
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('a link to a file opens the Save window with its name in Downloads, saves where it says and the notice reveals it', async () => {
    const tab = await openDownloadsPage()
    await answer({ path: join(out, 'yield-may.csv') })
    await click(tab, 'csv')
    await expect.poll(() => read('yield-may.csv').catch(() => null)).toBe('bed,kg\n1,4\n')
    // The name the server gave, in the Downloads folder, in a window of the app.
    expect(await asked()).toEqual([join(downloads, 'Spring yield.csv')])
    expect(await app.evaluate(() => globalThis.__saveHook!.asked[0]!.window)).toBe(true)

    const toast = page.getByTestId('notice-toast').filter({ hasText: 'Downloaded yield-may.csv' })
    await expect(toast).toBeVisible()
    await expect(toast.getByTestId('notice-toast-source')).toHaveText('Pomade')
    await expect(toast.getByTestId('notice-toast-body')).toHaveText(`Saved to ${out}`)
    await expect(toast.getByTestId('notice-toast-action')).toHaveText('Reveal in Finder')
    await saveShot(SHOTS, toast, 'download-notice-toast')
    await toast.getByTestId('notice-toast-open').click()
    await expect.poll(revealed).toContain(join(out, 'yield-may.csv'))

    // The page stays where it was; nothing is left waiting.
    expect((await browserTab(page, WS, tab))?.url).toBe(web.url('/files'))
    expect(await staged()).toEqual([])
  })

  test('a file with no name from the server is suggested by its address; the notice stays in the Notices panel', async () => {
    const tab = await openDownloadsPage()
    await answer({ path: join(out, 'seeds.csv') })
    await click(tab, 'bare')
    await expect.poll(() => read('seeds.csv').catch(() => null)).toBe('seed,count\nbean,40\n')
    expect((await asked()).at(-1)).toBe(join(downloads, 'seeds.csv'))
    await page.getByTestId('strip-notices').click()
    const row = page.getByTestId('notice-row').filter({ hasText: 'Downloaded seeds.csv' })
    await expect(row.getByTestId('notice-row-action')).toHaveText('Reveal in Finder')
    await saveShot(SHOTS, page.getByTestId('notices-list'), 'download-notice-panel')
    await row.click()
    await expect.poll(revealed).toContain(join(out, 'seeds.csv'))
    await page.getByTestId('strip-files').click()
  })

  test('a file chosen over an existing one replaces it (the window asked)', async () => {
    const tab = await openDownloadsPage()
    await fs.writeFile(join(out, 'seeds.csv'), 'old')
    await answer({ path: join(out, 'seeds.csv') })
    await click(tab, 'bare')
    await expect.poll(() => read('seeds.csv')).toBe('seed,count\nbean,40\n')
  })

  test('Cancel in the Save window saves nothing and posts no notice', async () => {
    const tab = await openDownloadsPage()
    const titles = await noticeTitles()
    const before = (await asked()).length
    await answer({ path: null })
    await click(tab, 'csv')
    await expect.poll(async () => (await asked()).length).toBe(before + 1)
    await expect.poll(staged).toEqual([])
    await expect.poll(async () => (await fs.readdir(out)).sort()).toEqual(['seeds.csv', 'yield-may.csv'])
    expect(titles.length).toBeGreaterThan(0)
    expect(await noticeTitles()).toEqual(titles)
  })

  test('a download cut off says so in plain words and leaves no file', async () => {
    const tab = await openDownloadsPage()
    await answer({ path: join(out, 'cut.bin') })
    await click(tab, 'cut')
    const toast = page.getByTestId('notice-toast').filter({ hasText: 'Could not download cut.bin' })
    await expect(toast).toBeVisible()
    await expect(toast.getByTestId('notice-toast-body')).toHaveText('The download stopped before the file was complete. Nothing was saved.')
    await expect(toast.getByTestId('notice-toast-action')).toHaveCount(0)
    await saveShot(SHOTS, toast, 'download-failed-toast')
    await expect(fs.access(join(out, 'cut.bin'))).rejects.toThrow()
    await expect.poll(staged).toEqual([])
  })

  test('a download goes on when its tab closes, and ends in its notice', async () => {
    const tab = await openDownloadsPage()
    await answer({ path: join(out, 'held-a.bin'), gate: 'a' })
    await click(tab, 'hold-a')
    await expect.poll(async () => (await asked()).at(-1)).toBe(join(downloads, 'hold-a.bin'))
    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t!), [WS, tab])
    await expect.poll(() => browserTab(page, WS, tab)).toBeUndefined()
    await release('a')
    expect(web.release('/hold-a.bin')).toBe(true)
    await expect.poll(() => read('held-a.bin').catch(() => null)).toBe('start of /hold-a.bin-end of /hold-a.bin')
    await expect(page.getByTestId('notice-toast').filter({ hasText: 'Downloaded held-a.bin' })).toBeVisible()
  })

  test('two downloads at once keep their own windows, files and notices', async () => {
    const tab = await openDownloadsPage()
    await answer({ path: join(out, 'two-a.bin'), gate: 'two-a' }, { path: join(out, 'two-b.bin'), gate: 'two-b' })
    const before = (await asked()).length
    await click(tab, 'hold-a')
    await click(tab, 'hold-b')
    await expect.poll(async () => (await asked()).length).toBe(before + 2)
    // The second window is answered first; the files still go where their own window said.
    await release('two-b')
    await release('two-a')
    expect(web.release('/hold-b.bin')).toBe(true)
    expect(web.release('/hold-a.bin')).toBe(true)
    await expect.poll(() => read('two-a.bin').catch(() => null)).toBe('start of /hold-a.bin-end of /hold-a.bin')
    await expect.poll(() => read('two-b.bin').catch(() => null)).toBe('start of /hold-b.bin-end of /hold-b.bin')
    await page.getByTestId('strip-notices').click()
    const titles = await page.getByTestId('notice-row-title').allTextContents()
    expect(titles).toContain('Downloaded two-a.bin')
    expect(titles).toContain('Downloaded two-b.bin')
    await page.getByTestId('strip-files').click()
    expect(await staged()).toEqual([])
  })

  test('a local page downloads its own data and a file it builds', async () => {
    await fs.mkdir(join(fixture.workspaceRoot, 'reports'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, 'reports/bed-list.csv'), 'bed,kg\n7,2\n')
    await fs.writeFile(
      join(fixture.workspaceRoot, 'reports/downloads.html'),
      `<!doctype html><title>Local downloads</title><h1>Local downloads</h1>
       <a id="file" href="bed-list.csv" download>Beds</a>
       <script>
         const a = document.createElement('a'); a.id = 'built'; a.download = 'built-in-page.txt'
         a.href = URL.createObjectURL(new Blob(['made by the page'], { type: 'text/plain' })); document.body.append(a)
       </script>`
    )
    await page.getByTestId('tree-node-reports').click()
    await page.getByTestId('tree-node-reports/downloads.html').click()
    const tab = present(await activeIdOf(page, WS), 'the page tab')
    await expect.poll(() => inPage<string>(tab, "document.querySelector('h1')?.textContent ?? ''")).toBe('Local downloads')

    await answer({ path: join(out, 'local-beds.csv') }, { path: join(out, 'local-built.txt') })
    await click(tab, 'file')
    await expect.poll(() => read('local-beds.csv').catch(() => null)).toBe('bed,kg\n7,2\n')
    await click(tab, 'built')
    await expect.poll(() => read('local-built.txt').catch(() => null)).toBe('made by the page')
    expect((await asked()).slice(-2)).toEqual([join(downloads, 'bed-list.csv'), join(downloads, 'built-in-page.txt')])
    await expect(page.getByTestId('notice-toast').filter({ hasText: 'Downloaded local-built.txt' })).toBeVisible()
    expect(await staged()).toEqual([])
  })
})
