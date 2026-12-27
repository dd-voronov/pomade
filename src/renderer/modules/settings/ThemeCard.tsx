// Pomade — a theme as a card: the drawing of Pomade in its colours, its name, and a mark when it is chosen.

import { themeDef, type ThemeId } from '@shared/themes'
import styles from './ThemeCard.module.css'
import { ThemePreview } from './ThemePreview'

export function ThemeCard({
  theme,
  chosen,
  mark,
  dimmed = false,
  testId,
  onClick
}: {
  theme: ThemeId
  chosen: boolean
  /** Beside the name while it is chosen. */
  mark: string
  /** The drawing steps back: the theme is left out. */
  dimmed?: boolean
  testId: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`${styles.card} ${dimmed ? styles.dimmed : ''}`}
      data-testid={testId}
      aria-pressed={chosen}
      onClick={onClick}
    >
      <ThemePreview theme={theme} />
      <span className={styles.name}>
        {themeDef(theme).name}
        {chosen && <span className={styles.mark}>{mark}</span>}
      </span>
    </button>
  )
}
