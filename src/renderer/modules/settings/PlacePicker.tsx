// Pomade — Settings: the popover that picks a place — an exception, or where a quick action shows. First
// step: Workspace, the groups as the tree they are, and "No group"; a pick there is done (Workspace) or
// opens the second step, the whole group or one of its projects. With `topLevelOnly` (a group row's
// exceptions) there is one step, the top-level groups. What is chosen already is ticked and cannot be
// picked again.
// Keys: arrows, Home and End move; → opens a group, ← goes back; Escape closes the popover alone.

import { useLayoutEffect, useRef, useState } from 'react'

import { WORKSPACE_PROJECT_ID, type Group, type Id } from '@shared/types'
import { Popover } from '../../components/Popover'
import { useClampedPosition } from '../../hooks/use-clamped-position'
import { WORKSPACE_PROJECT } from '../../stores/workspace-store'
import { BackArrow, Chevron } from '../git/icons'
import { DEFAULT_GROUP_GLYPH, DEFAULT_PROJECT_GLYPH, DEFAULT_WORKSPACE_GLYPH } from '../projects-panel/projects-panel-parts'
import { coveringGroup, placeGroups, projectsOf, type Place, type PlaceTree } from './placement-edits'
import { PlaceIcon } from './PlaceIcon'
import styles from './AppsSection.module.css'

interface PlacePickerProps {
  /** The button it opens under. */
  anchor: DOMRect
  tree: PlaceTree
  /** The places chosen already. */
  taken: readonly Place[]
  topLevelOnly?: boolean
  label: string
  workspaceIcon: { icon?: string; image?: string } | undefined
  onPick: (place: Place) => void
  onClose: () => void
}

/** The group the second step is in: a real one, or null for "No group". */
type Opened = { group: Group | null }

const NO_GROUP = 'none'

