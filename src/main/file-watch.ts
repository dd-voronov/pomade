// Pomade — watching single files anywhere on this Mac: one non-recursive `fs.watch` per distinct parent
// folder of the watched files, never a recursive walk. Watching the folder (not the file's inode)
// survives writers that replace the file by rename (atomic saves, git checkout, most editors). It
// reports that a file's entry changed; what that means is the caller's to decide.
//
// Used by the open docs (`doc-watch.ts`) and by what a local page has loaded (`page-files.ts`).

import { watch as fsWatch, type FSWatcher } from 'node:fs'
import { basename, dirname, join } from 'node:path'

interface Folder {
  watcher: FSWatcher
  /** The watched files' names in it. */
  names: Set<string>
}

export class FileWatch {
  private folders = new Map<string, Folder>()

  /** `changed` gets the absolute path of a watched file, once per event. Files of more than
   *  `maxFolders` folders are not watched. */
  constructor(
    private changed: (path: string) => void,
    private maxFolders = Infinity
  ) {}

  /** How many folders are watched. */
  get size(): number {
    return this.folders.size
  }

  /** Watch the file at the absolute `path` too. A file whose folder is missing is not watched: a later
   *  call tries again. */
  add(path: string): void {
    const dir = dirname(path)
    const folder = this.folders.get(dir) ?? this.open(dir)
    folder?.names.add(basename(path))
  }

  /** Watch exactly these files. A folder watched already is not opened again. */
  set(paths: Iterable<string>): void {
    const wanted = new Map<string, Set<string>>()
    for (const path of paths) {
      const dir = dirname(path)
      const names = wanted.get(dir)
      if (names) names.add(basename(path))
      else wanted.set(dir, new Set([basename(path)]))
    }
    for (const dir of [...this.folders.keys()]) if (!wanted.has(dir)) this.drop(dir)
    for (const [dir, names] of wanted) {
      const folder = this.folders.get(dir) ?? this.open(dir)
      if (folder) folder.names = names
    }
  }

  close(): void {
    for (const dir of [...this.folders.keys()]) this.drop(dir)
  }

  private open(dir: string): Folder | null {
    if (this.folders.size >= this.maxFolders) return null
    let watcher: FSWatcher
    try {
      watcher = fsWatch(dir, { persistent: false }, (_event, name) => {
        const names = this.folders.get(dir)?.names
        if (!names) return
        // A null name (overflow) may concern any file in the folder.
        if (typeof name === 'string') {
          if (names.has(name)) this.changed(join(dir, name))
        } else for (const n of [...names]) this.changed(join(dir, n))
      })
    } catch {
      return null // the folder is missing
    }
    // Without an error handler a watcher failure is an uncaught exception in main. The folder was
    // deleted or renamed: drop it and report its files, whose owner finds them gone.
    watcher.on('error', () => {
      const names = this.folders.get(dir)?.names
      this.drop(dir)
      for (const n of names ?? []) this.changed(join(dir, n))
    })
    const folder = { watcher, names: new Set<string>() }
    this.folders.set(dir, folder)
    return folder
  }

  private drop(dir: string): void {
    const folder = this.folders.get(dir)
    if (!folder) return
    this.folders.delete(dir)
    try {
      folder.watcher.close()
    } catch {
      /* already closed */
    }
  }
}
