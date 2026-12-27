// Pomade — a theme as a card: the drawing of Pomade in its colours and with its background, its name, and a mark when it is chosen.

import { backgroundOf } from '@shared/theme-backgrounds'
import { themeDef, type ThemeId } from '@shared/themes'
import { useAppSettingsStore } from '../../stores/app-settings-store'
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
  const backgrounds = useAppSettingsStore((s) => s.themeBackgrounds)
  return (
    <button
      type="button"
      className={`${styles.card} ${dimmed ? styles.dimmed : ''}`}
      data-testid={testId}
      aria-pressed={chosen}
      onClick={onClick}
    >
      <ThemePreview theme={theme} background={backgroundOf(theme, backgrounds)} />
      <span className={styles.name}>
        {themeDef(theme).name}
        {chosen && <span className={styles.mark}>{mark}</span>}
      </span>
    </button>
  )
}
