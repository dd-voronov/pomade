// Pomade — T-375: saving the page a tab shows as a complete html, without Electron: the name, the Save
// window's answer, where the page waits meanwhile, and the move into place.
//
// A complete page is a file and a folder beside it (`Garden.html` and `Garden_files/`, which the file's
// links name). It is written into a staging folder of Pomade's own under the name it will have, and moved
// to the folder the Save window chose only when whole: an interrupted or failed save leaves nothing at
// the destination, and one that replaces an earlier save swaps the folder and the file in a way that puts
// the earlier one back if the swap fails.
//
// A web page is saved by Chromium (`webContents.savePage`, which writes the file and the folder). A local
// page cannot be: Chromium saves only the addresses of the web and of files, not the private scheme local
// pages are served from (`main/local-pages.ts`). So a local page is assembled here from a snapshot of
// what the page shows (`snapshotScript`), and every file it names is read through the reading rules,
// the same ones the page itself was served under (`serve`). Its address, which holds a secret key, is in
// no byte written: a link to a local file is written as its `file://` address.

import { randomUUID } from 'node:crypto'
import { createWriteStream, promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebStream } from 'node:stream/web'

import { fileAddress, parseLocalPageUrl } from '@shared/local-pages'
import type { DrainedNotice } from '@shared/types'
import { savedNotice, shownFolder, suggestedName, type DownloadEnv } from './download-core'

/** The longest name a saved page is suggested under, before `.html`. */
const NAME_MAX = 150
/** A page names no more files than this to be saved; the rest stay as `file://` links. */
const MAX_FILES = 2000

/** The name a page is suggested under in the Save window: its title, else `fallback`, made safe. */
export function pageFileName(title: string, fallback: string): string {
  const own = title.trim().replace(/\.html?$/i, '')
  const name = suggestedName(own === '' ? fallback : own).slice(0, NAME_MAX).trim()
  return `${name === '' ? 'page' : name}.html`
}

const exists = (path: string): Promise<boolean> => fs.access(path).then(() => true, () => false)
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code

/** Where a page lands: its file and the folder its file's links name, which is the file's name without
 *  extension and `_files`. */
export interface PageTarget {
  html: string
  folder: string
  /** The file is there already (the Save window asked about it), so it and its folder are replaced. */
  replace: boolean
}

const targetOf = (dir: string, base: string, ext: string, replace: boolean): PageTarget => ({
  html: join(dir, base + ext),
  folder: join(dir, `${base}_files`),
  replace
})

/** The target for the path the Save window gave. A file there is replaced (the window asked); a folder
 *  of that name beside it that no earlier save of this page left (no file there) is never replaced: the
 *  page then takes the next numbered name, for the file and its folder. */
export async function pageTarget(chosen: string): Promise<PageTarget> {
  const ext = extname(chosen)
  const base = basename(chosen, ext)
  const dir = dirname(chosen)
  if (await exists(chosen)) return targetOf(dir, base, ext, true)
  for (let n = 0; ; n++) {
    const candidate = targetOf(dir, n === 0 ? base : `${base} (${n})`, ext, false)
    if (!(await exists(candidate.folder)) && !(await exists(candidate.html))) return candidate
    if (n >= 1000) throw new Error(`There is no free name for ${basename(chosen)} in ${dir}`)
  }
}

/** Move `from` (a file or a folder) to `to`, across volumes too. */
async function moveTo(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to)
  } catch (err) {
    if (codeOf(err) !== 'EXDEV') throw err
    await fs.cp(from, to, { recursive: true })
    await fs.rm(from, { recursive: true, force: true })
  }
}

/** Put `from` at `to`, which nobody has: never over a file that appeared meanwhile. */
async function putNew(from: string, to: string): Promise<void> {
  try {
    await fs.link(from, to)
  } catch (err) {
    if (codeOf(err) === 'EEXIST') throw new Error(`${basename(to)} appeared meanwhile, so the page was not saved over it`)
    // A disk without hard links: copy instead.
    await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL)
  }
  await fs.rm(from, { force: true })
}

/** The file `from.html` and the folder `from.folder` (null: the page has no files) to their target.
 *  Both are first moved beside the target under hidden names, then swapped in: the folder first, the
 *  file last. If the swap fails the earlier folder is put back; whatever was set aside is removed. */
