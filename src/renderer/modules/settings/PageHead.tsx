// Pomade — the line at the top of a page Settings ▸ Appearance opens: the way back, the page's name and what
// the page puts at the right. The way back has the focus when the page opens, so the keyboard goes on from here.

import styles from './AppearanceSection.module.css'
import modal from './SettingsModal.module.css'

export function PageHead({
  name,
  back,
  children
}: {
  name: string
  back: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={styles.head}>
      <p className={modal.sectionTitle}>
        <button type="button" className={styles.back} data-testid="appearance-back" autoFocus onClick={back}>
          ‹ Theme
        </button>
        {name}
      </p>
      {children}
    </div>
  )
}
