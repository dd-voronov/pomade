// Pomade — a few choices side by side in one frame, one of them chosen, or several.

import styles from './Segments.module.css'

export function Segments<T extends string>({
  label,
  choices,
  value,
  disabled = false,
  onChange,
  testId
}: {
  /** The accessible name of the group. */
  label: string
  choices: readonly { value: T; label: string }[]
  /** The chosen one, or all that are. */
  value: T | readonly T[]
  disabled?: boolean
  /** The choice that was clicked. */
  onChange: (value: T) => void
  /** Each choice's button is `<testId>-<value>`. */
  testId: string
}): React.JSX.Element {
  const chosen: readonly T[] = typeof value === 'string' ? [value] : value
  return (
    <span className={styles.frame} role="group" aria-label={label} data-testid={testId}>
      {choices.map((c) => (
        <button
          key={c.value}
          type="button"
          className={styles.choice}
          data-testid={`${testId}-${c.value}`}
          aria-pressed={chosen.includes(c.value)}
          disabled={disabled}
          onClick={() => onChange(c.value)}
        >
          {c.label}
        </button>
      ))}
    </span>
  )
}
