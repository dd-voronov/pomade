// Pomade — Settings ▸ Apps: one line per installed app — icon, name, version and the Enabled switch.
// The line of an app that runs unfolds to its settings (AppRows); every line starts folded. An app
// that is switched off is its line only, dimmed; one that cannot run says why under its name. The
// switch is kept on this Mac (main, `apps.setDisabled`), the rest in the workspace's settings.

import { useRef, useState } from 'react'

import type { HostedApp } from '@shared/types'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Switch } from '../../components/Switch'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppsStore } from '../../stores/apps-store'
import { AppIcon } from '../apps/AppIcon'
import { Chevron } from '../git/icons'
import { disableMessage } from './placement-edits'
import { AppRows } from './AppRows'
import settings from './SettingsModal.module.css'
import styles from './AppsSection.module.css'

export function AppsSection(): React.JSX.Element {
  const apps = useAppsStore((s) => s.apps)
  const loaded = useAppsStore((s) => s.loaded)
  return (
    <div data-testid="settings-apps">
      <p className={`${settings.hint} ${styles.intro}`}>
        Click an app for its settings. They are kept in this workspace; whether an app is enabled is kept
        on this Mac, for every workspace.
      </p>
      {loaded && apps.length === 0 && <p className={settings.muted}>No apps are installed.</p>}
      {apps.length > 0 && (
        <ul className={styles.list}>
          {apps.map((app) => (
            <AppLine key={app.id} app={app} apps={apps} />
          ))}
        </ul>
      )}
    </div>
  )
}

function AppLine({ app, apps }: { app: HostedApp; apps: readonly HostedApp[] }): React.JSX.Element {
  const [unfolded, setUnfolded] = useState(false)
  const [asking, setAsking] = useState(false)
  const [switching, setSwitching] = useState(false)
  const switchRef = useRef<HTMLButtonElement | null>(null)
  const toast = useToast()

  // What an app that cannot run offers is not known, so its line has nothing to unfold.
  const unfolds = !app.disabled && app.unavailable === null
  const open = unfolds && unfolded

  // Resolves once the app list has changed; switched on right after off, only when the app has stopped.
  const setDisabled = async (disabled: boolean): Promise<void> => {
    setSwitching(true)
    try {
      await window.pomade.apps.setDisabled(app.id, disabled)
      // Switched on again, it starts folded.
      if (disabled) setUnfolded(false)
    } catch (err) {
      toast(cleanIpcError(err), 'error')
    } finally {
      setSwitching(false)
    }
  }

  const face = (
    <>
      <span className={styles.chevron} data-open={open} aria-hidden="true">
        {unfolds && <Chevron />}
      </span>
      <span className={styles.appIcon}>
        <AppIcon appId={app.id} />
      </span>
      <span className={styles.appText}>
        <span className={styles.appName}>
          <span className={styles.ellipsis}>{app.name}</span>
          {app.version && <span className={styles.version}>{app.version}</span>}
        </span>
        {!app.disabled && app.unavailable !== null && (
          <span className={styles.reason} data-testid={`settings-app-reason-${app.id}`}>
            {app.unavailable}
          </span>
        )}
      </span>
    </>
  )

  return (
    <li className={styles.app} data-testid={`settings-app-${app.id}`} data-disabled={app.disabled}>
      <div className={styles.line}>
        {unfolds ? (
          <button
            type="button"
            className={styles.fold}
            aria-expanded={open}
            aria-controls={open ? `app-settings-${app.id}` : undefined}
            data-testid={`settings-app-line-${app.id}`}
            onClick={() => setUnfolded(!open)}
          >
            {face}
          </button>
        ) : (
          <div className={styles.fold} data-testid={`settings-app-line-${app.id}`}>
            {face}
          </div>
        )}
        <span className={styles.switch}>
          <span aria-hidden="true" data-testid={`settings-app-state-${app.id}`}>
            {switching ? (app.disabled ? 'Enabling…' : 'Disabling…') : app.disabled ? 'Disabled' : 'Enabled'}
          </span>
          <Switch
            ref={switchRef}
            checked={!app.disabled}
            label={`${app.name} enabled`}
            busy={switching}
            testId={`settings-app-enabled-${app.id}`}
            onChange={(on) => (on ? void setDisabled(false) : setAsking(true))}
          />
        </span>
      </div>
      {open && <AppRows app={app} />}
      {asking && (
        <ConfirmDialog
          title={`Disable ${app.name}?`}
          message={disableMessage(app, apps)}
          confirmLabel="Disable"
          takesFocus
          onConfirm={() => void setDisabled(true)}
          onClose={() => {
            setAsking(false)
            switchRef.current?.focus()
          }}
        />
      )}
    </li>
  )
}
