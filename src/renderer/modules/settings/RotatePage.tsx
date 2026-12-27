// Pomade — Settings ▸ Appearance ▸ Rotate: how often the theme changes by itself, in which order, and which
// themes take part. The form is a draft: Apply saves it and starts a turn with the theme in use, Remove ends
// the turns, leaving by any other way changes nothing. A theme that takes its turn meanwhile leaves the
// draft alone.

import { useState } from 'react'

import {
  FEWEST_THEMES,
  inListOrder,
  localDay,
  ROTATION_ORDERS,
  ROTATION_PERIODS,
  themesOfBase,
  type RotationChoices
} from '@shared/theme-rotation'
import { THEMES, type ThemeId } from '@shared/themes'
import { Segments } from '../../components/Segments'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import page from './AppearanceSection.module.css'
import styles from './RotatePage.module.css'
import modal from './SettingsModal.module.css'
import { nextWords, ORDER_LABELS, PERIOD_LABELS } from './rotation-words'
import { ThemeCard } from './ThemeCard'

const PERIODS = ROTATION_PERIODS.map((value) => ({ value, label: PERIOD_LABELS[value] }))
const ORDERS = ROTATION_ORDERS.map((value) => ({ value, label: ORDER_LABELS[value] }))
const PICKS: { label: string; themes: readonly ThemeId[] }[] = [
  { label: 'All', themes: THEMES.map((t) => t.id) },
  { label: 'Light', themes: themesOfBase('light') },
  { label: 'Dark', themes: themesOfBase('dark') },
  { label: 'None', themes: [] }
]

const sameChoices = (a: RotationChoices, b: RotationChoices): boolean =>
  a.every === b.every && a.order === b.order && a.themes.join() === b.themes.join()

export function RotatePage({ back }: { back: () => void }): React.JSX.Element {
  const inUse = useAppSettingsStore((s) => s.theme)
  const saved = useAppSettingsStore((s) => s.themeRotation)
  const save = useAppSettingsStore((s) => s.setThemeRotation)
  const [draft, setDraft] = useState<RotationChoices>(() => ({ every: saved.every, order: saved.order, themes: saved.themes }))
  const { themes } = draft

  const tooFew = themes.length < FEWEST_THEMES
  const nothingNew = saved.on && sameChoices(draft, saved)
  const applied = { ...draft, on: true, since: localDay(new Date()) }

  const toggle = (id: ThemeId): void =>
    setDraft({ ...draft, themes: themes.includes(id) ? themes.filter((t) => t !== id) : inListOrder([...themes, id]) })
  const apply = (): void => {
    void save(applied)
    back()
  }
  const remove = (): void => {
    void save({ ...saved, on: false })
    back()
  }

  return (
    <>
      <div className={page.head}>
        <p className={modal.sectionTitle}>
          <button type="button" className={page.back} data-testid="appearance-back" onClick={back}>
            ‹ Theme
          </button>
          Rotate
        </p>
      </div>
      <div className={styles.bar}>
        <div>
          <span className={styles.label}>How often</span>
          <Segments
            label="How often"
            testId="rotate-every"
            choices={PERIODS}
            value={draft.every}
            onChange={(every) => setDraft({ ...draft, every })}
          />
        </div>
        <div>
          <span className={styles.label}>Order</span>
          <Segments
            label="Order"
            testId="rotate-order"
            choices={ORDERS}
            value={draft.order}
            onChange={(order) => setDraft({ ...draft, order })}
          />
        </div>
        <span className={`${page.buttons} ${styles.end}`}>
          {saved.on && (
            <button type="button" className={modal.btn} data-testid="rotate-remove" onClick={remove}>
              Remove
            </button>
          )}
          <button type="button" className={modal.btnPrimary} data-testid="rotate-apply" disabled={tooFew || nothingNew} onClick={apply}>
            Apply
          </button>
        </span>
      </div>
      <div className={`${page.head} ${styles.takingPart}`}>
        <p className={page.text} data-testid="rotate-next">
          {tooFew
            ? 'Choose at least two themes.'
            : `${themes.length} themes take turns. ${nextWords(nothingNew ? saved : applied, inUse)}`}
        </p>
        <span className={page.buttons}>
          {PICKS.map((pick) => (
            <button
              key={pick.label}
              type="button"
              className={modal.btn}
              data-testid={`rotate-pick-${pick.label.toLowerCase()}`}
              onClick={() => setDraft({ ...draft, themes: pick.themes })}
            >
              {pick.label}
            </button>
          ))}
        </span>
      </div>
      <div className={page.grid} role="group" aria-label="Themes that take part">
        {THEMES.map(({ id }) => (
          <ThemeCard
            key={id}
            theme={id}
            chosen={themes.includes(id)}
            dimmed={!themes.includes(id)}
            mark="✓"
            testId={`rotate-theme-${id}`}
            onClick={() => toggle(id)}
          />
        ))}
      </div>
    </>
  )
}
