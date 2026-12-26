// Pomade — a group's or a project's icon in a 16px box, as Settings ▸ Apps lists them: emoji, library
// icon or image, else the Projects panel's default glyph. Unlike the panel's own icons it is one
// size at every depth of the group tree.

import { useDataUrl } from '../../hooks/useDataUrl'
import { isLibraryIcon } from '../projects-panel/icon-library'
import { LibraryGlyph } from '../projects-panel/IconGlyph'
import styles from './AppsSection.module.css'

export function PlaceIcon({ icon, image, fallback }: { icon?: string; image?: string; fallback: string }): React.JSX.Element {
  const url = useDataUrl(icon ? '' : (image ?? ''))
  return (
    <span className={styles.placeIcon} aria-hidden="true">
      {icon ? isLibraryIcon(icon) ? <LibraryGlyph id={icon} /> : icon : url ? <img src={url} alt="" /> : fallback}
    </span>
  )
}
