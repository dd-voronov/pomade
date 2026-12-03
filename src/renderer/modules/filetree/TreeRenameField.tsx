// Pomade — the in-place rename of a file-tree row: the row's name becomes an input at the same
// spot, with the name before the extension selected. Enter applies, Escape or a click away
// cancels; a refused name shows its reason under the input and keeps it open. The typed value
// and the error live here, so typing re-renders this field only, never the whole tree; the input
// stays mounted through the tree's watcher refreshes because its row keeps its key (the path).

import { useEffect, useState } from 'react'

import { InlineRenameInput } from '../../components/InlineRenameInput'
import { renameSelection } from './entry-name'
import styles from './FileTree.module.css'

export interface TreeRenameFieldProps {
  path: string
  name: string
  kind: 'file' | 'dir'
  /** Applies the rename; resolves to the reason it was refused, or null when done. */
  submit: (name: string) => Promise<string | null>
  /** Ends this row's rename session (a no-op when another row's session has started). */
  cancel: (path: string) => void
}

export function TreeRenameField({ path, name, kind, submit, cancel }: TreeRenameFieldProps): React.JSX.Element {
  const [value, setValue] = useState(name)
  const [error, setError] = useState<string | null>(null)

  // A row that leaves the tree mid-rename (deleted on disk, its folder collapsed) ends the session.
  useEffect(() => () => cancel(path), [cancel, path])

  return (
    <span className={styles.renameField}>
      <InlineRenameInput
        className={`${styles.renameInput} ${error ? styles.renameInputError : ''}`}
        testId="tree-rename-input"
        value={value}
        blur="cancel"
        initialSelection={renameSelection(name, kind)}
        invalid={!!error}
        onChange={(v) => {
          setValue(v)
          setError(null)
        }}
        onCommit={async () => {
          const refused = await submit(value)
          if (!refused) return
          setError(refused)
          return 'retry'
        }}
        onCancel={() => cancel(path)}
      />
      {error && (
        <span className={styles.renameError} role="alert" data-testid="tree-rename-error">
          {error}
        </span>
      )}
    </span>
  )
}
