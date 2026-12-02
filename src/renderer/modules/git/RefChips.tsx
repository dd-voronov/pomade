// Pomade — T-338: what a History row says about branches. Ref chips at the right end of its subject
// line (other local branches outlined, remote-tracking branches dashed, tags grey; the current
// branch never — the repo head names it), the Merge tag before a merge's subject, and the branch
// part of its second line: "feat → main" on a merge that names what it brought in, "on feat" on a
// commit such a merge brought in. Shared by the Git panel's History and Document History.

import type { CommitRef, CommitSummary } from '@shared/git-history'
import { Tooltip } from '../../components/Tooltip'
import { BranchMark } from './panel/BranchMark'
import styles from './RefChips.module.css'

function TagMark(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M1.2 1.2h3.6l4 4-3.6 3.6-4-4z" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <circle cx="3.2" cy="3.2" r=".7" fill="currentColor" />
    </svg>
  )
}

/** Names longer than this may be cut in a narrow row; shorter ones always show whole. */
const LONG_NAME = 12

const TIP: Record<CommitRef['kind'], string> = { branch: 'Branch', remote: 'Remote branch', tag: 'Tag' }

export function RefChips({ refs, className }: { refs: readonly CommitRef[]; className?: string }): React.JSX.Element | null {
  if (refs.length === 0) return null
  return (
    <span className={className ? `${styles.refs} ${className}` : styles.refs} data-testid="git-refs">
      {refs.map((r) => (
        <Tooltip key={`${r.kind}:${r.name}`} lines={[`${TIP[r.kind]} ${r.name}`]}>
          <span
            className={`${styles.ref} ${styles[r.kind]} ${r.name.length > LONG_NAME ? styles.long : ''}`} data-testid={`git-ref-${r.kind}-${r.name}`} data-ref-kind={r.kind}>
            {r.kind === 'tag' ? <TagMark /> : <BranchMark />}
            <span className={styles.refName}>{r.name}</span>
          </span>
        </Tooltip>
      ))}
    </span>
  )
}

export function MergeTag(): React.JSX.Element {
  return (
    <Tooltip lines={['A merge: it brought in the commits of another branch']}>
      <span className={styles.mergeTag} data-testid="git-merge-tag">
        Merge
      </span>
    </Tooltip>
  )
}

/** The branch part leading a row's second line, with its trailing separator; null when the row
 *  names no branch. */
export function BranchNote({ commit }: { commit: Pick<CommitSummary, 'on' | 'merged'> }): React.JSX.Element | null {
  if (commit.merged) {
    return (
      <span className={styles.note} data-testid="git-merged-note">
        <BranchMark />
        <span className={styles.onName}>{commit.merged.branch}</span>
        {commit.merged.into !== undefined && <> → {commit.merged.into}</>}
        {' · '}
      </span>
    )
  }
  if (commit.on === undefined) return null
  return (
    <span className={styles.note} data-testid="git-on-note">
      <BranchMark />
      on <span className={styles.onName}>{commit.on}</span>
      {' · '}
    </span>
  )
}
