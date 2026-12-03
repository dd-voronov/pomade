// The one way the raw and live editors give a CodeMirror view the keyboard focus.
//
// `EditorView.focus()` syncs the page's selection to the editor's only when the copy of the page
// selection CodeMirror keeps says they differ, and that copy is refreshed by `selectionchange` — an
// event a busy renderer delivers late. When the page's selection has just moved out of the editor
// (a click on a tab, a panel, an app frame) and the event has not arrived yet, the copy still shows
// the editor's caret: CodeMirror leaves the page's selection where focusing put it, at the start of
// the content, and keys typed before the late event repairs it land there instead of at the caret.
// `focusView` checks the page's selection itself and puts it on the editor's selection when it is
// anywhere else.

import type { EditorView } from '@codemirror/view'

/** Focus `view` with the page's selection on the editor's main selection. */
export function focusView(view: EditorView): void {
  view.focus()
  const sel = document.getSelection()
  if (!sel || !view.hasFocus) return
  const { anchor, head } = view.state.selection.main
  const content = view.contentDOM
  if (
    sel.anchorNode &&
    sel.focusNode &&
    content.contains(sel.anchorNode) &&
    content.contains(sel.focusNode) &&
    view.posAtDOM(sel.anchorNode, sel.anchorOffset) === anchor &&
    view.posAtDOM(sel.focusNode, sel.focusOffset) === head
  ) {
    return
  }
  const a = view.domAtPos(anchor)
  const h = view.domAtPos(head)
  sel.setBaseAndExtent(a.node, a.offset, h.node, h.offset)
}
