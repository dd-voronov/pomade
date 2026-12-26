// Pomade — Settings: a line of places — a chip per group or project with its ×, and a button that opens
// the PlacePicker. They are exceptions ("Except in": an app icon's, a group row's hidden groups, a quick
// action's) or the only places something shows ("Shown in").

import { useRef, useState } from 'react'

import { WORKSPACE_PROJECT_ID } from '@shared/types'
import { Tooltip } from '../../components/Tooltip'
import { useWorkspaceStore, WORKSPACE_PROJECT } from '../../stores/workspace-store'
import { DEFAULT_GROUP_GLYPH, DEFAULT_PROJECT_GLYPH, DEFAULT_WORKSPACE_GLYPH } from '../projects-panel/projects-panel-parts'
import { groupPath, type Place, type PlaceTree } from './placement-edits'
import { PlaceIcon } from './PlaceIcon'
import { PlacePicker } from './PlacePicker'
import styles from './AppsSection.module.css'

interface PlaceChipsProps {
  /** Every test id of the line is `<testId>…`. */
  testId: string
  /** What the places are. */
  as?: 'exceptions' | 'only'
  /** What the places are of, for the accessible names: "Planner’s icon". */
  of: string
  tree: PlaceTree
  places: readonly Place[]
  topLevelOnly?: boolean
  onAdd: (place: Place) => void
  onRemove: (place: Place) => void
}

const WORDS = {
  exceptions: {
    label: 'Except in',
    add: 'Add exception…',
    addFor: (of: string) => `Add an exception for ${of}`,
    remove: (name: string) => `Remove the exception for ${name}`,
    picker: (of: string) => `Exception for ${of}`
  },
  only: {
    label: 'Shown in',
    add: 'Add place…',
    addFor: (of: string) => `Add a place for ${of}`,
    remove: (name: string) => `Remove ${name} from the places`,
    picker: (of: string) => `Place for ${of}`
  }
}

export function PlaceChips({ testId, as = 'exceptions', of, tree, places, topLevelOnly, onAdd, onRemove }: PlaceChipsProps): React.JSX.Element {
  const words = WORDS[as]
  const identity = useWorkspaceStore((s) => s.identity)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const addRef = useRef<HTMLButtonElement | null>(null)

  // Focus goes back to the button, so the keyboard never lands on the page behind Settings.
  const close = (): void => {
    setAnchor(null)
    addRef.current?.focus()
  }

  const describe = (x: Place): { name: string; tip: string; icon: React.JSX.Element } | null => {
    if (x.kind === 'project' && x.id === WORKSPACE_PROJECT_ID) {
      return {
        name: WORKSPACE_PROJECT.name,
        tip: 'The Workspace project',
        icon: <PlaceIcon icon={identity?.icon} image={identity?.image} fallback={DEFAULT_WORKSPACE_GLYPH} />
      }
    }
    if (x.kind === 'group') {
      const group = tree.groups.find((g) => g.id === x.id)
      if (!group) return null
      return {
        name: group.name,
        tip: `Group: ${groupPath(tree, group.id).join(' ▸ ')}`,
        icon: <PlaceIcon icon={group.icon} image={group.image} fallback={DEFAULT_GROUP_GLYPH} />
      }
    }
    const project = tree.projects.find((p) => p.id === x.id)
    if (!project) return null
    return {
      name: project.name,
      tip: `Project: ${[...groupPath(tree, project.groupId), project.name].join(' ▸ ')}`,
      icon: <PlaceIcon icon={project.icon} image={project.image} fallback={DEFAULT_PROJECT_GLYPH} />
    }
  }

  return (
    <div className={styles.exceptions} data-testid={testId}>
      <span className={styles.exceptLabel}>{words.label}</span>
      <div className={styles.chips}>
        {places.map((x) => {
          const d = describe(x)
          if (!d) return null
          return (
            <span key={`${x.kind}-${x.id}`} className={styles.chip} data-testid={`${testId}-${x.id}`} data-kind={x.kind}>
              <Tooltip lines={[d.tip]}>
                <span className={styles.chipName}>
                  {d.icon}
                  <span className={styles.ellipsis}>{d.name}</span>
                </span>
              </Tooltip>
              <button
                type="button"
                className={styles.chipRemove}
                aria-label={words.remove(d.name)}
                data-testid={`${testId}-remove-${x.id}`}
                onClick={() => {
                  onRemove(x)
                  addRef.current?.focus()
                }}
              >
                ×
              </button>
            </span>
          )
        })}
        <button
          ref={addRef}
          type="button"
          className={styles.addException}
          aria-haspopup="dialog"
          aria-expanded={anchor !== null}
          aria-label={words.addFor(of)}
          data-testid={`${testId}-add`}
          onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
        >
          {words.add}
        </button>
      </div>
      {anchor && (
        <PlacePicker
          anchor={anchor}
          tree={tree}
          taken={places}
          topLevelOnly={topLevelOnly}
          label={words.picker(of)}
          workspaceIcon={identity}
          onPick={(place) => {
            onAdd(place)
            close()
          }}
          onClose={close}
        />
      )}
    </div>
  )
}