export async function placePage(from: { html: string; folder: string | null }, to: PageTarget): Promise<void> {
  const tag = randomUUID().slice(0, 8)
  const beside = (path: string, kind: string): string => join(dirname(path), `.${basename(path)}.${tag}.${kind}`)
  const html = beside(to.html, 'part')
  const folder = from.folder === null ? null : beside(to.folder, 'part')
  const old = beside(to.folder, 'old')
  let swapped = false
  let aside = false
  try {
    await moveTo(from.html, html)
    if (folder !== null && from.folder !== null) {
      await moveTo(from.folder, folder)
      if (await exists(to.folder)) {
        await fs.rename(to.folder, old)
        aside = true
      }
      await fs.rename(folder, to.folder)
      swapped = true
    }
    if (to.replace) await fs.rename(html, to.html)
    else await putNew(html, to.html)
  } catch (err) {
    if (swapped) await fs.rm(to.folder, { recursive: true, force: true })
    if (aside) await fs.rename(old, to.folder).catch(() => undefined)
    aside = false
    throw err
  } finally {
    await Promise.all([html, folder, aside ? old : null].map((p) => (p === null ? null : fs.rm(p, { recursive: true, force: true }))))
  }
}

// ─── A local page ─────────────────────────────────────────────────────────────

/** What the page shows, as `snapshotScript` reads it: its html with every address of a file of its own
 *  replaced by a token, those addresses, and the css written in the page itself. */
export interface PageSnapshot {
  title: string
  /** The page's address, which relative addresses in its css are read against. */
  base: string
  html: string
  /** The files the html names, by the number in its tokens (`@@pomade-ref-N@@`). */
  refs: string[]
  /** The css of `<style>` elements and `style` attributes that names files (`@@pomade-css-N@@`). */
  css: { text: string; attribute: boolean }[]
}

/** The page's `title` and the html with tokens for what is to be saved. Runs in Pomade's isolated
 *  world, on a copy of the document: the page itself is not changed. What it returns is the page's own
 *  and untrusted (`isSnapshot`). */
export const snapshotScript = `(() => {
  const base = document.baseURI
  const refs = []
  const seen = new Map()
  const css = []
  const resolve = (value) => { try { return new URL(value, base) } catch { return null } }
  const own = (url) => url && url.protocol === 'local-page:'
  const token = (value) => {
    const url = resolve(value)
    if (!own(url)) return value
    const hash = url.hash
    url.hash = ''
    let n = seen.get(url.href)
    if (n === undefined) { n = refs.length; refs.push(url.href); seen.set(url.href, n) }
    return '@@pomade-ref-' + n + '@@' + hash
  }
  const srcset = (value) => value.split(',').map((part) => {
    const [url, ...rest] = part.trim().split(/\\s+/)
    return url ? [token(url), ...rest].join(' ') : part
  }).join(', ')
  const cssToken = (text, attribute) => {
    if (!/url\\(|@import/i.test(text)) return text
    css.push({ text, attribute })
    return '@@pomade-css-' + (css.length - 1) + '@@'
  }
  const copy = document.cloneNode(true)
  const FILES = { img: ['src'], script: ['src'], link: ['href'], iframe: ['src'], frame: ['src'], embed: ['src'], source: ['src'],
    track: ['src'], video: ['src', 'poster'], audio: ['src'], input: ['src'], object: ['data'], image: ['href', 'xlink:href'],
    use: ['href', 'xlink:href'], body: ['background'], table: ['background'], td: ['background'], th: ['background'] }
  const LINKS = { a: 'href', area: 'href', form: 'action' }
  for (const el of copy.querySelectorAll('*')) {
    const name = el.localName
    for (const attr of FILES[name] || []) {
      const value = el.getAttribute(attr)
      if (value !== null && !(name === 'input' && el.type !== 'image')) el.setAttribute(attr, token(value))
    }
    if (el.hasAttribute('srcset') && (name === 'img' || name === 'source')) el.setAttribute('srcset', srcset(el.getAttribute('srcset')))
    const link = LINKS[name] && el.getAttribute(LINKS[name])
    if (link) {
      const url = resolve(link)
      if (own(url)) el.setAttribute(LINKS[name], 'file://' + url.pathname.replace(/^\\/[^/]+/, '') + url.search + url.hash)
    }
    const style = el.getAttribute('style')
    if (style) el.setAttribute('style', cssToken(style, true))
    if (name === 'style') el.textContent = cssToken(el.textContent, false)
  }
  for (const el of copy.querySelectorAll('base, meta[charset], meta[http-equiv="content-type" i]')) el.remove()
  const meta = copy.createElement('meta')
  meta.setAttribute('charset', 'utf-8')
  copy.head.prepend(meta)
  const doctype = document.doctype ? new XMLSerializer().serializeToString(document.doctype) : ''
  return { title: document.title, base, html: doctype + copy.documentElement.outerHTML, refs, css }
})()`

