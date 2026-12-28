// Pomade — Settings ▸ Appearance: the theme picker, one card per theme with a small drawing of Pomade in
// that theme's own colours and background, where a click changes the theme at once; and the pages its buttons open.

import { useLayoutEffect, useRef, useState } from 'react'

import { THEMES } from '@shared/themes'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { AdjustPage } from './AdjustPage'
import styles from './AppearanceSection.module.css'
import modal from './SettingsModal.module.css'
import { RotatePage } from './RotatePage'
import { nextWords, PERIOD_LABELS } from './rotation-words'
import { ThemeCard } from './ThemeCard'

type Page = 'theme' | 'rotate' | 'adjust'

export function AppearanceSection(): React.JSX.Element {
  const [page, setPage] = useState<Page>('theme')
  const [left, setLeft] = useState<Page | null>(null)
  const root = useRef<HTMLDivElement>(null)
  // Each page opens at its top; the settings window scrolls the element around this one.
  useLayoutEffect(() => {
    root.current?.parentElement?.scrollTo(0, 0)
  }, [page])

  const back = (): void => {
    setLeft(page)
    setPage('theme')
  }

  return (
    <div ref={root} className={page === 'adjust' ? styles.fill : undefined} data-testid="settings-appearance">
      {page === 'theme' && <ThemePicker open={setPage} left={left} />}
      {page === 'rotate' && <RotatePage back={back} />}
      {page === 'adjust' && <AdjustPage back={back} />}
    </div>
  )
}

function ThemePicker({
  open,
  left
}: {
  open: (page: Page) => void
  /** The page the user comes back from: its button has the focus again. */
  left: Page | null
}): React.JSX.Element {
  const theme = useAppSettingsStore((s) => s.theme)
  const setTheme = useAppSettingsStore((s) => s.setTheme)
  const rotation = useAppSettingsStore((s) => s.themeRotation)

  return (
    <>
      <div className={styles.head}>
        <p className={modal.sectionTitle} id="settings-theme">
          Theme
        </p>
        <span className={styles.buttons}>
          <button
            type="button"
            className={modal.btn}
            data-testid="theme-rotate"
            autoFocus={left === 'rotate'}
            onClick={() => open('rotate')}
          >
            {rotation.on ? `Rotate: ${PERIOD_LABELS[rotation.every].toLowerCase()}` : 'Rotate…'}
          </button>
          <button
            type="button"
            className={modal.btn}
            data-testid="theme-adjust"
            autoFocus={left === 'adjust'}
            onClick={() => open('adjust')}
          >
            Adjust…
          </button>
        </span>
      </div>
      <div className={styles.grid} role="group" aria-labelledby="settings-theme">
        {THEMES.map(({ id }) => (
          <ThemeCard key={id} theme={id} chosen={id === theme} mark="On" testId={`theme-${id}`} onClick={() => void setTheme(id)} />
        ))}
      </div>
      <p className={styles.text} data-testid="theme-hint">
        Pomade changes at once, on this Mac only. An app takes the theme&rsquo;s colours too; one that does not know them yet turns light or dark, or stays as it is.
        {rotation.on && ` ${nextWords(rotation, theme)}`}
      </p>
    </>
  )
}
