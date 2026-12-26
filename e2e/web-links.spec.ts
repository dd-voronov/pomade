// modules: browser, terminal, editor, git, tabs, core
// T-369 e2e — web links open in Pomade: Cmd+click in a terminal, a document (Raw, Live, Rendered) and a
// commit message opens a browser tab in the current project, Cmd+Shift+click the default browser, a
// plain click where one opens links follows the setting, and "Web links open in" swaps the two; the
// browser bar's Open in default browser, for a page and for a local html file. Real mouse clicks; the
// pages come from a local website, and the default browser is `__pomadeOpenedUrls`.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { goTo, newBrowserTab } from './fixtures/browser-pages'
import { configRepo, git } from './fixtures/git-repos'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf, writeWhenReady, writePty, type TabSnap } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const NOTES = 'Projects/alpha/links.md'
const REPORT = 'Projects/alpha/spring yield.html'

type Keys = ('Meta' | 'Shift')[]
const CMD: Keys = ['Meta']
const CMD_SHIFT: Keys = ['Meta', 'Shift']

test.describe('T-369 web links', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let commit: string
  const web = new WebServer()

  const visible = (id: string) => page.getByTestId(id).locator('visible=true')
  const outside = (): Promise<string[]> => app.evaluate(() => (globalThis.__pomadeOpenedUrls ?? []) as string[])
  const windows = (): Promise<number> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  const browserTabs = async (): Promise<TabSnap[]> => (await tabsOf(page, alpha)).filter((t) => t.kind === 'browser')

  /** The centre of character `off` of the first text `marker` in the visible element `within`. */
  const charPoint = async (within: string, marker: string, off = 2): Promise<{ x: number; y: number }> => {
    const at = (): Promise<{ x: number; y: number } | null> =>
      page.evaluate(
        ({ sel, mk, o }) => {
          const host = [...document.querySelectorAll<HTMLElement>(sel)].find((h) => h.offsetParent !== null)
          if (!host) return null
          const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
          const nodes: Node[] = []
          while (walker.nextNode()) nodes.push(walker.currentNode)
          // Over the joined text: xterm may split a run of characters over several spans.
          let at = nodes.map((n) => n.textContent).join('').indexOf(mk)
          if (at < 0) return null
          at += o
          for (const node of nodes) {
            const length = node.textContent?.length ?? 0
            if (at >= length) {
              at -= length
              continue
            }
            const range = document.createRange()
            range.setStart(node, at)
            range.setEnd(node, at + 1)
            const r = range.getBoundingClientRect()
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
          }
          return null
        },
        { sel: within, mk: marker, o: off }
      )
    await expect.poll(at, `"${marker}" in ${within}`).not.toBeNull()
    return present(await at(), marker)
  }
  const clickAt = async (at: { x: number; y: number }, keys: Keys, button: 'left' | 'middle' = 'left'): Promise<void> => {
    // The click carries its keys itself. Pressed as keys, one let go while the focus moves into the page
    // that opens is at times never acknowledged, and the test hangs.
    const modifiers = keys.reduce((sum, k) => sum | (k === 'Meta' ? 4 : 8), 0)
    const cdp = await page.context().newCDPSession(page)
    const mouse = { x: at.x, y: at.y, modifiers }
    await cdp.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseMoved' })
    const buttons = button === 'left' ? 1 : 4
    await cdp.send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed', button, buttons, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased', button, clickCount: 1 })
    await cdp.detach()
  }
  const clickOn = async (target: Locator, keys: Keys): Promise<void> => {
    await target.scrollIntoViewIfNeeded()
    const box = present(await target.boundingBox(), 'the target')
    await clickAt({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, keys)
  }
  const clickText = async (within: string, marker: string, keys: Keys): Promise<void> =>
    clickAt(await charPoint(within, marker), keys)

  /** `act` opens `url` in one new active browser tab right of the active one, and nothing outside. */
  const opensHere = async (url: string, act: () => Promise<void>): Promise<void> => {
    const [tabs, urls, from] = [await tabsOf(page, alpha), await outside(), await activeIdOf(page, alpha)]
    await act()
    await expect.poll(async () => (await tabsOf(page, alpha)).length).toBe(tabs.length + 1)
    const now = await tabsOf(page, alpha)
    const opened = present(now.find((t) => !tabs.some((o) => o.id === t.id)), 'the new tab')
    expect(opened).toMatchObject({ kind: 'browser', url })
    expect(await activeIdOf(page, alpha)).toBe(opened.id)
    expect(now.indexOf(opened)).toBe(now.findIndex((t) => t.id === from) + 1)
    await expectQuiet(async () => {
      expect(await tabsOf(page, alpha)).toHaveLength(tabs.length + 1)
      expect(await outside()).toEqual(urls)
    }, 300)
    await page.evaluate(
      ([p, id, back]) => {
        const s = window.__pomadeStores.useTabsStore.getState()
        s.closeTab(p, id)
        s.setActive(p, back)
      },
      [alpha, opened.id, present(from, 'an active tab')]
    )
  }
  /** `act` hands `url` to the default browser, once, and opens no tab. */
  const opensOutside = async (url: string, act: () => Promise<void>): Promise<void> => {
    const [tabs, urls] = [await tabsOf(page, alpha), await outside()]
    await act()
    await expect.poll(outside).toEqual([...urls, url])
    await expectQuiet(async () => {
      expect(await outside()).toEqual([...urls, url])
      expect(await tabsOf(page, alpha)).toHaveLength(tabs.length)
    }, 300)
  }
  const setPlace = (place: 'pomade' | 'default-browser'): Promise<void> =>
    page.evaluate((v) => window.__pomadeStores.useAppSettingsStore.getState().setWebLinksOpenIn(v), place)

  let termId: string
  const rows = (): string => `[data-term-id="${termId}"] .xterm-rows`
  const showTerminal = (): Promise<void> =>
    page.evaluate(
      ([p, term]) => {
        const s = window.__pomadeStores.useTabsStore.getState()
        s.setActive(p, s.tabsFor(p).find((t) => t.termId === term)!.id)
      },
      [alpha, termId]
    )
  const openNotes = (mode: 'raw' | 'live' | 'rendered'): Promise<void> =>
    page.evaluate(
      ([p, path, m]) => {
        const s = window.__pomadeStores.useTabsStore.getState()
        s.setDocMeta(p, s.openDocByPath(p, path), { mode: m })
      },
      [alpha, NOTES, mode]
    )
  const openCommit = (): Promise<void> =>
    page.evaluate(
      ([p, hash]) => {
        const s = window.__pomadeStores.useTabsStore.getState()
        if (s.tabsFor(p).some((t) => t.id === 'commit-tab')) s.setActive(p, 'commit-tab')
        else s.openTab({ id: 'commit-tab', projectId: p, kind: 'commit', title: 'commit', repo: 'Projects/alpha', hash })
      },
      [alpha, commit]
    )

  test.beforeAll(async () => {
    await web.start()
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    const root = fixture.workspaceRoot
    await fs.writeFile(
      join(root, NOTES),
      `# Links\n\nSee [the beds](${web.url('/beds')}) today.\n\nPlain ${web.url('/seeds')} here.\n\n![sketch](${web.url('/icon.png')})\n`
    )
    await fs.writeFile(join(root, REPORT), '<!doctype html><title>Spring yield</title><h1>Spring yield</h1>')
    // What a program prints: a bare address, and a link it marked itself (OSC 8).
    await fs.writeFile(
      join(root, 'Projects/alpha/output.txt'),
      `copy-me-first\nsee ${web.url('/beds')} now\nread \x1b]8;;${web.url('/seeds')}\x1b\\seeds-page\x1b]8;;\x1b\\ next\n`
    )
    await fs.writeFile(join(root, 'Projects/alpha/mouse.txt'), `\x1b[?1000h\x1b[?1006hwith mouse ${web.url('/greedy')} reports\n`)
    const repo = join(root, 'Projects/alpha')
    git(repo, 'init', '-q', '-b', 'main')
    configRepo(repo)
    git(repo, 'add', 'links.md')
    git(repo, 'commit', '-q', '-m', `Beds\n\nPlan: [the beds](${web.url('/beds')}), [mail](mailto:nora@example.com)`)
    commit = git(repo, 'rev-parse', 'HEAD').trim()

    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await page.getByTestId('tab-add').click()
    await page.getByTestId('tab-add-terminal').click()
    termId = present(await page.locator('[data-term-id]:visible').first().getAttribute('data-term-id'), 'a terminal')
    await writeWhenReady(page, termId, 'clear; cat output.txt\r')
    await expect(page.locator(rows())).toContainText('seeds-page next')
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('terminal: Cmd+click opens a browser tab, Cmd+Shift+click the default browser', async () => {
    await opensHere(web.url('/beds'), () => clickText(rows(), web.url('/beds'), CMD))
    await opensOutside(web.url('/beds'), () => clickText(rows(), web.url('/beds'), CMD_SHIFT))
    const before = await browserTabs()
    await clickText(rows(), web.url('/beds'), [])
    await expectQuiet(async () => expect(await browserTabs()).toEqual(before), 300)
  })

  test('terminal: Cmd+Shift+click after a selection neither extends nor copies it', async () => {
    const from = await charPoint(rows(), 'copy-me-first', 0)
    const to = await charPoint(rows(), 'copy-me-first', 7)
    await page.mouse.move(from.x - 2, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 5 })
    await page.mouse.up()
    const clipboard = (): Promise<string> => page.evaluate(() => window.pomade.app.clipboardRead())
    await expect.poll(clipboard).toMatch(/^copy-me/)
    const copied = await clipboard()
    await opensOutside(web.url('/beds'), () => clickText(rows(), web.url('/beds'), CMD_SHIFT))
    expect(await clipboard()).toBe(copied)
  })

  test('terminal: a link the program marked itself opens the same way, and a plain click asks nothing', async () => {
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      void d.dismiss()
    })
    const point = await charPoint(rows(), 'seeds-page', 5)
    await page.mouse.move(point.x, point.y)
    await opensHere(web.url('/seeds'), () => clickAt(point, CMD))
    await page.mouse.move(point.x + 5, point.y)
    await opensOutside(web.url('/seeds'), () => clickAt(point, CMD_SHIFT))
    const before = await browserTabs()
    await clickAt(point, [])
    await expectQuiet(async () => expect(await browserTabs()).toEqual(before), 300)
    expect(dialogs).toEqual([])
  })

  for (const { mode, host, link } of [
    { mode: 'raw', host: '.cm-content', link: () => web.url('/beds') },
    { mode: 'live', host: '.cm-content', link: () => 'the beds' },
    { mode: 'rendered', host: '.ProseMirror', link: () => 'the beds' }
  ] as const) {
    test(`document in ${mode}: Cmd+click opens a browser tab, Cmd+Shift+click the default browser`, async () => {
      await openNotes(mode)
      await opensHere(web.url('/beds'), () => clickText(host, link(), CMD))
      await opensOutside(web.url('/beds'), () => clickText(host, link(), CMD_SHIFT))
      expect(await browserTabs()).toEqual([])
    })
  }

  test('document: Open in the link popover and an image follow the setting on a plain click', async () => {
    await openNotes('live')
    const openPopover = async (keys: Keys): Promise<void> => {
      await clickText('.cm-content', web.url('/seeds'), [])
      await expect(page.getByTestId('link-popover-open')).toBeVisible()
      await clickOn(page.getByTestId('link-popover-open'), keys)
    }
    await opensHere(web.url('/seeds'), () => openPopover([]))
    const chip = visible('image-chip')
    await opensHere(web.url('/icon.png'), () => chip.click())
    await opensOutside(web.url('/icon.png'), () => clickOn(chip, CMD_SHIFT))
  })

  test('commit message: a plain click and Cmd+click open a browser tab, Cmd+Shift+click the default browser', async () => {
    await openCommit()
    const link = visible('commit-message').getByRole('link', { name: 'the beds' })
    await opensHere(web.url('/beds'), () => link.click())
    await opensHere(web.url('/beds'), () => clickOn(link, CMD))
    await opensOutside(web.url('/beds'), () => clickOn(link, CMD_SHIFT))
    // The window opens no window of its own: one would have Pomade's preload on a web page.
    await link.click({ button: 'middle' })
    await visible('commit-message').getByRole('link', { name: 'mail' }).click()
    await expectQuiet(async () => expect(await windows()).toBe(1), 500)
  })

  test('the setting is in Settings, kept in the workspace, and swaps the two gestures', async () => {
    await page.getByTestId('projects-panel-settings').click()
    await page.getByTestId('settings-nav-browser').click()
    const setting = page.getByTestId('setting-web-links-open-in')
    await expect(setting).toHaveValue('pomade')
    await expect(setting.locator('option')).toHaveText(['Pomade', 'Default browser'])
    await setting.scrollIntoViewIfNeeded()
    await saveShot(SHOTS, page, '01-setting')
    await setting.selectOption('default-browser')
    await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot))['webLinksOpenIn']).toBe('default-browser')
    await page.getByTestId('modal-close').click()

    await showTerminal()
    await opensOutside(web.url('/beds'), () => clickText(rows(), web.url('/beds'), CMD))
    await opensHere(web.url('/beds'), () => clickText(rows(), web.url('/beds'), CMD_SHIFT))
    await openNotes('rendered')
    await opensOutside(web.url('/beds'), () => clickText('.ProseMirror', 'the beds', CMD))
    await opensHere(web.url('/beds'), () => clickText('.ProseMirror', 'the beds', CMD_SHIFT))
    await openCommit()
    const link = visible('commit-message').getByRole('link', { name: 'the beds' })
    await opensOutside(web.url('/beds'), () => link.click())
    await opensHere(web.url('/beds'), () => clickOn(link, CMD_SHIFT))
    await setPlace('pomade')
  })

  test('Open in default browser: the page of a browser tab, a local html file; nothing on a blank tab', async () => {
    await newBrowserTab(page, alpha)
    const button = visible('browser-open-default')
    await expect(button).toBeDisabled()
    await goTo(page, web.url('/garden'))
    await expect.poll(async () => (await browserTabs()).map((t) => t.title)).toContain('Garden Almanac')
    await saveShot(SHOTS, page, '02-bar-web')
    await opensOutside(web.url('/garden'), () => button.click())

    await page.evaluate(([p, path]) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, path), [alpha, REPORT])
    await expect(visible('browser-address')).toHaveValue(/spring%20yield\.html$/)
    await saveShot(SHOTS, page, '03-bar-local')
    const address = `file://${fixture.workspaceRoot}/${REPORT.replace(' ', '%20')}`
    await opensOutside(address, () => button.click())
    await fs.rm(join(fixture.workspaceRoot, REPORT))
    await button.click()
    await expect(page.getByTestId('toast').filter({ hasText: 'There is no file at' })).toBeVisible()
    // Only html files go there, whatever asks.
    for (const other of [`file://${fixture.workspaceRoot}/${NOTES}`, web.url('/beds'), 'file:///Applications/Calculator.app'])
      expect(await page.evaluate((a) => window.pomade.browser.openFileOutside(a).then(() => 'opened', () => 'refused'), other)).toBe('refused')
  })

  test('the Mac names an application for web addresses', async () => {
    const { path } = await app.evaluate(({ app }) => app.getApplicationInfoForProtocol('https://'))
    expect(path).toMatch(/\.app$/)
  })

  // Last: the reports it turns on go to the shell as typed text.
  test('terminal: a program that owns the mouse leaves both gestures to the link', async () => {
    await showTerminal()
    await writePty(page, termId, 'clear; cat mouse.txt\r')
    await expect(page.locator(rows())).toContainText('with mouse')
    await opensHere(web.url('/greedy'), () => clickText(rows(), web.url('/greedy'), CMD))
    await opensOutside(web.url('/greedy'), () => clickText(rows(), web.url('/greedy'), CMD_SHIFT))
  })
})