/** Whether `value`, which a page returned, is a snapshot's shape. */
export function isSnapshot(value: unknown): value is PageSnapshot {
  const v = value as Partial<PageSnapshot> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.title === 'string' &&
    typeof v.base === 'string' &&
    typeof v.html === 'string' &&
    Array.isArray(v.refs) &&
    v.refs.every((r) => typeof r === 'string') &&
    Array.isArray(v.css) &&
    v.css.every((c) => typeof (c as { text?: unknown })?.text === 'string' && typeof (c as { attribute?: unknown }).attribute === 'boolean')
  )
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s][^)]*?))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')/gi

/** Rewrite the files a stylesheet names: `replace` gets each address as written and answers what to
 *  write instead (null: leave it). */
export function rewriteCss(css: string, replace: (written: string) => string | null): string {
  return css.replace(CSS_URL, (whole, dq: string | undefined, sq: string | undefined, bare: string | undefined, idq: string | undefined, isq: string | undefined) => {
    const written = dq ?? sq ?? bare ?? idq ?? isq ?? ''
    const next = written === '' ? null : replace(written)
    if (next === null) return whole
    return whole.startsWith('@') ? `@import "${next}"` : `url("${next}")`
  })
}

/** The page address `written` in a page at `base` names, without its `#fragment`; null when it is no
 *  address of the private scheme. */
function localAddress(written: string, base: string): { url: string; hash: string } | null {
  try {
    const url = new URL(written, base)
    if (url.protocol !== 'local-page:') return null
    const hash = url.hash
    url.hash = ''
    return { url: url.href, hash }
  } catch {
    return null
  }
}

/** A page address holds a secret key: it becomes the `file://` address of the file it names. */
const KEY_PREFIX = /local-page:\/\/[a-z0-9-]+\/[0-9a-f]{48}\//gi
export const withoutKeys = (text: string): string => text.replace(KEY_PREFIX, 'file:///')

const escapeAttribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\u00a0/g, '&nbsp;')
const inLink = (name: string): string => encodeURIComponent(name).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** A file name for the files folder, safe and free (the volume is case-insensitive). */
function freeName(wanted: string, taken: Set<string>): string {
  const clean = suggestedName(wanted).replace(/[\\/:*?"<>|()'\s]/g, '_')
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length)
  for (let n = 1; ; n++) {
    const name = n === 1 ? clean : `${stem}-${n}${ext}`
    if (!taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase())
      return name
    }
  }
}

/** Write the page `snapshot` shows into `target.html`, and the files it names (those of its own area, as
 *  `serve` gives them: refused or missing ones stay `file://` links) into `target.folder`, which is made
 *  only when there is one. Returns whether the folder was made. */
