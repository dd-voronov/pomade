// Pomade — E-055: the chip a markdown document shows in place of an image, one for Live (a CodeMirror
// widget) and Rendered (a ProseMirror node view), and what a click on it opens. It is drawn over the
// document's own `![alt](target)`: a click changes neither the text nor the caret.

import type { LinkGesture } from '@shared/browser'
import { isPicturePath } from '@shared/pictures'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { tabPathOf } from '../terminal/term-link-open'
import {
  activateEditorLink,
  missingLinkText,
  regionFromTarget,
  resolveRegionOutcome,
  type EditorLinkNav,
  type LinkPoint
} from './editor-links'
import { showPictures } from './picture/picture-popup-store'
import styles from './EditorPane.module.css'

/** The image with this destination, as written, was clicked. */
export type OpenImage = (target: string, gesture: LinkGesture, at: LinkPoint) => void

/** The file's name in an image's destination, else its alt text. */
function imageLabel(target: string, alt: string): string {
  const clean = target.replace(/^<(.*)>$/, '$1').split(/[?#]/)[0]
  return clean.slice(clean.lastIndexOf('/') + 1) || alt || target
}

export function imageChip(target: string, alt: string, onOpen: OpenImage): HTMLElement {
  const chip = document.createElement('span')
  chip.className = styles.imageChip
  chip.setAttribute('data-testid', 'image-chip')
  chip.title = target
  const icon = document.createElement('span')
  icon.textContent = '🖼'
  const name = document.createElement('span')
  name.className = styles.imageChipName
  name.textContent = imageLabel(target, alt)
  chip.append(icon, name)
  // The caret and the focus stay where they are.
  chip.addEventListener('mousedown', (e) => e.preventDefault())
  chip.addEventListener('click', (e) => {
    e.preventDefault()
    const { top, bottom } = chip.getBoundingClientRect()
    onOpen(target, e, { x: e.clientX, y: e.clientY, top, bottom })
  })
  return chip
}

/**
 * Open what an image's destination names, found as a link's is (`resolveRegionOutcome`): a picture opens
 * in the popup, and in a tab with Cmd; a web address, a file of another type, several matches and a
 * missing file do what a link does. `returnFocus` puts the keyboard back in the document when the popup
 * closes.
 */
export async function openImage(
  target: string,
  gesture: LinkGesture,
  at: LinkPoint,
  nav: EditorLinkNav,
  returnFocus: () => void
): Promise<void> {
  const region = regionFromTarget('markdown', target)
  const outcome = region && (await resolveRegionOutcome(region, nav.getContext(), { bypassCache: true }))
  if (!outcome) return
  if ('missing' in outcome) {
    nav.onMissing({ at, text: missingLinkText(outcome.missing) })
    return
  }
  const { found } = outcome
  if (found.kind === 'path' && found.probe.isFile && isPicturePath(found.probe.abs) && !gesture.metaKey) {
    const { path } = await tabPathOf(found.probe, useWorkspaceStore.getState().activeProjectId)
    showPictures([{ path }], { returnFocus })
    return
  }
  activateEditorLink(found, at.x, at.y, nav.onAmbiguous, gesture)
}
