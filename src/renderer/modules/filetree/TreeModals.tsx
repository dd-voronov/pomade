// Pomade — the file-tree confirm/collision modals (E-016 / E-018 / T-133), extracted in T-159.
// Each is a thin presentational wrapper over the shared Modal; all decision logic and state live in
// FileTree/useTreeOps. Every data-testid is preserved verbatim.

import { useState } from 'react'

import { ASSET_KINDS, type AssetKind } from '@shared/asset-moves'

import { Modal } from '../../components/Modal'
import { Button } from '../../components/fields'
import { isOutside, nameOf, type CollisionState, type DeleteRequest, type SelItem } from './filetree-ops'
import styles from './FileTree.module.css'

// E-018 — "Open in editor" above 10 files asks first: N real tabs is a big, slow, hard-to-undo
// change to the tab strip (locked decision 4).
export function OpenManyModal({
  items,
  onCancel,
  onConfirm
}: {
  items: SelItem[]
  onCancel: () => void
  onConfirm: (items: SelItem[]) => void
}): React.JSX.Element {
  return (
    <Modal
      title={`Open ${items.length} files?`}
      testId="tree-open-many"
      width={380}
      onClose={onCancel}
      footer={
        <>
          <Button data-testid="open-many-cancel" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" data-testid="open-many-confirm" onClick={() => onConfirm(items)}>
            Open {items.length} files
          </Button>
        </>
      }
    >
      <p className={styles.collisionText}>{`This opens ${items.length} editor tabs at once.`}</p>
    </Modal>
  )
}

// A delete that asks first. T-133 — one OUTSIDE the workspace always does: it is not something the user
// reasons about as "just my vault". E-060 — so does one that would leave assets nothing else uses; they go
// along unless their kind is unticked. Confirming trashes (recoverable); cancelling leaves everything.
export function DeleteConfirmModal({
  request: { items, assets },
  onCancel,
  onConfirm
}: {
  request: DeleteRequest
  onCancel: () => void
  /** `assets`: the paths of the ticked kinds. */
  onConfirm: (items: SelItem[], assets: string[]) => void
}): React.JSX.Element {
  const [kept, setKept] = useState<readonly AssetKind[]>([])
  const one = items.length === 1
  const outside = items.some((i) => isOutside(i.path))
  const kinds = ASSET_KINDS.map(({ kind, label }) => ({ kind, label, count: assets.filter((a) => a.kind === kind).length }))
  return (
    <Modal
      title={one ? `Delete “${nameOf(items[0].path)}”?` : `Delete ${items.length} items?`}
      testId="tree-delete-confirm"
      width={400}
      onClose={onCancel}
      footer={
        <>
          <Button data-testid="delete-confirm-cancel" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="danger"
            data-testid="delete-confirm-ok"
            onClick={() => onConfirm(items, assets.filter((a) => !kept.includes(a.kind)).map((a) => a.path))}
          >
            Move to Trash
          </Button>
        </>
      }
    >
      <p className={styles.collisionText}>
        {outside
          ? one
            ? `“${nameOf(items[0].path)}” is outside your workspace and will be moved to the Trash.`
            : `These ${items.length} items are outside your workspace and will be moved to the Trash.`
          : one
            ? 'It goes to the Trash.'
            : 'They go to the Trash.'}
      </p>
      {assets.length > 0 && (
        <fieldset className={styles.deleteAssets} data-testid="delete-assets">
          <legend>{one ? 'Also delete its assets' : 'Also delete their assets'}</legend>
          {kinds.map(
            ({ kind, label, count }) =>
              count > 0 && (
                <label key={kind} className={styles.mountScopeLabel}>
                  <input
                    type="checkbox"
                    data-testid={`delete-assets-${kind}`}
                    checked={!kept.includes(kind)}
                    onChange={(e) => setKept(e.target.checked ? kept.filter((k) => k !== kind) : [...kept, kind])}
                  />
                  {`${label}: ${count}`}
                </label>
              )
          )}
        </fieldset>
      )}
    </Modal>
  )
}

// E-016 — move-collision dialog: replaces the raw "already exists" error toast for drag-and-drop /
// Cut→Paste moves.
export function CollisionModal({
  collision,
  onCancel,
  onResolve
}: {
  collision: CollisionState
  onCancel: () => void
  onResolve: (c: CollisionState, how: 'rename' | 'overwrite') => void
}): React.JSX.Element {
  return (
    <Modal
      title={`“${collision.name}” already exists`}
      testId="tree-collision"
      width={380}
      onClose={onCancel}
      footer={
        <>
          <Button data-testid="collision-cancel" onClick={onCancel}>
            Cancel
          </Button>
          {collision.canOverwrite && (
            <Button
              variant="danger"
              data-testid="collision-overwrite"
              onClick={() => onResolve(collision, 'overwrite')}
            >
              Overwrite
            </Button>
          )}
          <Button
            variant="primary"
            data-testid="collision-rename"
            onClick={() => onResolve(collision, 'rename')}
          >
            Move with a new name
          </Button>
        </>
      }
    >
      <p className={styles.collisionText}>
        {collision.canOverwrite
          ? `A file named “${collision.name}” already exists here. Move it with a collision-safe name, or overwrite the existing file (it goes to the Trash).`
          : `An item named “${collision.name}” already exists here. Move it with a collision-safe name instead.`}
      </p>
    </Modal>
  )
}
