// Pomade — E-055: the body of a document tab that shows a picture: the view with its right-click menu, or
// why the file cannot be drawn. Presentational; `usePictureTab` owns the state.

import { isSvgPath } from '@shared/pictures'
import { ContextMenu } from '../../../components/ContextMenu'
import dialogStyles from '../../../components/dialog.module.css'
import { basename } from '../doc-kind'
import editorStyles from '../EditorPane.module.css'
import { PictureView } from './PictureView'
import type { PictureTab } from './usePictureTab'
import styles from './Picture.module.css'

export function PictureBody({
  picture,
  path,
  onMouseDown,
  onReveal
}: {
  picture: PictureTab
  path: string
  onMouseDown: () => void
  /** Absent for a version, which is no file. */
  onReveal?: () => void
}): React.JSX.Element {
  return (
    <div
      className={styles.body}
      data-testid="picture-body"
      onMouseDown={onMouseDown}
      onContextMenu={picture.openMenu}
    >
      <PictureView
        ref={picture.viewRef}
        src={picture.src}
        alt={basename(path)}
        zoom={picture.zoom}
        onZoom={picture.setZoom}
        onLoad={picture.onLoad}
        onError={picture.onError}
      />
      {(picture.failed || picture.gone) && <PictureFailure path={path} reason={picture.gone ?? undefined} onReveal={onReveal} />}
      {picture.menuAt && (
        <ContextMenu {...picture.menuAt} onClose={picture.closeMenu} testId="picture-menu" items={picture.items} />
      )}
    </div>
  )
}

/** A file that has a picture's name and cannot be drawn. */
export function PictureFailure({
  path,
  reason,
  onReveal
}: {
  path: string
  /** In place of the reason a tab gives. */
  reason?: string
  /** Absent when there is no file. */
  onReveal?: () => void
}): React.JSX.Element {
  const svg = isSvgPath(path)
  return (
    <div className={`${styles.failure} ${editorStyles.refusal}`} data-testid="picture-failed">
      <div className={editorStyles.refusalTitle}>This picture can’t be shown</div>
      <p>
        {reason ??
          (svg
            ? 'Its text is not a valid SVG. Raw shows the text.'
            : 'The file is damaged, or it is not the picture its name says.')}
      </p>
      {onReveal && (
        <div className={editorStyles.refusalActions}>
          <button type="button" className={dialogStyles.btnGhost} data-testid="refusal-reveal" onClick={onReveal}>
            Reveal in Finder
          </button>
        </div>
      )}
    </div>
  )
}
