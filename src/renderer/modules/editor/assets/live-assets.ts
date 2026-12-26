// Pomade — E-060: the images of a markdown document in Live. Each `![alt](target)` is one atomic widget over
// its source (`asset-view.ts`).
//
// They live in a state field, not in the view plugin of the other decorations: CodeMirror takes the height
// of lines that are off screen only from there (`estimatedHeight`), and scrolling and jumps need the height
// of a picture that is not drawn.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { isolateHistory } from '@codemirror/commands'
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet, type Rect } from '@codemirror/view'
import type { SyntaxNode, Tree } from '@lezer/common'

import { focusView } from '../cm-focus'
import { scrollParent } from '../initial-view'
import { writtenTarget } from './asset-link'
import { AssetView, heightInPlace, viewOf, type AssetPlace, type DocAssets, type TargetEdit } from './asset-view'
import { toLink } from './live-blocks'

interface LiveImage {
  from: number
  to: number
  target: string
  alt: string
  inPlace: boolean
}

/** Every image of the document. One is in place when it ends its line in a paragraph or a list item: only
 *  images in place follow it there. */
export function liveImages(state: EditorState, tree: Tree): LiveImage[] {
  const { doc } = state
  const images: LiveImage[] = []
  const plain: boolean[] = []
  tree.iterate({
    enter: (n) => {
      // Shown as source.
      if (n.name === 'Table' || n.name === 'FencedCode' || n.name === 'CodeBlock') return false
      if (n.name !== 'Image') return true
      const url = n.node.getChild('URL')
      images.push({
        from: n.from,
        to: n.to,
        target: url ? doc.sliceString(url.from, url.to) : '',
        alt: /^!\[([^\]]*)\]/.exec(doc.sliceString(n.from, n.to))?.[1] ?? '',
        inPlace: false
      })
      const parent = n.node.parent?.name
      plain.push(parent === 'Paragraph' || parent === 'Task')
      return false
    }
  })
  for (let i = images.length - 1; i >= 0; i--) {
    const { to } = images[i]
    const next = images[i + 1]
    const end = doc.lineAt(to).to
    // Up to the next image of the line, or to its end, where a `\` is a line break.
    const more = next !== undefined && next.from < end
    const between = doc.sliceString(to, more ? next.from : end).trim()
    images[i].inPlace = plain[i] && (more ? between === '' && next.inPlace : between === '' || between === '\\')
  }
  return images
}

/** The width of the text column of each document's editor, as last measured. */
const columns = new WeakMap<DocAssets, number>()

class AssetWidget extends WidgetType {
  constructor(
    private readonly link: { target: string; alt: string; inPlace: boolean },
    private readonly assets: DocAssets
  ) {
    super()
  }
  eq({ link, assets }: AssetWidget): boolean {
    return (
      link.target === this.link.target &&
      link.alt === this.link.alt &&
      link.inPlace === this.link.inPlace &&
      assets === this.assets
    )
  }
  toDOM(view: EditorView): HTMLElement {
    const shown = new AssetView(this.assets, livePlace(view, this.assets), this.link)
    return shown.dom
  }
  updateDOM(dom: HTMLElement): boolean {
    const shown = viewOf(dom)
    shown?.update(this.link)
    return !!shown
  }
  destroy(dom: HTMLElement): void {
    viewOf(dom)?.destroy()
  }
  get estimatedHeight(): number {
    if (!this.link.inPlace) return -1
    return heightInPlace(this.assets.store.peek(this.link.target), columns.get(this.assets) ?? 0) ?? -1
  }
  /** The caret beside it stands at the edge of the picture, not of its row. */
  coordsAt(dom: HTMLElement, pos: number): Rect {
    const { left, right, top, bottom } = (viewOf(dom)?.body ?? dom).getBoundingClientRect()
    const x = pos > 0 ? right : left
    return { left: x, right: x, top, bottom }
  }
  ignoreEvent(e: Event): boolean {
    const dom = e.target instanceof HTMLElement ? viewOf(e.target) : undefined
    return !dom || dom.owns(e)
  }
}

function livePlace(view: EditorView, assets: DocAssets): AssetPlace {
  return {
    resize: (dom, change) => {
      const line = dom.closest('.cm-line')
      if (!line) return change()
      const scroller = scrollParent(view.scrollDOM)
      const above = line.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top
      const before = line.getBoundingClientRect().height
      change()
      columns.set(assets, line.clientWidth)
      const grown = line.getBoundingClientRect().height - before
      const scrolled = scroller.scrollTop
      // CodeMirror measures now, so a click or a key that comes next finds the right line. It holds the text
      // in its place only while it has the focus or the wheel turns; the rest of the way is made here.
      view.requestMeasure()
      view.elementAtHeight(0)
      const left = grown - (scroller.scrollTop - scrolled)
      if (above && Math.abs(left) > 1) scroller.scrollTop += left
    },
    edit: (dom, target) => editTarget(view, dom, target)
  }
}

function editTarget(view: EditorView, dom: HTMLElement, target: string): TargetEdit {
  const at = view.posAtDOM(dom)
  let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(at, 1)
  while (node && node.name !== 'Image') node = node.parent
  const url = node?.getChild('URL')
  const link = node && toLink(view.state, node, target)
  const source = node && view.state.sliceDoc(node.from, node.to)
  return {
    toLink:
      node && link
        ? () => {
            if (view.state.sliceDoc(node.from, node.to) !== source) return
            view.dispatch({ changes: link, annotations: isolateHistory.of('full'), userEvent: 'input.replace' })
          }
        : null,
    apply: (typed) => {
      const next = writtenTarget(typed)
      // The document may have changed under the open box.
      if (!url || !next || next === target || view.state.sliceDoc(url.from, url.to) !== target) return
      view.dispatch({
        changes: { from: url.from, to: url.to, insert: next },
        annotations: isolateHistory.of('full'),
        userEvent: 'input.replace'
      })
    },
    focusEditor: () => focusView(view)
  }
}

interface Images {
  tree: Tree
  shown: DecorationSet
}

export function liveAssets(assets: DocAssets): Extension {
  const build = (state: EditorState): Images => {
    const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state)
    const shown: Range<Decoration>[] = liveImages(state, tree).map(({ from, to, ...link }) =>
      Decoration.replace({ widget: new AssetWidget(link, assets) }).range(from, to)
    )
    return { tree: syntaxTree(state), shown: Decoration.set(shown) }
  }
  const field = StateField.define<Images>({
    create: build,
    // The parse of a long document goes on after the edit.
    update: (value, tr) => (tr.docChanged || syntaxTree(tr.state) !== value.tree ? build(tr.state) : value),
    provide: (f) => [
      EditorView.decorations.from(f, ({ shown }) => shown),
      EditorView.atomicRanges.of((view) => view.state.field(f).shown)
    ]
  })
  return field
}
