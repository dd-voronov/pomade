// Pomade — Settings ▸ Quick actions: the rows that set what one action does, by its kind.

import type { HostedApp, QuickActionChoicesResult, QuickActionDoes } from '@shared/types'
import { offeredAction } from '../side-panels/quick-action-view'
import {
  appChoices,
  pageChoices,
  typedAddress,
  typedCommand,
  typedPath,
  withApp,
  type ActionContext
} from './quick-action-edits'
import { TypedField } from './TypedField'
import settings from './SettingsModal.module.css'
import apps from './AppsSection.module.css'
import styles from './QuickActions.module.css'

interface DetailsProps {
  /** Every test id of the rows is `<testId>-…`. */
  testId: string
  does: QuickActionDoes
  context: ActionContext
  /** What the app answered there is to choose (`useActionChoices`). */
  choices: QuickActionChoicesResult | null
  onChange: (does: QuickActionDoes) => void
}

export function QuickActionDetails({ testId, does, context, choices, onChange }: DetailsProps): React.JSX.Element | null {
  switch (does.kind) {
    case 'command':
      return (
        <TypedField
          label="Command"
          value={does.command}
          read={typedCommand}
          onSave={(command) => onChange({ ...does, command })}
          placeholder="npm run dev"
          mono
          testId={`${testId}-command`}
        />
      )
    case 'file':
      return (
        <TypedField
          label="File in the project"
          value={does.path}
          read={typedPath}
          onSave={(path) => onChange({ ...does, path })}
          placeholder="docs/plan.md"
          mono
          testId={`${testId}-path`}
        />
      )
    case 'web':
      return (
        <TypedField
          label="Address"
          value={does.url}
          read={typedAddress}
          onSave={(url) => onChange({ ...does, url })}
          placeholder="example.com"
          mono
          testId={`${testId}-url`}
        />
      )
    case 'agent': {
      const roster = context.agents ?? []
      return (
        <Choice
          label="Agent"
          value={does.agentId}
          empty="Choose an agent"
          options={roster.map((a) => ({ value: a.id, title: a.name }))}
          onChange={(agentId) => onChange({ ...does, agentId })}
          testId={`${testId}-agent`}
        />
      )
    }
    case 'app-page': {
      const hosted = context.apps ?? []
      const app = hosted.find((a) => a.id === does.appId)
      return (
        <>
          <Choice
            label="App"
            value={does.appId}
            empty="Choose an app"
            options={appChoices(hosted, does.appId).map((a) => ({ value: a.id, title: a.name }))}
            onChange={(appId) => {
              const next = hosted.find((a) => a.id === appId)
              if (next) onChange(withApp(next))
            }}
            testId={`${testId}-app`}
          />
          {/* The pages of an app that does not run are not known; the one chosen stays. */}
          {app?.unavailable === null && (
            <Choice
              label="Page"
              value={pageChoices(app).some((p) => p.view === does.view) ? does.view : ''}
              empty="Choose a page"
              options={pageChoices(app).map((p) => ({ value: p.view, title: p.title }))}
              onChange={(view) => onChange({ ...does, view })}
              testId={`${testId}-page`}
            />
          )}
        </>
      )
    }
    case 'app-action': {
      const app = context.apps?.find((a) => a.id === does.appId)
      const detail = offeredAction(app, does.action)?.detail
      // An app that does not run has no list; the choice made stays.
      if (!app || app.unavailable !== null || !detail) return null
      const listed = choices?.ok ? choices.choices : []
      const note = choices && choicesNote(app, choices)
      return (
        <div>
          <Choice
            label={detail.title}
            value={does.detail?.value ?? ''}
            valueTitle={does.detail?.label}
            empty={choices ? 'Choose…' : 'Loading…'}
            options={listed.map((c) => ({ value: c.value, title: c.label }))}
            onChange={(value) => {
              const chosen = listed.find((c) => c.value === value)
              if (chosen) onChange({ ...does, detail: { value, label: chosen.label } })
            }}
            testId={`${testId}-detail`}
          />
          {note && (
            <p className={styles.note} data-testid={`${testId}-detail-note`}>
              {note}
            </p>
          )}
        </div>
      )
    }
    case 'terminal':
      return null
  }
}

/** What is said under a list that is not there. */
function choicesNote(app: HostedApp, answer: QuickActionChoicesResult): string | null {
  if (!answer.ok) return `The list cannot be shown now: ${answer.message}`
  return answer.choices.length === 0 ? `${app.name} has nothing to choose from yet.` : null
}

/** A row with a menu. `empty` stands in it until something is chosen and cannot be chosen itself; a
 *  chosen value that is not among the options stays shown, as `valueTitle`, else as it is. */
function Choice({
  label,
  value,
  valueTitle = value,
  empty,
  options,
  onChange,
  testId
}: {
  label: string
  value: string
  valueTitle?: string
  empty: string
  options: { value: string; title: string }[]
  onChange: (value: string) => void
  testId: string
}): React.JSX.Element {
  return (
    <label className={apps.setting}>
      <span className={settings.rowLabel}>{label}</span>
      <select
        className={settings.select}
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      >
        {value === '' && (
          <option value="" disabled>
            {empty}
          </option>
        )}
        {value !== '' && !options.some((o) => o.value === value) && <option value={value}>{valueTitle}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.title}
          </option>
        ))}
      </select>
    </label>
  )
}
