// Pomade — E-054: a browser tab's icon in the tab strip — its page's own, else a globe.

import type { Id } from '@shared/types'
import { GlobeIcon } from './icons'
import { usePageIconsStore } from './page-icons-store'
import styles from './BrowserPane.module.css'

export function PageIcon({ tabId }: { tabId: Id }): React.JSX.Element {
  const icon = usePageIconsStore((s) => s.icons[tabId])
  return icon ? <img className={styles.pageIcon} src={icon} alt="" data-testid={`page-icon-${tabId}`} /> : <GlobeIcon />
}
