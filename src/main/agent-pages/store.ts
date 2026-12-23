// Pomade — T-420: what is kept of apps' agent pages between two runs, in Pomade's own user data:
//   <userData>/agent-pages/workspaces/<hash of the workspace's folder>/<app id>.json
// One file per app and workspace: each stopped browser with its place (title, project, folders) and the
// kept sign-ins it may use, and the `returned` wakes its app has not heard. Pages belong to a workspace, so
// another one never lists them; the sign-ins and the private sites are the user's, one list each for this
// Pomade (`rules.ts`). Written at once and in one piece, since the last write is the quit's; nothing here
// throws: a file that cannot be read or written keeps nothing.

import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { parseBrowserReturned, type BrowserWake } from 'pomade-kit/protocol'

import { writeFileAtomicSync } from '../atomic-write'
import type { StoppedRulesFact } from './facts'
import type { KeptPage } from './ported/core/browser/keptPages'

/** `<userData>/agent-pages/` — everything Pomade keeps for agents' pages. */
export function agentPagesFolder(userData: string): string {
  return join(userData, 'agent-pages')
}

export interface StoredPage {
  key: string
  title: string
  projectId: string
  saveTo: string
  uploadFrom?: string
  kept: KeptPage
}

export interface StoredApp {
  pages: StoredPage[]
  wakes: BrowserWake[]
}

export interface PagesStore {
  /** Every app with something kept in the workspace at `root`. */
  read(root: string): Map<string, StoredApp>
  write(root: string, appId: string, stored: StoredApp): void
  /** What an app has in any workspace. */
  removeApp(appId: string): void
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string'
const STOPS = ['captain', 'crewmate', 'app', 'idle', 'gone'] as const

function keptOf(v: unknown): KeptPage | null {
  if (!isObj(v) || !isObj(v.fact)) return null
  const { site, url, at, session, generation, quit } = v.fact
  const stopped = STOPS.find((s) => s === (v.fact as Record<string, unknown>).stopped)
  if (!isText(site) || !isText(url) || !stopped || typeof at !== 'number' || !Number.isFinite(at)) return null
  if (!isText(session) || typeof generation !== 'number') return null
  const fact: StoppedRulesFact = { state: 'stopped', site, url, stopped, at, session, generation, ...(quit === true ? { quit: true } : {}) }
  const saved = isObj(v.saved) ? Object.fromEntries(Object.entries(v.saved).filter((e): e is [string, string] => isText(e[1]))) : null
  return { fact, ...(saved ? { saved } : {}) }
}

function pageOf(v: unknown): StoredPage | null {
  if (!isObj(v)) return null
  const kept = keptOf(v.kept)
  const { key, title, projectId, saveTo, uploadFrom } = v
  if (!kept || !isText(key) || !isText(title) || !isText(projectId) || !isText(saveTo)) return null
  return { key, title, projectId, saveTo, ...(isText(uploadFrom) ? { uploadFrom } : {}), kept }
}

function wakeOf(v: unknown): BrowserWake | null {
  const returned = isObj(v) && v.event === 'returned' ? parseBrowserReturned(v) : null
  return returned && { event: 'returned', ...returned }
}

function some<T>(v: unknown, read: (entry: unknown) => T | null): T[] {
  return Array.isArray(v) ? v.map(read).filter((e): e is T => e !== null) : []
}

export function pagesStore(userData: string): PagesStore {
  const all = join(agentPagesFolder(userData), 'workspaces')
  const folderOf = (root: string): string => join(all, createHash('sha256').update(root).digest('hex').slice(0, 16))
  const names = (folder: string): string[] => {
    try {
      return readdirSync(folder)
    } catch {
      return []
    }
  }
  const remove = (file: string): void => {
    try {
      rmSync(file, { force: true })
    } catch (err) {
      console.error('[agent-pages] could not remove what an app kept', err)
    }
  }
  return {
    read(root) {
      const apps = new Map<string, StoredApp>()
      const folder = folderOf(root)
      for (const name of names(folder)) {
        if (!name.endsWith('.json')) continue
        try {
          const raw: unknown = JSON.parse(readFileSync(join(folder, name), 'utf8'))
          if (isObj(raw)) apps.set(name.slice(0, -'.json'.length), { pages: some(raw.pages, pageOf), wakes: some(raw.wakes, wakeOf) })
        } catch (err) {
          console.error(`[agent-pages] could not read ${name}`, err)
        }
      }
      return apps
    },
    write(root, appId, stored) {
      const folder = folderOf(root)
      const file = join(folder, `${appId}.json`)
      if (stored.pages.length === 0 && stored.wakes.length === 0) return remove(file)
      try {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        writeFileAtomicSync(file, JSON.stringify(stored))
      } catch (err) {
        console.error('[agent-pages] could not keep the pages of', appId, err)
      }
    },
    removeApp(appId) {
      for (const folder of names(all)) remove(join(all, folder, `${appId}.json`))
    }
  }
}
