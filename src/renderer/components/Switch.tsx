// Pomade — the shared on/off switch: a track whose knob shows the state. For something that is
// switched on or off as a whole (an app); a setting among others is a checkbox.

import { forwardRef } from 'react'

import styles from './Switch.module.css'

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** What it switches: the accessible name. */
  label: string
  /** The change is under way: it takes no click, and keeps the keyboard. */
  busy?: boolean
  testId?: string
}

export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { checked, onChange, label, busy = false, testId },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      className={styles.track}
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy}
      aria-disabled={busy || undefined}
      data-testid={testId}
      onClick={() => {
        if (!busy) onChange(!checked)
      }}
    >
      <span className={styles.knob} />
    </button>
  )
})
