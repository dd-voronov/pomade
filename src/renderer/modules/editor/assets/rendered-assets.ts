// Pomade — E-060: the images of a markdown document in Rendered: a node view over the `image` node as it is
// (`asset-view.ts`). The arrow keys and Backspace treat it as one character.
//
// Whether an image is shown in place depends on the text around it, which a node view is not told of: a
// decoration on the node says it, and ProseMirror hands a changed decoration to the view.

import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@milkdown/kit/prose/view'

import { nodeTarget } from './asset-link'
import { AssetView, type AssetPlace, type DocAssets } from './asset-view'
import { dispatchOwnStep, toLink } from './rendered-blocks'

/** The positions of the images shown in place: those that end their line of a paragraph, outside tables.
 *  Only images in place follow one there; an image inside a link or other markup is a chip. */
export function imagesInPlace(doc: ProseNode): number[] {
  const found: number[] = []
  doc.descendants((block, pos) => {
    if (block.type.name === 'table') return false
    if (!block.isTextblock) return true
    if (block.type.name !== 'paragraph') return false
    let endsLine = true
    let at = pos + 1 + block.content.size
    for (let i = block.childCount - 1; i >= 0; i--) {
      const child = block.child(i)
      at -= child.nodeSize
      if (child.type.name === 'hardbreak') endsLine = true
      else if (child.type.name === 'image') {
        endsLine = endsLine && child.marks.length === 0
        if (endsLine) found.push(at)
      } else if (!child.isText || child.text!.trim() !== '') endsLine = false
    }
    return false
  })
  return found
}

const IN_PLACE = { assetInPlace: true }

export function assetPlacesPlugin(): Plugin<DecorationSet> {
  const build = (doc: ProseNode): DecorationSet =>
    DecorationSet.create(doc, imagesInPlace(doc).map((pos) => Decoration.node(pos, pos + 1, {}, IN_PLACE)))
  return new Plugin<DecorationSet>({
    state: {
      init: (_config, state) => build(state.doc),
      apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old)
    },
    props: {
      decorations(state) {
        return this.getState(state)
      }
    }
  })
}

const linkOf = (
  node: ProseNode,
  decorations: readonly Decoration[]
): { target: string; alt: string; inPlace: boolean } => ({
  target: String(node.attrs.src),
  alt: String(node.attrs.alt),
  inPlace: decorations.some((d) => (d.spec as Partial<typeof IN_PLACE>).assetInPlace)
})

export function assetNodeView(
  node: ProseNode,
  view: EditorView,
  getPos: () => number | undefined,
  decorations: readonly Decoration[],
  assets: DocAssets
): NodeView {
  const canLink = (): boolean => {
    const pos = getPos()
    return pos !== undefined && toLink(view.state, pos) !== null
  }
  const place: AssetPlace = {
    // Chromium's scroll anchoring holds the text on screen.
    resize: (_dom, change) => change(),
    edit: (_dom, target) => ({
      apply: (typed) => {
        const next = nodeTarget(typed)
        const pos = getPos()
        const image = pos === undefined ? null : view.state.doc.nodeAt(pos)
        if (!next || next === target || image?.type.name !== 'image' || image.attrs.src !== target) return
        dispatchOwnStep(view, view.state.tr.setNodeAttribute(pos!, 'src', next))
      },
      toLink: canLink()
        ? () => {
            const pos = getPos()
            const tr = pos !== undefined && view.state.doc.nodeAt(pos)?.attrs.src === target && toLink(view.state, pos)
            if (tr) dispatchOwnStep(view, tr)
          }
        : null,
      focusEditor: () => view.focus()
    })
  }
  const shown = new AssetView(assets, place, linkOf(node, decorations))
  // The free space beside it is no place for the caret here: a press would select the image itself.
  shown.dom.addEventListener('mousedown', (e) => e.preventDefault())
  return {
    dom: shown.dom,
    update: (next, now) => {
      if (next.type.name !== 'image') return false
      shown.update(linkOf(next, now))
      return true
    },
    destroy: () => shown.destroy(),
    stopEvent: () => true,
    ignoreMutation: () => true
  }
}
