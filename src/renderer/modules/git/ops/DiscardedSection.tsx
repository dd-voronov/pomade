// Pomade — E-039: the repo view's Discarded section — files whose changes were discarded here in
// the last 7 days, newest first. A row opens the document (even when the file is gone) with its
// Document history showing, where the discarded content is a row to compare or restore.
// T-310: a row shows only while the file is not back (main's `discardedFiles`: it holds the kept
// copy, or it was restored from Document history and saved since); a file that is gone again
// shows again. **Forget** (asked once, inline) deletes the file's kept copies.
// T-204: **Restore file** writes a byte-exact copy back (pictures, other binary files, large files). It never
// replaces a file: when one is there, the row asks whether to write the copy beside it. With several kept copies
// a menu names them. A row whose copies Document history cannot show opens nothing.

import { useCallback, useEffect, useMemo, useState } from 'react'

import { versionTime } from '@shared/doc-history'
import { repoOfPath, type RepoState } from '@shared/git-state'
import { formatBytes } from '@shared/local-history'
import type { DiscardedCopy, DiscardedFile } from '@shared/recovery'
import type { Id } from '@shared/types'
import { ContextMenu } from '../../../components/ContextMenu'
import { Tooltip } from '../../../components/Tooltip'
import { useToast } from '../../../hooks/useToast'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { FileIcon } from '../../filetree/icons'
import { openDocHistory } from '../history/open-doc-history'
import { useGitStateStore } from '../git-state-store'
import { useGitPanelStore } from '../panel/git-panel-store'
import { Chevron, ForgetGlyph, RestoreFileGlyph } from '../icons'
import { repoKeyOf } from './CommitComposer'
import { useGitOpsStore } from './git-ops-store'
import panel from '../panel/GitPanel.module.css'

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const askAgain = (): void => useGitOpsStore.setState((s) => ({ draftsNonce: s.draftsNonce + 1 }))

