// Pomade — E-060: what a markdown document shows in place of `![alt](target)`, one for Live (a CodeMirror
// widget) and Rendered (a ProseMirror node view). An image that ends its line is shown IN PLACE: the
// picture, the block of another file, or a broken link's chip with its note. Any other image (text follows
// it, a table cell, a heading, a link's text) is a chip in the text, with the note when its link is broken.
//
// Nothing is looked up before the image comes near the screen, and a picture is put in place once its size
// is known, so the text moves once and to its final place. A size stays known while Pomade runs.

import type { AssetFix } from '@shared/asset-moves'
import type { LinkGesture } from '@shared/browser'
import { pathOfTarget } from '@shared/href'
import { isPicturePath } from '@shared/pictures'

import { sizeLabel } from '../../../lib/size-label'
import { opensInTab } from '../doc-kind'
import { imageChip } from '../image-chip'
import {
  foundFolder,
  isBroken,
  nameOf,
  pictureWidth,
  typeLabel,
  type AssetState,
  type BrokenState
} from './asset-link'
import type { AssetStore } from './asset-store'
import styles from './assets.module.css'

/** What can be done with the image in the document. */
export interface TargetEdit {
  /** Write the target typed by hand: one undo step, nothing but the target changes. */
  apply: (typed: string) => void
  /** Make it an ordinary link, one undo step; null where it cannot be one. */
  toLink: (() => void) | null
  focusEditor: () => void
}

export interface AssetClick {
  target: string
  state: AssetState | undefined
  gesture: LinkGesture
  /** Where the pointer is, and the box of what was clicked. */
  x: number
  y: number
  box: DOMRect
  edit: TargetEdit
}

/** The assets of one document, as its editors get them (`useDocAssets`). */
export interface DocAssets {
  store: AssetStore
  onClick: (click: AssetClick) => void
  /** Open the file a broken link's name was found at, or the picker of several. */
  onOpenFound: (state: BrokenState, x: number, y: number) => void
  /** What can be done about a link whose file, of this name, is elsewhere: nothing in a document that is not
   *  a file. */
  fixes: (name: string) => readonly AssetFix[]
  /** Do it; settles once it is done or was refused. */
  onFix: (fix: AssetFix, target: string, match: string) => Promise<void>
  /** The project's root from the workspace, and the workspace's name: a found folder is named from them. */
  roots: () => { project: string; workspace: string }
}

/** What the editor around the view does for it. */
export interface AssetPlace {
  /** Run `change`, which alters the height of `dom`, and keep the text on screen where it is. */
  resize: (dom: HTMLElement, change: () => void) => void
  edit: (dom: HTMLElement, target: string) => TargetEdit
}

interface Size {
  width: number
  height: number
}

/** The own size of each picture drawn, by its address: the address changes with the file. */
const sizes = new Map<string, Size>()
const SIZES_MAX = 2000

function rememberSize(src: string, size: Size): void {
  sizes.delete(src)
  sizes.set(src, size)
  if (sizes.size > SIZES_MAX) sizes.delete(sizes.keys().next().value!)
}

/** The free space above and below a picture or a block, together (`.own` has the same). */
const OWN_MARGINS = 12
const FILE_HEIGHT = 54

/** How tall an image shown in place is in a text column of `width`; null while that is not known. */
export function heightInPlace(state: AssetState | undefined, width: number): number | null {
  if (state?.kind === 'file') return FILE_HEIGHT + OWN_MARGINS
  const size = state?.kind === 'picture' ? sizes.get(state.src) : undefined
  if (!size) return null
  const drawn = Math.min(width || Infinity, pictureWidth(size.width, size.height))
  return (drawn * size.height) / size.width + OWN_MARGINS
}

/** How far outside the screen an image is looked up and loaded. */
const NEAR = '1000px'
const whenNear = new Map<Element, () => void>()
let nearWatch: IntersectionObserver | null = null

/** Run `then` once when `el` is near the screen; a hidden tab is not. Returns the cancel. */
function onNear(el: Element, then: () => void): () => void {
  nearWatch ??= new IntersectionObserver(
    (seen) => {
      for (const { target, isIntersecting } of seen) {
        const run = isIntersecting && whenNear.get(target)
        if (!run) continue
        nearWatch!.unobserve(target)
        whenNear.delete(target)
        run()
      }
    },
    // `scrollMargin` (Chromium 120) is the same margin for the document's own scroll container.
    { rootMargin: NEAR, scrollMargin: NEAR } as IntersectionObserverInit
  )
  whenNear.set(el, then)
  nearWatch.observe(el)
  return () => {
    whenNear.delete(el)
    nearWatch?.unobserve(el)
  }
}

