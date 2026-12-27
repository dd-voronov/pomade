// Pomade — Settings ▸ Appearance: the theme picker, one card per theme with a small drawing of Pomade in
// that theme's own colours. A click changes the theme at once.

import { THEMES } from '@shared/themes'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import styles from './AppearanceSection.module.css'
import modal from './SettingsModal.module.css'
import { ThemePreview } from './ThemePreview'

export function AppearanceSection(): React.JSX.Element {
  const theme = useAppSettingsStore((s) => s.theme)
  const setTheme = useAppSettingsStore((s) => s.setTheme)

  return (
    <div data-testid="settings-appearance">
      <p className={modal.sectionTitle} id="settings-theme">
        Theme
      </p>
      <div className={styles.grid} role="group" aria-labelledby="settings-theme">
        {THEMES.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className={styles.card}
            data-testid={`theme-${id}`}
            aria-pressed={id === theme}
            onClick={() => void setTheme(id)}
          >
            <ThemePreview theme={id} />
            <span className={styles.name}>
              {name}
              {id === theme && <span className={styles.on}>On</span>}
            </span>
          </button>
        ))}
      </div>
      <p className={`${modal.hint} ${styles.hint}`}>
        Pomade changes at once, on this Mac only. An app takes the theme&rsquo;s colours too; one that does not know them yet turns light or dark, or stays as it is.
      </p>
    </div>
  )
}
