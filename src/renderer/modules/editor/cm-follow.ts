// The one way the raw and live editors follow their `value` prop — the buffer's text as it was at
// the render — without reporting it back as an edit.
//
// The buffer can move on between a render and its effects: another view sharing it (a comparison
// tab's live side, through the doc channel) writes on every keystroke, and on a busy renderer
// React runs a render's effects after the next keystroke has already written. Reported back, the
// follow would put that older text into the buffer over the newer one, and the other view would
// take it — a typed character removed and put back behind the caret. The editor's own update
// listener reports only the transactions that are not a follow.

import { Annotation, type Transaction } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'

import { minimalChange } from '@shared/text-change'

const follow = Annotation.define<boolean>()

/** Bring `view` to `value` with the smallest change, marked as a follow. */
export function followValue(view: EditorView, value: string): void {
  const change = minimalChange(view.state.doc.toString(), value)
  if (change) view.dispatch({ changes: change, annotations: follow.of(true) })
}

/** The mark of a change the buffer already has, for one made otherwise than by `followValue`. */
export const following = follow.of(true)

/** True when `update` changed the doc by an edit of the editor's own (typing, a command, an
 *  extension), not only by following the value. */
export function editedHere(update: ViewUpdate): boolean {
  return update.transactions.some((tr: Transaction) => tr.docChanged && tr.annotation(follow) !== true)
}