export function PlacePicker(props: PlacePickerProps): React.JSX.Element {
  const { anchor, tree, taken, topLevelOnly = false, onPick, onClose } = props
  const [opened, setOpened] = useState<Opened | null>(null)
  // The first step's row to focus when coming back to it.
  const cameFrom = useRef<string | null>(null)
  const stepRef = useRef<HTMLDivElement | null>(null)
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(anchor.left, anchor.bottom + 4, opened, anchor.top - 4)

  const rows = (): HTMLButtonElement[] => [...(ref.current?.querySelectorAll<HTMLButtonElement>('[data-place]:not(:disabled)') ?? [])]
  useLayoutEffect(() => {
    const all = rows()
    const back = opened ? undefined : all.find((r) => r.dataset.place === cameFrom.current)
    // With every row ticked the step itself has the focus, so its keys still work.
    ;(back ?? all[0] ?? stepRef.current)?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of step moves the focus
  }, [opened])

  const open = (group: Group | null): void => {
    cameFrom.current = group?.id ?? NO_GROUP
    setOpened({ group })
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const all = rows()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (Math.max(at, 0) + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[e.key]
    if (e.key === 'Escape' || e.key === 'Tab') onClose()
    else if (e.key === 'ArrowLeft' && opened) setOpened(null)
    else if (e.key === 'ArrowRight' && all[at]?.dataset.opens === 'true') all[at].click()
    else if (to !== undefined) all[to]?.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const isTaken = (kind: Place['kind'], id: Id): boolean => taken.some((x) => x.kind === kind && x.id === id)
  const project = (p: { id: Id; name: string; icon?: string; image?: string }, fallback: string, covered: boolean): React.JSX.Element => (
    <Row
      key={p.id}
      id={p.id}
      icon={<PlaceIcon icon={p.icon} image={p.image} fallback={fallback} />}
      name={p.name}
      ticked={covered || isTaken('project', p.id)}
      onClick={() => onPick({ kind: 'project', id: p.id })}
    />
  )

  const firstStep = (): React.JSX.Element[] =>
    placeGroups(tree).flatMap((row) => {
      if (row.kind === 'group') {
        const { group, depth } = row
        if (topLevelOnly && depth > 0) return []
        return (
          <Row
            key={group.id}
            id={group.id}
            depth={depth}
            icon={<PlaceIcon icon={group.icon} image={group.image} fallback={DEFAULT_GROUP_GLYPH} />}
            name={group.name}
            ticked={coveringGroup(taken, tree, group.id) !== undefined}
            opens={!topLevelOnly}
            onClick={() => (topLevelOnly ? onPick({ kind: 'group', id: group.id }) : open(group))}
          />
        )
      }
      if (topLevelOnly) return []
      if (row.kind === 'workspace') {
        return project({ ...props.workspaceIcon, id: WORKSPACE_PROJECT_ID, name: WORKSPACE_PROJECT.name }, DEFAULT_WORKSPACE_GLYPH, false)
      }
      return <Row key={NO_GROUP} id={NO_GROUP} icon={<span className={styles.placeIcon} />} name="No group" opens onClick={() => open(null)} />
    })

  const secondStep = ({ group }: Opened): React.JSX.Element => {
    const covered = group !== null && coveringGroup(taken, tree, group.id) !== undefined
    const nested = group !== null && tree.groups.some((g) => g.parentId === group.id)
    const projects = projectsOf(tree, group?.id)
    return (
      <>
        <button type="button" className={styles.pickerBack} data-testid="place-picker-back" onClick={() => setOpened(null)}>
          <span className={styles.placeIcon} aria-hidden="true">
            <BackArrow />
          </span>
          <span className={styles.ellipsis}>{group?.name ?? 'No group'}</span>
        </button>
        <div className={styles.pickerList}>
          {group && (
            <Row
              id={group.id}
              icon={<PlaceIcon icon={group.icon} image={group.image} fallback={DEFAULT_GROUP_GLYPH} />}
              name="Whole group"
              note={nested ? 'and the groups in it' : undefined}
              ticked={covered}
              onClick={() => onPick({ kind: 'group', id: group.id })}
            />
          )}
          {projects.map((p) => project(p, DEFAULT_PROJECT_GLYPH, covered))}
        </div>
      </>
    )
  }

  return (
    <Popover
      onDismiss={onClose}
      style={{ left, top }}
      ariaLabel={props.label}
      testId="place-picker"
      scrimTestId="place-picker-scrim"
      panelClassName={styles.picker}
      panelRef={ref}
    >
      <div ref={stepRef} className={styles.pickerStep} tabIndex={-1} onKeyDown={onKeyDown}>
        {opened ? secondStep(opened) : <div className={styles.pickerList}>{firstStep()}</div>}
      </div>
    </Popover>
  )
}

function Row({
  id,
  icon,
  name,
  note,
  depth = 0,
  ticked = false,
  opens = false,
  onClick
}: {
  id: string
  icon: React.ReactNode
  name: string
  note?: string
  depth?: number
  ticked?: boolean
  opens?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={styles.pickerRow}
      style={{ paddingLeft: `calc(var(--space-2) + ${depth} * var(--space-4))` }}
      data-testid={`place-${id}`}
      data-place={id}
      data-opens={opens}
      data-ticked={ticked}
      // A ticked group still opens: its projects can be looked at. Nothing else ticked does a thing.
      disabled={ticked && !opens}
      // The pointer moves the focus, so one row at a time is lit, whichever hand is used.
      onMouseMove={(e) => e.currentTarget.focus({ preventScroll: true })}
      onClick={onClick}
    >
      {icon}
      <span className={styles.ellipsis}>{name}</span>
      {note && <span className={styles.pickerNote}>{note}</span>}
      <span className={styles.pickerEnd}>
        {ticked && <Tick />}
        {opens && <Chevron />}
      </span>
    </button>
  )
}

function Tick(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" role="img" aria-label="Already chosen">
      <path d="M1.8 5.4l2.1 2.1 4.3-4.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
