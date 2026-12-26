// Pomade — Settings ▸ Quick actions: the rows that set what one action does, by its kind.

import type { QuickActionDoes } from '@shared/types'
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

interface DetailsProps {
  /** Every test id of the rows is `<testId>-…`. */
  testId: string
  does: QuickActionDoes
  context: ActionContext
  onChange: (does: QuickActionDoes) => void
}

export function QuickActionDetails({ testId, does, context, onChange }: DetailsProps): React.JSX.Element | null {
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
    case 'terminal':
    case 'app-action':
      return null
  }
}

/** A row with a menu. `empty` stands in it until something is chosen and cannot be chosen itself; a
 *  chosen value that is no longer offered stays shown, by its id. */
function Choice({
  label,
  value,
  empty,
  options,
  onChange,
  testId
}: {
  label: string
  value: string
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
        {value !== '' && !options.some((o) => o.value === value) && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.title}
          </option>
        ))}
      </select>
    </label>
  )
}