function span(className: string, text = '', testId?: string): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = className
  el.textContent = text
  if (testId) el.setAttribute('data-testid', testId)
  return el
}

const FIX_LABELS: Record<AssetFix, string> = { move: 'Move', copy: 'Copy', link: 'Update link' }
const FIX_TITLES: Record<AssetFix, string> = {
  move: 'Move the file to this document',
  copy: 'Copy the file to this document',
  link: 'Make the link lead to the file where it is'
}

const PAGE_ICON =
  '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M4 1.5h5l3.5 3.5v9.5h-8.5zM9 1.5V5h3.5"/></svg>'

const views = new WeakMap<Element, AssetView>()

/** The image drawn in `dom`. */
export const viewOf = (dom: Element): AssetView | undefined => views.get(dom)

/** What makes a link of the image an event is on; null when it is on none, or it cannot be one. */
export function linkMakerAt(e: Event): (() => void) | null {
  const dom = e.target instanceof Element ? e.target.closest('[data-testid="asset"]') : null
  const view = dom && viewOf(dom)
  return view?.owns(e) ? view.edit().toLink : null
}

function noteButton(text: string, title: string, testId: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = styles.noteButton
  button.textContent = text
  button.title = title
  button.setAttribute('data-testid', testId)
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick(e)
  })
  return button
}

export class AssetView {
  readonly dom = span(styles.asset, '', 'asset')
  private target = ''
  private alt = ''
  private inPlace = false
  private stopWatch: () => void = () => {}
  /** The address of the picture on screen, of the one that loads, and of one that cannot be drawn. */
  private shown: string | null = null
  private loading: HTMLImageElement | null = null
  private damaged: string | null = null

  constructor(
    private readonly assets: DocAssets,
    private readonly place: AssetPlace,
    link: { target: string; alt: string; inPlace: boolean }
  ) {
    views.set(this.dom, this)
    // A press on it leaves the caret and the focus where they are.
    this.dom.addEventListener('mousedown', (e) => {
      if (this.owns(e)) e.preventDefault()
    })
    this.dom.addEventListener('click', this.onClick)
    this.update(link)
  }

  /** Show another link, or the same one at another place. */
  update(link: { target: string; alt: string; inPlace: boolean }): void {
    const { target, alt, inPlace } = link
    if (this.dom.firstChild && target === this.target && alt === this.alt && inPlace === this.inPlace) return
    if (!this.dom.firstChild || target !== this.target) {
      this.stopWatch()
      const redraw = (): void => this.place.resize(this.dom, () => this.draw())
      const watch = (): void => {
        this.stopWatch = this.assets.store.watch(target, redraw)
      }
      if (this.assets.store.peek(target)) watch()
      else {
        this.stopWatch = onNear(this.dom, () => {
          watch()
          // Another image with this target had it looked up meanwhile.
          if (this.assets.store.peek(target)) redraw()
        })
      }
      this.forgetPicture()
    }
    this.target = target
    this.alt = alt
    this.inPlace = inPlace
    this.draw()
  }

  destroy(): void {
    this.stopWatch()
    this.forgetPicture()
  }

  /** The picture, block or chip itself: the caret beside the image is drawn at its edges. */
  get body(): Element {
    return this.dom.firstElementChild ?? this.dom
  }

  /** Whether an event is the image's own; the free space beside a small picture belongs to the text. */
  owns(e: Event): boolean {
    return e.target !== this.dom
  }

  edit(): TargetEdit {
    return this.place.edit(this.dom, this.target)
  }

  private get state(): AssetState | undefined {
    return this.assets.store.peek(this.target)
  }

  private forgetPicture(): void {
    this.loading?.removeAttribute('src')
    this.loading = this.shown = this.damaged = null
  }

  private draw(): void {
    const { state } = this
    this.dom.dataset.state = state?.kind ?? 'unknown'
    this.dom.classList.toggle(styles.own, this.inPlace)
    this.dom.title = this.target
    if (this.inPlace && state?.kind === 'picture') return this.drawPicture(state.src)
    this.forgetPicture()
    if (this.inPlace && state?.kind === 'file') {
      const type = typeLabel(state.probe.abs)
      this.show(this.block([type, sizeLabel(state.bytes)].filter(Boolean).join(' · ')))
    } else if (isBroken(state)) {
      const row = span(styles.broken)
      row.append(this.chip(), this.note(state))
      this.show(row)
    } else {
      const chip = this.chip()
      if (this.inPlace && !state) chip.classList.add(styles.waiting)
      this.show(chip)
    }
  }

