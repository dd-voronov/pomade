// Pomade — a few choices side by side in one frame, one of them chosen.

import styles from './Segments.module.css'

export function Segments<T extends string>({
  label,
  choices,
  value,
  onChange,
  testId
}: {
  /** The accessible name of the group. */
  label: string
  choices: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** Each choice's button is `<testId>-<value>`. */
  testId: string
}): React.JSX.Element {
  return (
    <span className={styles.frame} role="group" aria-label={label} data-testid={testId}>
      {choices.map((c) => (
        <button
          key={c.value}
          type="button"
          className={styles.choice}
          data-testid={`${testId}-${c.value}`}
          aria-pressed={c.value === value}
          onClick={() => onChange(c.value)}
        >
          {c.label}
        </button>
      ))}
    </span>
  )
}
