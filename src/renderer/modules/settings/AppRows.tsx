// Pomade — Settings ▸ Apps: what an app's line unfolds to. Where its strip icon shows, what the icon
// opens, whether the "+" menu lists the app — its `appPlacement` entry — and, for an app with a group
// row (Crew's first mate), the top-level groups that hide it: `Group.hiddenAppRows`, the same field the
// group's own menu edits.

import { useMemo } from 'react'

import type { AppPlacement, HostedApp } from '@shared/types'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { takesGroupRows } from '../projects-panel/group-rows'
import {
  iconDefault,
  iconExceptions,
  opensChoices,
  shownOpens,
  shownTabView,
  tabViewChoices,
  withException,
  withIconDefault,
  withInPlusMenu,
  withOpens,
  withTabView,
  type Opens,
  type Place,
  type PlaceTree
} from './placement-edits'
import { ExceptionChips } from './ExceptionChips'
import settings from './SettingsModal.module.css'
import styles from './AppsSection.module.css'

const OPENS_LABEL: Record<Opens, string> = { panel: 'Side panel', tab: 'Tab', both: 'Side panel + tab' }

export function AppRows({ app }: { app: HostedApp }): React.JSX.Element {
  const placement = useAppSettingsStore((s) => s.appPlacement[app.id])
  const setAppPlacement = useAppSettingsStore((s) => s.setAppPlacement)
  const groups = useWorkspaceStore((s) => s.groups)
  const projects = useWorkspaceStore((s) => s.projects)
  const ungroupedOrder = useWorkspaceStore((s) => s.ungroupedOrder)
  const tree = useMemo<PlaceTree>(() => ({ groups, projects, ungroupedOrder }), [groups, projects, ungroupedOrder])
  const toast = useToast()

  const save = (next: AppPlacement | undefined): void => {
    setAppPlacement(app.id, next ?? {}).catch((err: unknown) => toast(cleanIpcError(err), 'error'))
  }

  return (
    <div className={styles.body} id={`app-settings-${app.id}`} data-testid={`settings-app-body-${app.id}`}>
      {app.strip.length > 0 && <IconRows app={app} placement={placement} tree={tree} save={save} />}
      <label className={styles.setting}>
        <span className={settings.rowLabel}>Show in the + menu</span>
        <input
          type="checkbox"
          data-testid={`settings-app-plus-${app.id}`}
          checked={placement?.inPlusMenu !== false}
          onChange={(e) => save(withInPlusMenu(placement, e.target.checked))}
        />
      </label>
      {app.groupRow && <GroupRowRows appId={app.id} title={app.groupRow.title} tree={tree} />}
    </div>
  )
}

function IconRows({
  app,
  placement,
  tree,
  save
}: {
  app: HostedApp
  placement: AppPlacement | undefined
  tree: PlaceTree
  save: (next: AppPlacement | undefined) => void
}): React.JSX.Element {
  const choices = opensChoices(app)
  const opens = shownOpens(placement, app)
  const views = tabViewChoices(app)
  return (
    <>
      <div className={styles.settingBlock}>
        <label className={styles.setting}>
          <span className={settings.rowLabel}>Icon in the strip</span>
          <select
            className={settings.select}
            data-testid={`settings-app-icon-${app.id}`}
            value={iconDefault(placement)}
            onChange={(e) => save(withIconDefault(placement, e.target.value === 'hidden' ? 'hidden' : 'shown', tree))}
          >
            <option value="shown">Shown</option>
            <option value="hidden">Hidden</option>
          </select>
        </label>
        <ExceptionChips
          testId={`settings-app-except-${app.id}`}
          of={`${app.name}’s icon`}
          tree={tree}
          places={iconExceptions(placement, tree)}
          onAdd={(place) => save(withException(placement, place, true, tree))}
          onRemove={(place) => save(withException(placement, place, false, tree))}
        />
      </div>
      {choices.length === 1 ? (
        <div className={styles.setting}>
          <span className={settings.rowLabel}>Icon opens</span>
          <span className={styles.fixedValue} data-testid={`settings-app-opens-${app.id}`}>
            {OPENS_LABEL[choices[0]]}
          </span>
        </div>
      ) : (
        <label className={styles.setting}>
          <span className={settings.rowLabel}>Icon opens</span>
          <select
            className={settings.select}
            data-testid={`settings-app-opens-${app.id}`}
            value={opens ?? ''}
            onChange={(e) => save(withOpens(placement, app, choices.find((c) => c === e.target.value) ?? null))}
          >
            {/* Icons that differ keep what the app gave each of them until one choice is made for all. */}
            {shownOpens(undefined, app) === null && <option value="">Set by the app</option>}
            {choices.map((c) => (
              <option key={c} value={c}>
                {OPENS_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
      )}
      {opens !== null && opens !== 'panel' && views.length > 0 && (
        <label className={styles.setting}>
          <span className={settings.rowLabel}>Tab</span>
          <select
            className={settings.select}
            data-testid={`settings-app-tabview-${app.id}`}
            value={shownTabView(placement, app) ?? ''}
            onChange={(e) => save(withTabView(placement, app, e.target.value || undefined))}
          >
            {views.map((v) => (
              <option key={v.id ?? ''} value={v.id ?? ''}>
                {v.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}

function GroupRowRows({ appId, title, tree }: { appId: string; title: string; tree: PlaceTree }): React.JSX.Element {
  const updateGroup = useWorkspaceStore((s) => s.updateGroup)
  const hiddenIn = tree.groups.filter((g) => takesGroupRows(g) && g.hiddenAppRows?.includes(appId)).sort((a, b) => a.order - b.order)
  const setHidden = (place: Place, hidden: boolean): void => {
    const rest = (tree.groups.find((g) => g.id === place.id)?.hiddenAppRows ?? []).filter((id) => id !== appId)
    const next = hidden ? [...rest, appId] : rest
    updateGroup(place.id, { hiddenAppRows: next.length > 0 ? next : undefined })
  }
  return (
    <div className={styles.settingBlock}>
      <div className={styles.setting}>
        <span className={settings.rowLabel}>{title}</span>
        <span className={styles.fixedValue}>Shown in every top-level group</span>
      </div>
      <ExceptionChips
        testId={`settings-app-row-except-${appId}`}
        of={title}
        tree={tree}
        topLevelOnly
        places={hiddenIn.map((g): Place => ({ kind: 'group', id: g.id }))}
        onAdd={(place) => setHidden(place, true)}
        onRemove={(place) => setHidden(place, false)}
      />
    </div>
  )
}
