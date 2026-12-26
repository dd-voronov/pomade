// Pomade — Settings: a text field that saves when it is left or on Enter. Text that is refused stays in
// the field with the reason under it, and nothing is saved. Escape puts the saved value back; it never
// reaches the Settings window, which would close.

import { useId, useState } from 'react'

import type { Typed } from './quick-action-edits'
import settings from './SettingsModal.module.css'
import apps from './AppsSection.module.css'
import styles from './QuickActions.module.css'

interface TypedFieldProps {
  label: string
  value: string
  read: (text: string) => Typed
  onSave: (value: string) => void
  placeholder?: string
  /** Set in the code font: a command, a path, an address. */
  mono?: boolean
  testId: string
}

export function TypedField({ label, value, read, onSave, placeholder, mono = false, testId }: TypedFieldProps): React.JSX.Element {
  const id = useId()
  // The text being typed; null = the saved value.
  const [draft, setDraft] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)

  const leave = (): void => {
    if (draft === null) return
    const typed = read(draft)
    if ('refused' in typed) {
      setRefused(typed.refused)
      return
    }
    setDraft(null)
    setRefused(null)
    if (typed.value !== value) onSave(typed.value)
  }

  return (
    <div>
      <div className={apps.setting}>
        <label className={settings.rowLabel} htmlFor={id}>
          {label}
        </label>
        <input
          id={id}
          type="text"
          className={`${styles.input} ${mono ? styles.mono : ''}`}
          value={draft ?? value}
          placeholder={placeholder}
          spellCheck={false}
          aria-invalid={refused !== null}
          aria-describedby={refused !== null ? `${id}-why` : undefined}
          data-testid={testId}
          onChange={(e) => {
            setDraft(e.target.value)
            setRefused(null)
          }}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') leave()
            else if (e.key === 'Escape') {
              e.stopPropagation()
              setDraft(null)
              setRefused(null)
            }
          }}
        />
      </div>
      {refused !== null && (
        <p id={`${id}-why`} className={styles.refused} role="alert" data-testid={`${testId}-refused`}>
          {refused}
        </p>
      )}
    </div>
  )
}