export async function writeLocalPage(
  snapshot: PageSnapshot,
  pageUrl: string,
  target: { html: string; folder: string },
  serve: (request: Request) => Promise<Response>
): Promise<boolean> {
  const own = parseLocalPageUrl(pageUrl)
  if (!own) throw new Error('This is not a local page.')
  const folderName = basename(target.folder)
  const taken = new Set<string>()
  /** Each file named, by address: the name it is saved under, and whether it could be read. */
  const saved = new Map<string, { name: string; readable: Promise<boolean> }>()
  /** The writing of each file; a stylesheet's names more. */
  const work: Promise<void>[] = []
  let failure: unknown = null
  const fileAt = (url: string): string => {
    const at = parseLocalPageUrl(url)
    return at ? fileAddress(at.path) : url
  }

  /** The name the file at `url` is saved under; null when it cannot be. */
  async function save(url: string): Promise<string | null> {
    const at = parseLocalPageUrl(url)
    // Only the page's own area and key: another page's files are not this page's to save.
    if (!at || at.area !== own!.area || at.key !== own!.key) return null
    let entry = saved.get(url)
    if (!entry) {
      if (saved.size >= MAX_FILES) return null
      const answer = serve(new Request(url)).then(
        (r) => (r.ok ? r : null),
        () => null
      )
      entry = { name: freeName(basename(at.path), taken), readable: answer.then((r) => r !== null) }
      saved.set(url, entry)
      const name = entry.name
      work.push(
        answer
          .then((r) => (r ? write(r, name, url) : undefined))
          .catch((err: unknown) => {
            failure ??= err
          })
      )
    }
    return (await entry.readable) ? entry.name : null
  }

  async function write(response: Response, name: string, url: string): Promise<void> {
    await fs.mkdir(target.folder, { recursive: true })
    const to = join(target.folder, name)
    if (extname(name).toLowerCase() === '.css' || response.headers.get('content-type')?.startsWith('text/css')) {
      await fs.writeFile(to, await sheet(await response.text(), url, ''))
    } else if (response.body) {
      await pipeline(Readable.fromWeb(response.body as WebStream), createWriteStream(to))
    } else {
      await fs.writeFile(to, '')
    }
  }

  /** The stylesheet `text` found at `base`, its links turned to the files saved (under `prefix`). */
  async function sheet(text: string, base: string, prefix: string): Promise<string> {
    const found = new Set<string>()
    rewriteCss(text, (written) => {
      const at = localAddress(written, base)
      if (at) found.add(at.url)
      return null
    })
    const names = new Map(await Promise.all([...found].map(async (url) => [url, await save(url)] as const)))
    return withoutKeys(
      rewriteCss(text, (written) => {
        const at = localAddress(written, base)
        if (!at) return null
        const name = names.get(at.url)
        return (name ? `${prefix}${inLink(name)}` : fileAt(at.url)) + at.hash
      })
    )
  }

  const names = await Promise.all(snapshot.refs.map(save))
  const inline = await Promise.all(snapshot.css.map((c) => sheet(c.text, snapshot.base, `${inLink(folderName)}/`)))
  const html = withoutKeys(
    snapshot.html
      .replace(/@@pomade-ref-(\d+)@@/g, (_, n: string) => {
        const name = names[Number(n)]
        return name ? `${inLink(folderName)}/${inLink(name)}` : fileAt(snapshot.refs[Number(n)] ?? '')
      })
      .replace(/@@pomade-css-(\d+)@@/g, (_, n: string) => {
        const css = inline[Number(n)] ?? ''
        return snapshot.css[Number(n)]?.attribute ? escapeAttribute(css) : css
      })
  )
  for (let i = 0; i < work.length; i++) await work[i]
  if (failure !== null) throw failure
  await fs.mkdir(dirname(target.html), { recursive: true })
  await fs.writeFile(target.html, html)
  return await exists(target.folder)
}

// ─── The whole save ───────────────────────────────────────────────────────────

/** What saving one page needs from outside. */
export interface PageSaveEnv extends Pick<DownloadEnv, 'ask' | 'home' | 'announce' | 'stagedPath'> {
  /** The name to suggest (with `.html`) once the page's title is known. */
  name(): Promise<string>
  /** Write the page as `html` beside which its folder is `folderName` (made only when the page has files). */
  write(html: string, folderName: string): Promise<void>
}

/** Why a save failed, in words: the cases a folder can be to blame for, else the system's own text. */
export function reasonOf(err: unknown, folder: string): string {
  switch (codeOf(err)) {
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return `Pomade cannot write to ${folder}.`
    case 'ENOSPC':
      return `There is no room left in ${folder}.`
    case 'ENOENT':
      return `${folder} is not there any more.`
    default: {
      const text = err instanceof Error ? err.message : String(err)
      return `${text.replace(/[.\s]*$/, '')}.`
    }
  }
}

function failedNotice(name: string, reason: string): Pick<DrainedNotice, 'title' | 'body'> {
  return { title: `Could not save ${name}`, body: `${reason} Nothing was saved.` }
}

/** Save one page from the Save window to the notice. Cancel in the window ends it quietly; a failure is
 *  announced and leaves nothing at the destination. */
export async function runPageSave(env: PageSaveEnv): Promise<void> {
  const name = await env.name()
  const chosen = await env.ask(name).catch(() => null)
  if (chosen === null) return
  let shown = basename(chosen)
  const staging = dirname(env.stagedPath(name))
  try {
    const target = await pageTarget(chosen)
    shown = basename(target.html)
    const staged = { html: join(staging, shown), folder: join(staging, basename(target.folder)) }
    await fs.mkdir(staging, { recursive: true })
    await env.write(staged.html, basename(target.folder))
    await placePage({ html: staged.html, folder: (await exists(staged.folder)) ? staged.folder : null }, target)
    const notice = savedNotice(target.html, env.home)
    env.announce({
      ...notice,
      title: `Saved ${shown}`,
      body: target.html === chosen ? notice.body : `${notice.body}, since ${basename(chosen, extname(chosen))}_files is already there`
    })
  } catch (err) {
    env.announce(failedNotice(shown, reasonOf(err, shownFolder(dirname(chosen), env.home))))
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}