export function DiscardedSection({ repo, projectId }: { repo: RepoState; projectId: Id }): React.JSX.Element | null {
  const nonce = useGitOpsStore((s) => s.draftsNonce)
  const snapshot = useGitStateStore((s) => s.snapshot)
  const collapsed = useGitPanelStore((s) => s.toggles[repo.root]?.discardedCollapsed === true)
  const setToggle = useGitPanelStore((s) => s.setToggle)
  const toast = useToast()
  const [rows, setRows] = useState<DiscardedFile[]>([])
  const [confirming, setConfirming] = useState<string | null>(null)
  /** Restore file met a file at the path: `beside` is the free name the copy can go to. */
  const [taken, setTaken] = useState<{ copy: DiscardedCopy; beside: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; file: DiscardedFile } | null>(null)
  // Re-asked whenever the repo's files change (a save, a delete, a restore) or drafts were kept.
  const key = repoKeyOf(repo)

  useEffect(() => {
    let cancelled = false
    window.pomade.recovery.discardedFiles().then(
      (list) => {
        if (!cancelled) setRows(list)
      },
      () => {
        if (!cancelled) setRows([])
      }
    )
    return () => {
      cancelled = true
    }
  }, [nonce, key])

  const files = useMemo(() => rows.filter((r) => repoOfPath(snapshot, r.path)?.root === repo.root), [rows, snapshot, repo.root])

  const forget = (path: string): void => {
    setConfirming(null)
    window.pomade.recovery.forgetDiscarded(path).then(
      askAgain,
      (err: unknown) => toast(`Could not forget the kept copy: ${cleanIpcError(err)}`, 'error')
    )
  }

  const restore = useCallback(
    (copy: DiscardedCopy, beside: boolean): void => {
      setTaken(null)
      window.pomade.recovery.restoreDiscarded(copy.path, copy.id, beside).then(
        (done) => {
          if (done.kind === 'taken') {
            setConfirming(null)
            setTaken({ copy, beside: done.beside })
            return
          }
          askAgain()
          toast(`Restored ${baseName(done.path)}.`, 'info')
        },
        (err: unknown) => toast(`Could not restore ${baseName(copy.path)}: ${cleanIpcError(err)}`, 'error')
      )
    },
    [toast]
  )

  if (files.length === 0) return null
  const now = Date.now()
  return (
    <section className={panel.section} data-testid="git-discarded">
      <div className={panel.sectionHead}>
        <button
          type="button"
          className={panel.sectionToggle}
          aria-expanded={!collapsed}
          data-testid="git-discarded-toggle"
          onClick={() => setToggle(repo.root, { discardedCollapsed: !collapsed })}
        >
          <span className={`${panel.chevron} ${collapsed ? '' : panel.chevronOpen}`}>
            <Chevron />
          </span>
          <span className={panel.sectionTitle}>Discarded</span>
          <span className={panel.sectionCount}>{files.length}</span>
        </button>
      </div>
      {!collapsed &&
        files.map((f) => {
          const inRepo = repo.root ? f.path.slice(repo.root.length + 1) : f.path
          const slash = inRepo.lastIndexOf('/')
          const name = slash < 0 ? inRepo : inRepo.slice(slash + 1)
          const dir = slash < 0 ? '' : inRepo.slice(0, slash)
          if (confirming === f.path) {
            return (
              <div
                key={f.path}
                className={`${panel.fileRow} ${panel.forgetRow}`}
                data-testid={`git-discarded-${f.path}`}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setConfirming(null)
                }}
              >
                <span className={panel.forgetText}>
                  Forget the kept {f.count === 1 ? 'copy' : 'copies'} of {name}?
                </span>
                <button type="button" className={panel.forgetBtn} data-variant="danger" autoFocus data-testid="git-discarded-forget-confirm" onClick={() => forget(f.path)}>
                  Forget
                </button>
                <button type="button" className={panel.forgetBtn} data-testid="git-discarded-forget-cancel" onClick={() => setConfirming(null)}>
                  Keep
                </button>
              </div>
            )
          }
          if (taken?.copy.path === f.path) {
            return (
              <div
                key={f.path}
                className={`${panel.fileRow} ${panel.forgetRow}`}
                data-testid={`git-discarded-${f.path}`}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setTaken(null)
                }}
              >
                <span className={panel.forgetText}>
                  {name} is there now and stays as it is. Restore the discarded one beside it, as {baseName(taken.beside)}?
                </span>
                <button type="button" className={panel.forgetBtn} autoFocus data-testid="git-discarded-restore-beside" onClick={() => restore(taken.copy, true)}>
                  Restore
                </button>
                <button type="button" className={panel.forgetBtn} data-testid="git-discarded-restore-cancel" onClick={() => setTaken(null)}>
                  Cancel
                </button>
              </div>
            )
          }
          const opens = f.inHistory
            ? {
                role: 'button',
                tabIndex: 0,
                onClick: () => openDocHistory(projectId, f.path),
                onKeyDown: (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter') openDocHistory(projectId, f.path)
                }
              }
            : {}
          return (
            <div
              key={f.path}
              className={`${panel.fileRow} ${panel.discardedRow}`}
              data-testid={`git-discarded-${f.path}`}
              title={`Discarded ${versionTime(f.at, now)} — kept 7 days. ${
                f.inHistory ? 'Open its Document history to compare or restore.' : 'Restore file brings it back.'
              }`}
              {...opens}
            >
              <span className={panel.fileIcon}>
                <FileIcon name={name} />
              </span>
              <span className={panel.fileName}>{name}</span>
              {dir && <span className={panel.fileDir}><bdi>{dir}</bdi></span>}
              <span className={panel.fileWhen}>{versionTime(f.at, now)}</span>
              <span className={panel.discardedActions}>
                {f.copies.length > 0 && (
                  <Tooltip lines={['Restore file', 'Write the exact bytes back. A file that is there is never replaced.']}>
                    <button
                      type="button"
                      className={panel.rowAction}
                      aria-label={`Restore file ${name}`}
                      data-testid={`git-discarded-restore-${f.path}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (f.count === 1) restore(f.copies[0], false)
                        else setMenu({ x: e.clientX, y: e.clientY, file: f })
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <RestoreFileGlyph />
                    </button>
                  </Tooltip>
                )}
                <Tooltip lines={['Forget…', 'Delete the kept copy — it leaves Document history too.']}>
                  <button
                    type="button"
                    className={panel.rowAction}
                    aria-label={`Forget the kept copy of ${name}`}
                    data-testid={`git-discarded-forget-${f.path}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setConfirming(f.path)
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <ForgetGlyph />
                  </button>
                </Tooltip>
              </span>
            </div>
          )
        })}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.file.copies.map((copy) => ({
            label: `${versionTime(copy.discardedAt, now)}${copy.reason === 'git-discard-staged' ? ' · staged version' : ''} · ${formatBytes(copy.size)}`,
            testId: `git-discarded-copy-${copy.id}`,
            onSelect: () => restore(copy, false)
          }))}
          onClose={() => setMenu(null)}
          testId="git-discarded-copies"
          ariaLabel="Restore file"
        />
      )}
    </section>
  )
}