  private show(body: HTMLElement): void {
    this.dom.replaceChildren(body)
  }

  private chip(): HTMLElement {
    const path = pathOfTarget(this.target)
    return imageChip(this.target, this.alt, path === null || !nameOf(path).includes('.') || isPicturePath(path) ? '🖼' : '📄')
  }

  /** The grey block of a file that is not shown itself. */
  private block(facts: string): HTMLElement {
    const block = span(styles.file, '', 'asset-file')
    block.setAttribute('role', 'button')
    block.innerHTML = PAGE_ICON
    const path = pathOfTarget(this.target)
    block.append(span(styles.fileName, path ? nameOf(path) : this.target), span(styles.fileFacts, facts, 'asset-facts'))
    return block
  }

  /** The line beside the chip of a broken link: its parts, a dot between them. */
  private note(state: BrokenState): HTMLElement {
    const note = span(styles.note, '', 'asset-note')
    for (const [i, part] of this.noteParts(state).entries()) {
      if (i > 0) note.append('·')
      note.append(part)
    }
    return note
  }

  private noteParts(state: BrokenState): HTMLElement[] {
    const { project, workspace } = this.assets.roots()
    if (state.kind === 'missing') return [span(styles.noteText, 'Not found')]
    if (state.kind === 'several') {
      return [span(styles.noteText, 'Moved: several files have this name'), this.openButton(state, 'Choose the file to open')]
    }
    const text = span(styles.noteText, `Moved: found in ${foundFolder(state.match, project, workspace)}`)
    text.title = state.match
    return [
      text,
      ...this.fixButtons(state.match),
      this.openButton(state, opensInTab(state.match) ? 'Open in a new tab' : 'Reveal in Finder')
    ]
  }

  private fixButtons(match: string): HTMLElement[] {
    const { target } = this
    const buttons = this.assets.fixes(nameOf(match)).map((fix) =>
      noteButton(FIX_LABELS[fix], FIX_TITLES[fix], `asset-fix-${fix}`, () => {
        const enable = (on: boolean): void => buttons.forEach((b) => (b.disabled = !on))
        enable(false)
        void this.assets.onFix(fix, target, match).finally(() => enable(true))
      })
    )
    for (const button of buttons) button.classList.add(styles.noteFix)
    return buttons
  }

  private openButton(state: BrokenState, label: string): HTMLElement {
    const open = noteButton('↗', label, 'asset-open', (e) =>
      this.assets.onOpenFound(state, e.clientX, open.getBoundingClientRect().bottom)
    )
    open.setAttribute('aria-label', label)
    return open
  }

  /** Put the picture at `src` in place. One that is on screen stays until the new one is loaded. */
  private drawPicture(src: string): void {
    if (src === this.damaged) return this.show(this.block('Can’t be shown'))
    if (src === this.shown) return
    if (src === this.loading?.dataset.src) return
    const known = sizes.get(src)
    const img = document.createElement('img')
    img.className = styles.picture
    img.alt = this.alt
    img.draggable = false
    img.dataset.src = src
    img.setAttribute('data-testid', 'asset-picture')
    const size = (now: Size): void => {
      img.style.width = `min(100%, ${pictureWidth(now.width, now.height)}px)`
      img.style.aspectRatio = `${now.width} / ${now.height}`
    }
    const put = (): void => {
      this.loading = null
      this.shown = src
      this.damaged = null
      this.show(img)
    }
    img.addEventListener('load', () => {
      const now = { width: img.naturalWidth, height: img.naturalHeight }
      if (now.width === 0 || now.height === 0) return fail()
      rememberSize(src, now)
      if (this.loading !== img) return
      size(now)
      this.place.resize(this.dom, put)
    })
    const fail = (): void => {
      if (this.loading !== img && this.shown !== src) return
      this.loading = this.shown = null
      this.damaged = src
      this.place.resize(this.dom, () => this.show(this.block('Can’t be shown')))
    }
    img.addEventListener('error', fail)
    if (known) {
      size(known)
      put()
    } else {
      this.loading = img
      if (!this.shown && !this.damaged) {
        const chip = this.chip()
        chip.classList.add(styles.waiting)
        this.show(chip)
      }
    }
    img.src = src
  }

  private readonly onClick = (e: MouseEvent): void => {
    if (!this.owns(e)) return
    e.preventDefault()
    this.assets.onClick({
      target: this.target,
      state: this.state,
      gesture: e,
      x: e.clientX,
      y: e.clientY,
      box: (this.body.classList.contains(styles.broken) ? this.body.firstElementChild! : this.body).getBoundingClientRect(),
      edit: this.edit()
    })
  }
}
