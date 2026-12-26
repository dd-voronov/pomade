// Pomade — Settings ▸ Quick actions: one action. Its line — a handle, icon, name, what it does, what is
// wrong with it, where it shows — unfolds to its settings.

import type { QuickAction } from '@shared/types'
import { Tooltip } from '../../components/Tooltip'
import { Chevron } from '../git/icons'
import { QuickActionIcon } from '../side-panels/quick-action-glyphs'
import {
  exceptionPlaces,
  visibilityDefault,
  withPlace,
  withVisibilityDefault,
  type PlaceTree
} from './placement-edits'
import { PlaceChips } from './PlaceChips'
import { actionWords, goneChoice, shownWords, withDoes, withIcon, withName, withShown, type ActionContext } from './quick-action-edits'
import { QuickActionDetails } from './QuickActionDetails'
import { QuickActionIconRow } from './QuickActionIconRow'
import { TypedField } from './TypedField'
import { useActionChoices } from './use-action-choices'
import settings from './SettingsModal.module.css'
import apps from './AppsSection.module.css'
import styles from './QuickActions.module.css'

interface QuickActionLineProps {
  action: QuickAction
  /** Its place in the list, from 1, and how many there are. */
  position: number
  count: number
  open: boolean
  dragged: boolean
  context: ActionContext
  tree: PlaceTree
  onFold: () => void
  onChange: (edit: (action: QuickAction) => QuickAction) => void
  onRemove: () => void
  /** One line up (-1) or down (1), from the keyboard. */
  onStep: (by: -1 | 1) => void
  onDragStart: (e: React.DragEvent<HTMLElement>) => void
  onDragEnd: () => void
}

export function QuickActionLine(props: QuickActionLineProps): React.JSX.Element {
  const { action, open, context, tree, onChange } = props
  const testId = `quick-action-${action.id}`
  const choices = useActionChoices(action.does, context.apps, open, (does) => onChange((a) => withDoes(a, does, context)))
  const words = actionWords(action.does, context)
  const { does } = words
  const problem = words.problem ?? goneChoice(action.does, choices)
  const appId = 'appId' in action.does ? action.does.appId : undefined
  const off = context.apps?.find((a) => a.id === appId)?.disabled ?? false
  const only = visibilityDefault(action.shown) === 'hidden'

  return (
    <li className={apps.app} data-testid={testId} data-quick-action={action.id} data-disabled={off} data-dragged={props.dragged}>
      <div className={apps.line}>
        <Tooltip lines={['Drag to change the order', { text: 'or press ↑ ↓', muted: true }]}>
          <button
            type="button"
            className={styles.handle}
            draggable
            aria-label={`Move ${action.name}, ${props.position} of ${props.count}`}
            data-testid={`${testId}-handle`}
            onDragStart={props.onDragStart}
            onDragEnd={props.onDragEnd}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              props.onStep(e.key === 'ArrowUp' ? -1 : 1)
            }}
          >
            <Grip />
          </button>
        </Tooltip>
        <button
          type="button"
          className={`${apps.fold} ${styles.fold}`}
          aria-expanded={open}
          aria-controls={open ? `${testId}-body` : undefined}
          data-testid={`${testId}-line`}
          onClick={props.onFold}
        >
          <span className={apps.chevron} data-open={open} aria-hidden="true">
            <Chevron />
          </span>
          <span className={`${apps.appIcon} ${styles.icon}`}>
            <QuickActionIcon icon={action.icon} does={action.does} />
          </span>
          <span className={styles.words}>
            <span className={styles.name}>{action.name}</span>
            {does !== action.name && <span className={styles.does}>{does}</span>}
            {problem !== null && (
              <span className={styles.problem} data-testid={`${testId}-problem`}>
                {problem}
              </span>
            )}
          </span>
          <span className={styles.shown} data-testid={`${testId}-shown`}>
            {shownWords(action.shown, tree)}
          </span>
        </button>
      </div>
      {open && (
        <div className={`${apps.body} ${styles.body}`} id={`${testId}-body`} data-testid={`${testId}-body`}>
          <TypedField
            label="Name"
            value={action.name}
            read={(text) => ({ value: text.trim() })}
            onSave={(name) => onChange((a) => withName(a, name, context))}
            testId={`${testId}-name`}
          />
          <QuickActionIconRow testId={testId} action={action} onChange={(icon) => onChange((a) => withIcon(a, icon))} />
          <div className={styles.contents} data-details="">
            <QuickActionDetails
              testId={testId}
              does={action.does}
              context={context}
              choices={choices}
              onChange={(next) => onChange((a) => withDoes(a, next, context))}
            />
          </div>
          <div>
            <label className={apps.setting}>
              <span className={settings.rowLabel}>Shown</span>
              <select
                className={settings.select}
                data-testid={`${testId}-default`}
                value={only ? 'hidden' : 'shown'}
                onChange={(e) => {
                  const value = e.target.value === 'hidden' ? 'hidden' : 'shown'
                  onChange((a) => withShown(a, withVisibilityDefault(a.shown, value, tree)))
                }}
              >
                <option value="shown">Everywhere</option>
                <option value="hidden">Only in chosen places</option>
              </select>
            </label>
            <PlaceChips
              testId={`${testId}-places`}
              as={only ? 'only' : 'exceptions'}
              of={action.name}
              tree={tree}
              places={exceptionPlaces(action.shown, tree)}
              onAdd={(place) => onChange((a) => withShown(a, withPlace(a.shown, place, true, tree)))}
              onRemove={(place) => onChange((a) => withShown(a, withPlace(a.shown, place, false, tree)))}
            />
          </div>
          <div className={styles.end}>
            <button type="button" className={`${settings.btn} ${styles.remove}`} data-testid={`${testId}-remove`} onClick={props.onRemove}>
              Remove quick action
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function Grip(): React.JSX.Element {
  return (
    <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor" aria-hidden="true">
      {[1.5, 6, 10.5].flatMap((y) => [1.5, 6.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.1" />))}
    </svg>
  )
}
