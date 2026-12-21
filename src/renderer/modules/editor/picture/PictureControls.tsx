// Pomade — E-055: a picture's parts in a header row, and its menus — the same wherever a picture is shown.

import { zoomLabel, type PictureZoom, type Size } from '@shared/pictures'
import type { MenuItem } from '../../../components/ContextMenu'
import { Tooltip } from '../../../components/Tooltip'
import { sizeLabel } from '../../../lib/size-label'
import editorStyles from '../EditorPane.module.css'
import styles from './Picture.module.css'

/** `1600 × 900 · 240 KB`, as far as it is known. */
export function PictureFacts({ size, bytes }: { size: Size | null; bytes: number | null }): React.JSX.Element | null {
  const facts = [size && `${size.width} × ${size.height}`, bytes !== null && sizeLabel(bytes)].filter(Boolean)
  if (facts.length === 0) return null
  return (
    <span className={styles.facts} data-testid="picture-facts">
      {facts.join(' · ')}
    </span>
  )
}

export function ZoomButton({
  zoom,
  disabled,
  onToggle
}: {
  zoom: PictureZoom
  disabled?: boolean
  onToggle: () => void
}): React.JSX.Element {
  return (
    <Tooltip lines={['Fit or 100%']}>
      <button type="button" className={editorStyles.toggle} data-testid="picture-zoom" disabled={disabled} onClick={onToggle}>
        {zoomLabel(zoom)}
      </button>
    </Tooltip>
  )
}

const keys = (text: string): React.JSX.Element => <span className={styles.keys}>{text}</span>

/** The zoom items of a picture's ⋯ menu; without a picture on screen they are disabled. */
export function zoomItems(on: boolean, zoomBy: (step: 1 | -1) => void, setZoom: (zoom: PictureZoom) => void): MenuItem[] {
  const disabled = !on
  return [
    { label: 'Zoom in', testId: 'picture-zoom-in', disabled, trailing: keys('Cmd +'), keepOpen: true, onSelect: () => zoomBy(1) },
    { label: 'Zoom out', testId: 'picture-zoom-out', disabled, trailing: keys('Cmd −'), keepOpen: true, onSelect: () => zoomBy(-1) },
    { label: 'Fit', testId: 'picture-fit', disabled, trailing: keys('Cmd 0'), onSelect: () => setZoom('fit') },
    { label: '100%', testId: 'picture-full-size', disabled, onSelect: () => setZoom(1) }
  ]
}

/** What a right-click on a picture offers; `file` is absent for one that is no file on disk. */
export function pictureItems(on: boolean, copyImage: () => void, file: { copyPath: () => void; reveal: () => void } | null): MenuItem[] {
  return [
    { label: 'Copy image', testId: 'picture-copy', disabled: !on, trailing: keys('Cmd+C'), onSelect: copyImage },
    ...(file
      ? [
          { label: 'Copy path', testId: 'picture-copy-path', onSelect: file.copyPath },
          { label: 'Reveal in Finder', testId: 'picture-reveal', onSelect: file.reveal }
        ]
      : [])
  ]
}
