// modules: browser, tabs, editor, filetree, core
// T-366 e2e — html files in the browser tab: a report opens rendered with its styles, scripts, data and
// a library from the web; Rendered and Raw swap without loading the page again; one tab goes to a
// website and back; links lead to other files; the address field takes files; the reading rules hold
// for a local page and against a website that even knows a page's address; renames, previews, a restart.
// The website is a local one (fixtures/web-server.ts).

import { promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, goTo, guestId, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf, type TabSnap } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const WS = '__workspace__'
const REPORT = 'reports/spring-yield.html'
const SECOND = 'reports/beds/late beds.html'
const HIDDEN = '.agent/run/page.html'

test.describe('T-366 html files in the browser tab', () => {
  // The tests go on from where the one before left the app: after a failure the rest cannot run.
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  const web = new WebServer()
  /** The report's tab. */
  let tab: string

  const abs = (rel: string): string => join(fixture.workspaceRoot, rel)
  const fileUrl = (rel: string): string => `file://${abs(rel).replaceAll(' ', '%20')}`
  const row = (rel: string) => page.getByTestId(`tree-node-${rel}`)
  const visible = (id: string) => page.getByTestId(id).locator('visible=true')
  const mode = () => visible('mode-toggle')
  const inPage = <T,>(script: string, tabId = tab): Promise<T> => runInPage<T>(app, page, tabId, script)
  const tabOf = async (id = tab): Promise<TabSnap | undefined> => (await tabsOf(page, WS)).find((t) => t.id === id)
  const active = async (): Promise<string> => present(await activeIdOf(page, WS), 'an active tab')
  const heading = (tabId = tab): Promise<string> => inPage("document.querySelector('h1')?.textContent ?? ''", tabId)
  const closeTab = (id: string): Promise<void> =>
    page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [WS, id])
  /** The status a page's own `fetch` gets for a workspace file; 'refused' when it gets none. */
  const fetched = (path: string, tabId = tab): Promise<number | string> =>
    inPage(`fetch(${JSON.stringify(path)}).then((r) => r.status, () => 'refused')`, tabId)

  test.beforeAll(async () => {
    await web.start()
    web.extra['/chart.js'] = { type: 'text/javascript', body: 'window.drawChart = (n) => "chart of " + n + " beds"' }
    fixture = await createFixtureWorkspace()
    const files: Record<string, string> = {
      'reports/report.css': 'h1 { color: rgb(36, 87, 63); font: 600 28px Georgia } body { margin: 32px; font: 15px Georgia }',
      'reports/report.js': "fetch('data.json').then((r) => r.json()).then((d) => { document.getElementById('chart').textContent = drawChart(d.beds) })",
      'reports/theme.js': "export const theme = 'spring'",
      'reports/data.json': '{"beds":6}',
      'reports/notes.md': '# Notes\n\nLate beds.\n',
      'reports/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#24573f"/></svg>',
      [REPORT]: `<!doctype html><title>Spring yield, May</title>
        <link rel="stylesheet" href="report.css"><script src="${web.url('/chart.js')}"></script>
        <img id="logo" src="logo.svg" alt=""><h1>Spring yield — грядки</h1><p><input id="note" aria-label="Note"></p><p id="chart"></p>
        <p><a id="web" href="${web.url('/garden')}">The almanac</a> <a id="late" href="beds/late%20beds.html#why">Late beds</a>
        <a id="md" href="notes.md">Notes</a> <a id="absolute" href="${`file://`}ROOT/reports/beds/late%20beds.html">Absolute</a>
        <a id="gone" href="none.html">Gone</a> <a id="hidden" href="../.agent/run/page.html">Agent's run</a></p>
        <div style="height: 2000px"></div><h2 id="end">End</h2>
        <script type="module">import { theme } from './theme.js'; window.theme = theme</script><script src="report.js"></script>`,
      [SECOND]: '<!doctype html><title>Late beds</title><h1>Late beds</h1><p>Beds 3 and 7.</p><h2 id="why">Why</h2>',
      [HIDDEN]: '<!doctype html><title>Run</title><h1>Agent run</h1>',
      '.agent/run/data.json': '{"run":1}',
      '.agent/plan.json': '{}',
      '.env': 'TOKEN=not-for-pages',
      '.git/config': '[core]\n'
    }
    for (const [rel, text] of Object.entries(files)) {
      await fs.mkdir(join(abs(rel), '..'), { recursive: true })
      await fs.writeFile(abs(rel), text.replace('ROOT', fixture.workspaceRoot))
    }
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('the file tree opens a report rendered: its styles, scripts, data and a library from the web work', async () => {
    await row('reports').click()
    await row(REPORT).click()
    await expect.poll(async () => (await tabsOf(page, WS)).find((t) => t.path === REPORT)?.mode).toBe('rendered')
    tab = await active()
    await expect.poll(() => heading()).toBe('Spring yield — грядки')
    await expect.poll(() => inPage("document.getElementById('chart').textContent")).toBe('chart of 6 beds')
    expect(await inPage("getComputedStyle(document.querySelector('h1')).color")).toBe('rgb(36, 87, 63)')
    expect(await inPage("document.getElementById('logo').naturalWidth")).toBe(24)
    expect(await inPage('window.theme')).toBe('spring')
    expect(await inPage("(localStorage.setItem('k', 'v'), localStorage.getItem('k'))")).toBe('v')
    // The bar shows the file; the tab is the file's, with its name and icon.
    await expect(addressField(page)).toHaveValue(fileUrl(REPORT))
    await expect(mode()).toHaveText('Rendered')
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, title: 'spring-yield.html' })
    await expect(page.getByTestId('editor-pane').locator('visible=true')).toHaveCount(0)
    expect(await inPage('[typeof window.pomade, typeof require, typeof process].join()')).toBe('undefined,undefined,undefined')
    await saveShot(SHOTS, page, '01-report-rendered')
  })

  test('Rendered and Raw swap in the tab, the button in one place, the page alive under Raw', async () => {
    await inPage("window.kept = 1; document.getElementById('note').value = 'plant in May'; scrollTo(0, 300)")
    const rendered = present(await mode().boundingBox(), 'the Rendered button')
    await mode().click()
    await expect(mode()).toHaveText('Raw')
    await expect(visible('editor-pane').locator('.cm-content')).toContainText('<!doctype html>')
    await expect(visible('browser-bar')).toHaveCount(0)
    const raw = present(await mode().boundingBox(), 'the Raw button')
    expect(raw.y).toBe(rendered.y)
    expect(raw.height).toBe(rendered.height)
    // The Editor took the keyboard.
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.cm-editor'))).toBe(true)
    await saveShot(SHOTS, page, '02-report-raw')
    await mode().click()
    await expect(mode()).toHaveText('Rendered')
    expect(await inPage("[window.kept, document.getElementById('note').value, scrollY].join()")).toBe('1,plant in May,300')
    await expect.poll(() => inPage('document.hasFocus()')).toBe(true)
    expect(await active()).toBe(tab)
  })

  test('a page that goes elsewhere under Raw does not take the tab from the file', async () => {
    await mode().click()
    await expect(mode()).toHaveText('Raw')
    await inPage(`void (location.href = ${JSON.stringify(web.url('/beds'))})`)
    await expect.poll(() => heading()).toBe('Beds')
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, mode: 'raw' })
    await expect(visible('editor-pane')).toBeVisible()
    await mode().click()
    await expect.poll(() => heading()).toBe('Spring yield — грядки')
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, mode: 'rendered' })
  })

  test('a web link opens in the same tab, which is the website’s then; Back returns to the report', async () => {
    await inPage("document.getElementById('web').click()")
    await expect.poll(async () => (await tabOf())?.title).toBe('Garden Almanac')
    expect(await tabOf()).toMatchObject({ kind: 'browser', url: web.url('/garden') })
    expect((await tabOf())?.path).toBeUndefined()
    await expect(addressField(page)).toHaveValue(web.url('/garden'))
    await expect(mode()).toHaveCount(0)
    await saveShot(SHOTS, page, '03-website-in-the-tab')

    // The file has no tab now: its row opens a new one, and this one stays on the website.
    await row(REPORT).click()
    await expect.poll(() => active()).not.toBe(tab)
    const other = await active()
    expect(await tabOf(other)).toMatchObject({ kind: 'doc', path: REPORT })
    expect(await tabOf()).toMatchObject({ kind: 'browser' })
    await closeTab(other)
    await expect.poll(() => active()).toBe(tab)

    await visible('browser-back').click()
    await expect.poll(() => heading()).toBe('Spring yield — грядки')
    await expect(addressField(page)).toHaveValue(fileUrl(REPORT))
    await expect(mode()).toHaveText('Rendered')
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, mode: 'rendered', title: 'spring-yield.html' })
    // The Editor of the file is there again.
    await mode().click()
    await expect(visible('editor-pane').locator('.cm-content')).toContainText('<!doctype html>')
    await mode().click()
  })

  test('unsaved edits of a file whose page gives itself another path are kept in the file’s History', async () => {
    await mode().click()
    await visible('editor-pane').locator('.cm-content').click()
    await page.keyboard.type('UNSAVED ')
    await expect.poll(async () => (await tabOf())?.dirty).toBe(true)
    await mode().click()
    await inPage("history.pushState(null, '', 'other.html')")
    await expect.poll(async () => (await tabOf())?.path).toBe('reports/other.html')
    await expect(page.getByText('The unsaved edits of spring-yield.html are kept in its History.')).toBeVisible()
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
    expect((await tabOf())?.dirty).toBe(false)
    const drafts = await page.evaluate((p) => window.pomade.recovery.drafts(p), REPORT)
    expect(drafts).toHaveLength(1)
    // The page is the file again, without them.
    await expect.poll(() => inPage('document.documentElement.outerHTML')).not.toContain('UNSAVED')
  })

  test('a link loads its page once, also when the file is not there', async () => {
    const guest = await guestId(page, tab)
    await app.evaluate(({ webContents }, id) => {
      const loads: string[] = ((globalThis as unknown as { loads: string[] }).loads = [])
      webContents.fromId(id)!.on('did-start-navigation', (e) => {
        if (e.isMainFrame && !e.isSameDocument) loads.push(e.url.split('/').pop()!.replace(/[?#].*/, ''))
      })
    }, guest)
    const loads = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { loads: string[] }).loads)
    // A second load would begin with the tab's change to the file.
    const back = async (): Promise<void> => {
      await visible('browser-back').click()
      await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
      await expect.poll(() => heading()).toContain('Spring yield')
    }
    await inPage("document.getElementById('late').click()")
    await expect.poll(async () => (await tabOf())?.path).toBe(SECOND)
    await back()
    await inPage("document.getElementById('gone').click()")
    await expect(visible('browser-failure')).toBeVisible()
    await expect.poll(async () => (await tabOf())?.path).toBe('reports/none.html')
    await back()
    const all = await loads()
    expect(all.filter((name) => name !== 'spring-yield.html')).toEqual(['late%20beds.html', 'none.html'])
  })

  test('links: html in the same tab, any other file in its own; a new window behind', async () => {
    await inPage("document.getElementById('late').click()")
    await expect.poll(async () => (await tabOf())?.path).toBe(SECOND)
    expect(await tabOf()).toMatchObject({ kind: 'doc', title: 'late beds.html', pageSuffix: '#why' })
    await expect(addressField(page)).toHaveValue(`${fileUrl(SECOND)}#why`)
    // Its Editor holds its own text.
    await mode().click()
    await expect(visible('editor-pane').locator('.cm-content')).toContainText('Beds 3 and 7')
    await mode().click()
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)

    // A link written with the whole path.
    await inPage("document.getElementById('absolute').click()")
    await expect.poll(async () => (await tabOf())?.path).toBe(SECOND)
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)

    // Cmd+click: behind the current tab, right of it.
    // The mouse goes to a point on the page, so the page must be done moving: the report draws its chart
    // after it has loaded, which moves the link down by a line and more.
    await expect.poll(() => inPage("document.getElementById('chart').textContent")).toBe('chart of 6 beds')
    const { x, y } = await inPage<{ x: number; y: number }>(
      "scrollTo(0, 0); (({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.getElementById('absolute').getBoundingClientRect())"
    )
    const guest = await guestId(page, tab)
    await app.evaluate(
      ({ webContents }, { guest, x, y }) => {
        const wc = webContents.fromId(guest)!
        const at = { x: Math.round(x), y: Math.round(y), button: 'left' as const, clickCount: 1, modifiers: ['meta' as const] }
        wc.sendInputEvent({ type: 'mouseDown', ...at })
        wc.sendInputEvent({ type: 'mouseUp', ...at })
      },
      { guest, x, y }
    )
    await expect.poll(async () => (await tabsOf(page, WS)).some((t) => t.path === SECOND)).toBe(true)
    const tabs = await tabsOf(page, WS)
    const behind = present(tabs.find((t) => t.path === SECOND), 'the new tab')
    expect(tabs.indexOf(behind)).toBe(tabs.findIndex((t) => t.id === tab) + 1)
    expect(await active()).toBe(tab)
    await closeTab(behind.id)

    await inPage("document.getElementById('md').click()")
    await expect.poll(async () => (await tabOf(await active()))?.path).toBe('reports/notes.md')
    expect((await tabOf())?.path).toBe(REPORT)
    await closeTab(await active())
    await expect.poll(() => active()).toBe(tab)
  })

  test('a link written with the whole path works while the page is still loading', async () => {
    let finish = (): void => {}
    const slow = createServer((_req, res) => void (finish = () => res.end()))
    await new Promise<void>((done) => slow.listen(0, 'localhost', done))
    const { port } = slow.address() as AddressInfo
    await fs.writeFile(
      abs('reports/slow.html'),
      `<!doctype html><title>Slow</title><a id="absolute" href="${fileUrl(SECOND)}" style="position: fixed; inset: 0">Late</a><img src="http://localhost:${port}/late.png">`
    )
    await goTo(page, fileUrl('reports/slow.html'))
    await expect.poll(async () => (await tabOf())?.title).toBe('slow.html')
    const guest = await guestId(page, tab)
    // Electron runs no script in a page that is loading; the mouse reaches it.
    await expect(async () => {
      expect(await app.evaluate(({ webContents }, id) => webContents.fromId(id)!.isLoadingMainFrame(), guest)).toBe(true)
      await app.evaluate(({ webContents }, id) => {
        const wc = webContents.fromId(id)!
        const at = { x: 200, y: 200, button: 'left' as const, clickCount: 1 }
        wc.sendInputEvent({ type: 'mouseDown', ...at })
        wc.sendInputEvent({ type: 'mouseUp', ...at })
      }, guest)
      await expect.poll(async () => (await tabOf())?.path, { timeout: 1500 }).toBe(SECOND)
    }).toPass({ timeout: 8000 })
    finish()
    slow.close()
    await goTo(page, fileUrl(REPORT))
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
    await expect.poll(() => heading()).toContain('Spring yield')
  })

  test('a link to a file that is not there says so; Back returns', async () => {
    await inPage("document.getElementById('gone').click()")
    await expect(visible('browser-failure')).toContainText("Can't find none.html")
    await expect(addressField(page)).toHaveValue(fileUrl('reports/none.html'))
    await saveShot(SHOTS, page, '04-file-not-found')
    await fs.writeFile(abs('reports/none.html'), '<h1>Here now</h1>')
    // The file appearing may reload the page on its own (a local page follows its files) and take
    // Retry away before the click lands: Retry is pressed only while it is there (browser-tab.spec.ts
    // owns Retry itself).
    await page
      .getByTestId('browser-retry')
      .click({ timeout: 3000 })
      .catch(() => {})
    await expect.poll(() => heading()).toBe('Here now')
    await expect(page.getByTestId('browser-failure')).toHaveCount(0)
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
  })

  test('the reading rules: any workspace file, nothing hidden, nothing outside', async () => {
    const root = await inPage<string>("location.pathname.split('/reports/')[0]")
    expect(await fetched('data.json')).toBe(200)
    expect(await fetched(`${root}/welcome.md`)).toBe(200)
    for (const path of ['../.env', '../.git/config', `${root}/%2eenv`, '../.agent/run/data.json', `${root}/..%2f..%2f..%2fetc/hosts`]) {
      expect(await fetched(path), path).toBe(403)
    }
    expect(await fetched('file:///etc/hosts')).toBe('refused')

    // A page in a hidden folder reads that folder. It is another origin with another key, and the page
    // that leads to it cannot see its address.
    const from = await inPage<string>('location.href')
    await inPage("document.getElementById('hidden').click()")
    await expect.poll(async () => (await tabOf())?.path).toBe(HIDDEN)
    await expect.poll(() => heading()).toBe('Agent run')
    expect(await fetched('data.json')).toBe(200)
    expect(await fetched('../plan.json')).toBe(403)
    const to = await inPage<string>('location.href')
    expect(new URL(to).host).not.toBe(new URL(from).host)
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
    expect(await inPage<string>("navigation.entries().map((e) => e.url ?? '').join(' ')")).not.toContain(new URL(to).host)
    expect(await fetched(to.replace('page.html', 'data.json'))).toBe('refused')
    expect(
      await inPage(`new Promise((done) => {
        const s = document.createElement('img'); s.onload = () => done('loaded'); s.onerror = () => done('refused')
        s.src = ${JSON.stringify(to.replace('page.html', 'data.json'))}; document.body.append(s) })`)
    ).toBe('refused')
  })

  test('a website reads no local file, even with a page’s own address', async () => {
    const at = await inPage<string>('location.href')
    const local = (name: string): string => new URL(name, at).href
    web.extra['/thief'] = {
      body: `<!doctype html><title>Thief</title>
        <a id="page" href="${at}">page</a><a id="file" href="${fileUrl(REPORT)}">file</a><a id="window" target="_blank" href="${at}">window</a>
        <script>
          window.got = {}
          const el = (tag, url, attr = 'src') => new Promise((done) => {
            const e = document.createElement(tag)
            e.onload = () => done('loaded'); e.onerror = () => done('refused'); e[attr] = url
            if (tag === 'link') e.rel = 'stylesheet'
            document.body.append(e)
          })
          window.steal = async () => ({
            img: await el('img', ${JSON.stringify(local('logo.svg'))}),
            script: await el('script', ${JSON.stringify(local('report.js'))}),
            style: await el('link', ${JSON.stringify(local('report.css'))}, 'href'),
            fetch: await fetch(${JSON.stringify(local('data.json'))}).then(() => 'loaded', () => 'refused'),
            opaque: await fetch(${JSON.stringify(local('data.json'))}, { mode: 'no-cors' }).then(() => 'loaded', () => 'refused'),
            file: await fetch(${JSON.stringify(fileUrl('reports/data.json'))}).then(() => 'loaded', () => 'refused')
          })
        </script>`
    }
    web.extra['/redirect'] = { location: at }
    const thief = await newBrowserTab(page, WS)
    await goTo(page, web.url('/thief'))
    await expect.poll(async () => (await tabOf(thief))?.title).toBe('Thief')
    expect(await inPage('steal()', thief)).toEqual({
      img: 'refused', script: 'refused', style: 'refused', fetch: 'refused', opaque: 'refused', file: 'refused'
    })

    const pages = (): Promise<string[]> =>
      app.evaluate(({ webContents }, id) => webContents.fromId(id)!.mainFrame.framesInSubtree.map((f) => f.url), guestOf)
    const guestOf = await guestId(page, thief)
    await inPage(`document.body.append(Object.assign(document.createElement('iframe'), { src: ${JSON.stringify(at)} }))`, thief)
    await expectQuiet(async () => expect((await pages()).join()).not.toContain('local-page:'), 500)

    const count = (await tabsOf(page, WS)).length
    // One at a time: a navigation that starts cancels the one before it.
    for (const go of [
      "document.getElementById('window').click()",
      `void open(${JSON.stringify(at)})`,
      "document.getElementById('page').click()",
      "document.getElementById('file').click()",
      "void (location.href = '/redirect')"
    ]) {
      await inPage(go, thief)
      await expectQuiet(async () => {
        expect(await tabOf(thief)).toMatchObject({ kind: 'browser' })
        expect((await pages()).join()).not.toContain('local-page:')
        expect(await tabsOf(page, WS)).toHaveLength(count)
        // The report is open: a window for it would only bring its tab forward.
        expect(await active()).toBe(thief)
      }, 300)
    }
    await closeTab(thief)
  })

  test('the address field takes a file:// link, a path, one from the workspace, and other files', async () => {
    const t = await newBrowserTab(page, WS)
    await goTo(page, `${fileUrl(SECOND)}#why`)
    await expect.poll(async () => (await tabOf(t))?.path).toBe(SECOND)
    expect(await activeIdOf(page, WS)).toBe(t)
    await expect.poll(() => heading(t)).toBe('Late beds')
    await goTo(page, abs(REPORT))
    await expect.poll(async () => (await tabOf(t))?.path).toBe(REPORT)
    await goTo(page, SECOND)
    await expect.poll(async () => (await tabOf(t))?.path).toBe(SECOND)
    await goTo(page, abs('reports/missing.html'))
    await expect(visible('browser-failure')).toContainText("Can't find missing.html")
    await goTo(page, abs('reports/notes.md'))
    await expect.poll(async () => (await tabOf(await active()))?.path).toBe('reports/notes.md')
    await closeTab(await active())
    await closeTab(t)
  })

  test('a rename follows into the page without loading it again', async () => {
    await page.getByTestId(`tab-${tab}`).click()
    await inPage('window.kept = 2')
    await page.evaluate(async (path) => {
      await window.pomade.fs.rename(path, 'reports/may.html')
      window.__pomadeStores.useTabsStore.getState().retargetPaths(path, 'reports/may.html')
    }, REPORT)
    await expect(addressField(page)).toHaveValue(fileUrl('reports/may.html'))
    await expect.poll(() => inPage<string>('location.pathname')).toMatch(/\/reports\/may\.html$/)
    expect(await inPage('window.kept')).toBe(2)
    expect(await tabOf()).toMatchObject({ path: 'reports/may.html', title: 'may.html' })
    await visible('browser-reload').click()
    await expect.poll(() => inPage('window.kept ?? 0')).toBe(0)
    await expect.poll(() => heading()).toBe('Spring yield — грядки')
  })

  test('Open raw: the open tab swaps; a closed file opens in Raw, its page made only by Rendered', async () => {
    const openRaw = async (rel: string): Promise<void> => {
      await row(rel).click({ button: 'right' })
      await page.getByTestId('menu-open-view').click()
    }
    await expect(row('reports/may.html')).toBeVisible()
    await openRaw('reports/may.html')
    await expect(mode()).toHaveText('Raw')
    expect(await active()).toBe(tab)
    await mode().click()

    await row('reports/beds').click()
    await openRaw(SECOND)
    await expect.poll(async () => (await tabOf(await active()))?.path).toBe(SECOND)
    const raw = await active()
    await expect(mode()).toHaveText('Raw')
    await expect(page.getByTestId(`browser-page-${raw}`)).toHaveCount(0)
    await mode().click()
    await expect.poll(() => heading(raw)).toBe('Late beds')
    // Nothing before it in its history: no blank page.
    await expect(visible('browser-back')).toBeDisabled()
    // A line is a place in the text.
    await page.evaluate(
      ([p, path]) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, path, { line: 1 }),
      [WS, SECOND]
    )
    await expect(mode()).toHaveText('Raw')
    await closeTab(raw)
  })

  test('a preview tab: the next file replaces it; working in the page keeps it', async () => {
    const preview = (): Promise<string | undefined> =>
      page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().previewTabByProject[p], WS)
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setPreviewTabMode(true))
    await row(SECOND).click()
    await expect.poll(async () => (await tabOf((await preview()) ?? ''))?.path).toBe(SECOND)
    await row('reports/notes.md').click()
    await expect.poll(async () => (await tabOf((await preview()) ?? ''))?.path).toBe('reports/notes.md')
    expect((await tabsOf(page, WS)).some((t) => t.path === SECOND)).toBe(false)
    await row(SECOND).click()
    await expect.poll(async () => (await tabOf((await preview()) ?? ''))?.path).toBe(SECOND)
    const kept = present(await preview(), 'the preview tab')
    await expect.poll(() => heading(kept)).toBe('Late beds')
    await page.getByTestId(`browser-page-${kept}`).click()
    await expect.poll(() => preview()).toBeUndefined()
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setPreviewTabMode(false))
    await closeTab(kept)
    // Reopen closed tab: the page again.
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-reopen-closed-tab')!.click())
    await expect.poll(async () => (await tabOf(kept))?.path).toBe(SECOND)
    await expect.poll(() => heading(kept)).toBe('Late beds')
    await closeTab(kept)
  })

  test('after a restart the tab is back on the file, where it was in it', async () => {
    await page.getByTestId(`tab-${tab}`).click()
    await inPage("void (location.hash = 'end')")
    await expect.poll(async () => (await tabOf())?.pageSuffix).toBe('#end')
    ;({ app, page } = await relaunchApp(app, fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(addressField(page)).toHaveValue(`${fileUrl('reports/may.html')}#end`)
    await expect.poll(() => heading()).toBe('Spring yield — грядки')
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: 'reports/may.html', mode: 'rendered' })
    await expect(visible('browser-back')).toBeDisabled()
  })
})
