// Pomade — Settings ▸ Appearance ▸ Adjust: what is drawn behind the side areas in each theme, a row per theme,
// under a large drawing of the active row's. A change is saved at once; when it is of the theme in use, all of
// Pomade shows it.

import { useLayoutEffect, useRef, useState } from 'react'

import {
  backgroundOf,
  isPlain,
  plainBackground,
  strengthCounts,
  withLayer,
  type BackgroundLayer,
  type BackgroundStrength
} from '@shared/theme-backgrounds'
import { themeDef, THEMES, themeTokens, type ThemeId } from '@shared/themes'
import { Segments } from '../../components/Segments'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import styles from './AdjustPage.module.css'
import { PageHead } from './PageHead'
import modal from './SettingsModal.module.css'
import { ThemePreview } from './ThemePreview'

const LAYERS: readonly { value: BackgroundLayer; label: string }[] = [
  { value: 'gradient', label: 'Gradient' },
  { value: 'texture', label: 'Texture' },
  { value: 'seeThrough', label: 'See-through' }
]
const BACKGROUNDS = [{ value: 'colours', label: 'Colours' } as const, ...LAYERS]
const STRENGTHS: readonly { value: BackgroundStrength; label: string }[] = [
  { value: 'subtle', label: 'Subtle' },
  { value: 'stronger', label: 'Stronger' }
]

export function AdjustPage({ back }: { back: () => void }): React.JSX.Element {
  const inUse = useAppSettingsStore((s) => s.theme)
  const setTheme = useAppSettingsStore((s) => s.setTheme)
  const backgrounds = useAppSettingsStore((s) => s.themeBackgrounds)
  const resetAll = useAppSettingsStore((s) => s.resetAllThemeBackgrounds)
  const [active, setActive] = useState<ThemeId>(inUse)
  const on = active === inUse

  const rows = useRef<HTMLDivElement>(null)
  // The page opens with the active row in sight, under the row before it.
  useLayoutEffect(() => {
    const row = rows.current?.querySelector<HTMLElement>('[data-active="true"]')
    if (rows.current && row) rows.current.scrollTop = row.offsetTop - rows.current.offsetTop - row.offsetHeight
  }, [])

  return (
    <div className={styles.page}>
      <PageHead name="Adjust" back={back}>
        <span className={styles.shown}>
          <b data-testid="adjust-name">{themeDef(active).name}</b>
          {/* One button in both states, so the focus stays on it. */}
          <button
            type="button"
            className={on ? styles.on : modal.btnPrimary}
            data-testid="adjust-use"
            aria-disabled={on}
            onClick={() => {
              if (!on) void setTheme(active)
            }}
          >
            {on ? 'On now' : 'Use this theme'}
          </button>
        </span>
      </PageHead>
      <div className={styles.preview} data-testid="adjust-preview">
        <ThemePreview theme={active} background={backgroundOf(active, backgrounds)} fill />
      </div>
      <div className={styles.table} role="table" aria-label="Backgrounds of the themes">
        <div role="rowgroup">
          <div className={`${styles.row} ${styles.header}`} role="row">
            <span role="columnheader">Theme</span>
            <span role="columnheader">Background</span>
            <span role="columnheader">Strength</span>
            <span role="columnheader" aria-label="Reset">
              {Object.keys(backgrounds).length > 0 && (
                <button
                  type="button"
                  className={styles.reset}
                  data-testid="adjust-reset-all"
                  onClick={() => {
                    // The button goes away with the last change.
                    rows.current?.focus({ preventScroll: true })
                    void resetAll()
                  }}
                >
                  Reset all
                </button>
              )}
            </span>
          </div>
        </div>
        <div className={styles.rows} role="rowgroup" aria-label="Themes" tabIndex={-1} ref={rows} data-testid="adjust-rows">
          {THEMES.map(({ id }) => (
            <Row key={id} theme={id} active={id === active} activate={() => setActive(id)} />
          ))}
        </div>
      </div>
    </div>
  )
}

function Row({ theme, active, activate }: { theme: ThemeId; active: boolean; activate: () => void }): React.JSX.Element {
  const changed = useAppSettingsStore((s) => s.themeBackgrounds)
  const save = useAppSettingsStore((s) => s.setThemeBackground)
  const reset = useAppSettingsStore((s) => s.resetThemeBackground)
  const nameButton = useRef<HTMLButtonElement>(null)

  const { name } = themeDef(theme)
  const background = backgroundOf(theme, changed)
  const colours = themeTokens(theme)
  const hasStrength = strengthCounts(background)

  // Every click in the row reaches the row, which makes it the active one.
  return (
    <div className={styles.row} role="row" data-testid={`adjust-row-${theme}`} data-active={active} onClick={activate}>
      <span role="rowheader">
        <button type="button" className={styles.name} data-testid={`adjust-show-${theme}`} aria-pressed={active} ref={nameButton}>
          <i style={{ background: `linear-gradient(135deg, ${colours['--panel']} 50%, ${colours['--accent']} 50%)` }} />
          {name}
        </button>
      </span>
      <span role="cell">
        <Segments
          label={`Background, ${name}`}
          testId={`adjust-background-${theme}`}
          choices={BACKGROUNDS}
          value={isPlain(background) ? ['colours'] : LAYERS.map((l) => l.value).filter((layer) => background[layer])}
          onChange={(choice) =>
            void save(theme, choice === 'colours' ? plainBackground(background) : withLayer(background, choice, !background[choice]))
          }
        />
      </span>
      <span role="cell">
        <Segments
          label={`Strength, ${name}`}
          testId={`adjust-strength-${theme}`}
          choices={STRENGTHS}
          value={hasStrength ? background.strength : []}
          disabled={!hasStrength}
          onChange={(strength) => void save(theme, { ...background, strength })}
        />
      </span>
      <span role="cell">
        {theme in changed && (
          <button
            type="button"
            className={styles.reset}
            data-testid={`adjust-reset-${theme}`}
            aria-label={`Reset ${name}`}
            onClick={() => {
              // The button goes away; the focus stays in the row.
              nameButton.current?.focus({ preventScroll: true })
              void reset(theme)
            }}
          >
            Reset
          </button>
        )}
      </span>
    </div>
  )
}
