// Pomade — the label over a comparison's side: its version chip (T-224: a click opens that side's version
// list, and a pick changes the tab's sources in place), the commit's subject, and Open in tab (T-226). The
// text and the picture comparison have the same one.

import { useEffect, useRef, type RefObject } from 'react'

import { sourcePath, type RevisionInfo } from '@shared/compare'
import type { CompareSide } from '@shared/doc-history'
import type { CompareTab } from '@shared/types'
import { Tooltip } from '../../../components/Tooltip'
import { useTabsStore } from '../../../stores/tabs-store'
import { useWorkspaceStore } from '../../../stores/workspace-store'
import { useVersionChipStore } from './version-chip-store'
import { VersionList } from './VersionList'
import styles from './ComparePane.module.css'

export interface VersionChip {
  side: CompareSide
  open: boolean
  onClick: () => void
  ref: React.MutableRefObject<HTMLButtonElement | null>
}

/** The version chip's chevron. */
function ChevronDown(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function SideLabel({
  text,
  detail,
  commit,
  facts,
  testId,
  dirty,
  onOpen,
  openTip = 'Open this version in its own tab, to edit it and save it as the document',
  chip
}: {
  /** Null while the side is being read. */
  text: string | null
  detail?: string
  commit?: RevisionInfo
  /** Shown at the label's end; the chip's tooltip then has the whole version and the commit's subject. */
  facts?: React.ReactNode
  testId: string
  dirty?: boolean
  /** T-226 — the side is a fixed version: open it in its own tab. */
  onOpen?: () => void
  openTip?: string
  chip: VersionChip
}): React.JSX.Element {
  return (
    <span className={styles.label} data-testid={testId} data-dirty={dirty || undefined}>
      <Tooltip
        lines={[
          ...(facts && text ? [text] : []),
          ...(facts && commit ? [commit.subject] : []),
          chip.side === 'left' ? 'Choose the version on the left' : 'Choose the version on the right'
        ]}
      >
        <button
          ref={chip.ref}
          type="button"
          className={styles.chip}
          data-testid={`compare-chip-${chip.side}`}
          aria-haspopup="dialog"
          aria-expanded={chip.open}
          onClick={chip.onClick}
        >
          <span className={styles.labelMain}>{text ?? 'Loading…'}</span>
          {dirty && <span className={styles.labelDirty}>unsaved edits</span>}
          {detail && <span className={styles.labelDetail}>{detail}</span>}
          <span className={styles.chipChevron}>
            <ChevronDown />
          </span>
        </button>
      </Tooltip>
      {commit && !facts && (
        <span className={styles.labelSubject} title={commit.subject}>
          {commit.subject}
        </span>
      )}
      <span className={styles.labelEnd}>
        {facts}
        {onOpen && (
          <Tooltip lines={[openTip]}>
            <button type="button" className={styles.labelOpen} data-testid={`${testId}-open`} onClick={onOpen}>
              Open in tab
            </button>
          </Tooltip>
        )}
      </span>
    </span>
  )
}

/** The two chips of a comparison tab, and the version list one of them has open. */
export function useVersionChips(
  t: CompareTab,
  paneRef: RefObject<HTMLElement>
): { visible: boolean; chip: (side: CompareSide) => VersionChip; list: React.JSX.Element | null } {
  const { projectId } = t
  const open = useVersionChipStore((s) => s.open[t.id])
  const show = useVersionChipStore((s) => s.show)
  const hide = useVersionChipStore((s) => s.hide)
  const shown = useTabsStore((s) => s.activeTabByProject[projectId] === t.id)
  const activeProject = useWorkspaceStore((s) => s.activeProjectId === projectId)
  const visible = shown && activeProject
  const leftRef = useRef<HTMLButtonElement | null>(null)
  const rightRef = useRef<HTMLButtonElement | null>(null)
  // A list belongs to the tab on screen: switching away closes it.
  useEffect(() => {
    if (!visible && open) hide(t.id)
  }, [visible, open, hide, t.id])
  useEffect(() => () => hide(t.id), [hide, t.id])
  // The chips are mounted before a list can open (a click on one, or Cmd+Shift+H on the tab on screen).
  const anchor = open ? (open === 'left' ? leftRef : rightRef).current : null
  return {
    visible,
    chip: (side) => ({
      side,
      open: open === side,
      onClick: () => (open === side ? hide(t.id) : show(t.id, side)),
      ref: side === 'left' ? leftRef : rightRef
    }),
    list:
      visible && open && anchor ? (
        <VersionList
          projectId={projectId}
          tabId={t.id}
          side={open}
          path={sourcePath(t.right) || sourcePath(t.left)}
          pair={{ left: t.left, right: t.right }}
          anchor={anchor}
          onClose={() => {
            hide(t.id)
            paneRef.current?.focus()
          }}
        />
      ) : null
  }
}
