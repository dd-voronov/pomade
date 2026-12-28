// Pomade Wave 2c — a minimal CodeMirror 6 theme + syntax highlight on the tokens.css variables (single
// source of truth — no hardcoded hex here). The variables stay in the rules, so an open editor takes the
// colours of another theme as the rest of the page does.

import {
  EditorView,
  Decoration,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { Compartment, type Extension } from '@codemirror/state'

import { isDarkTheme, onThemeShown } from '../../theme'

/** Whether CodeMirror draws its own parts (the cursor, tooltips, folds) for a dark page. The one thing a
 *  theme changes that CSS cannot follow by itself, so it sits in a compartment and is set again when
 *  the theme is: nothing is rebuilt, and the cursor, scroll, undo and folds stay. */
export function followThemeBase(): Extension {
  const base = new Compartment()
  const now = (): Extension => EditorView.darkTheme.of(isDarkTheme())
  const follow = ViewPlugin.define((view) => ({
    destroy: onThemeShown(() => view.dispatch({ effects: base.reconfigure(now()) }))
  }))
  return [base.of(now()), follow]
}

/** The token-derived syntax HighlightStyle, shared by the raw editor theme and the E-024
 *  live view (whose fenced code blocks highlight through the same tags). */
export function buildHighlightStyle(): HighlightStyle {
  return HighlightStyle.define([
    { tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.operatorKeyword], color: 'var(--accent-active)' },
    { tag: [t.string, t.special(t.string)], color: 'var(--ok-text)' },
    { tag: [t.number, t.bool, t.null], color: 'var(--warning-text)' },
    { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--text-faint)', fontStyle: 'italic' },
    { tag: [t.propertyName, t.attributeName], color: 'var(--syntax-property)' },
    { tag: [t.typeName, t.className, t.namespace], color: 'var(--syntax-type)' },
    { tag: [t.function(t.variableName), t.definition(t.variableName)], color: 'var(--syntax-function)' },
    { tag: [t.tagName], color: 'var(--danger-text)' },
    { tag: [t.heading], color: 'var(--text)', fontWeight: '600' },
    { tag: [t.strong], fontWeight: '600' },
    { tag: [t.emphasis], fontStyle: 'italic' },
    { tag: [t.link, t.url], color: 'var(--accent-active)', textDecoration: 'underline' },
    { tag: [t.meta], color: 'var(--text-muted)' },
    { tag: [t.invalid], color: 'var(--danger-text)' }
  ])
}

/** Build the editor theme on the tokens.
 *
 *  T-153 — `scrollerFont` is the `.cm-scroller` font-family; it defaults to the standard mono
 *  stack (today's look, and what the code viewer / diff view keep). RawEditor passes the user's
 *  "Editor font (raw)" selection here so prose can render in a proportional face; code-shaped
 *  regions are pinned back to mono independently (cm-mono-pin.ts). */
export function buildEditorTheme(scrollerFont?: string): Extension {
  const font = scrollerFont ?? 'var(--font-mono)'

  const theme = EditorView.theme(
    {
      '&': {
        color: 'var(--text)',
        backgroundColor: 'var(--panel-raised)',
        height: '100%',
        fontSize: '13px'
      },
      '.cm-scroller': {
        fontFamily: font,
        lineHeight: '1.55',
        overflow: 'auto',
        // T-138 — reserve the scrollbar gutter so the source view never reflows horizontally
        // when the vertical scrollbar appears/disappears. Matches the CSS-module scroll areas.
        scrollbarGutter: 'stable'
      },
      '.cm-content': {
        caretColor: 'var(--accent-active)',
        padding: '8px 0'
      },
      '&.cm-focused': { outline: 'none' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent-active)' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        { backgroundColor: 'var(--selection)' },
      // T-180 exception: one-off internal CM decoration tints, not duplicated elsewhere in the
      // codebase (unlike the searchMatch tints below, which mirror EditorPane.module.css and are
      // now tokenized) — mixed here from the accent rather than minting single-use tokens.
      '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--accent) 7%, transparent)' },
      '.cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)' },
      '.cm-gutters': {
        backgroundColor: 'var(--panel)',
        color: 'var(--text-faint)',
        border: 'none',
        borderRight: '1px solid var(--border)'
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 8px 0 12px',
        minWidth: '2.5ch'
      },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--panel)',
        border: '1px solid var(--border)',
        color: 'var(--text-muted)'
      },
      // T-180 exception: same rationale as .cm-activeLine above (one-off, unduplicated tint).
      '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: 'color-mix(in srgb, var(--accent) 20%, transparent)',
        outline: '1px solid var(--accent)'
      },
      // ── E-001 (T-012): the @codemirror/search panel + match highlights, themed to tokens ──
      '.cm-panels': {
        backgroundColor: 'var(--panel)',
        color: 'var(--text)',
        borderBottom: '1px solid var(--border)'
      },
      '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
      '.cm-search': {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 8px'
      },
      '.cm-search label': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        fontSize: '12px',
        color: 'var(--text-muted)'
      },
      '.cm-textfield': {
        backgroundColor: 'var(--panel-raised)',
        color: 'var(--text)',
        border: '1px solid var(--border-strong)',
        borderRadius: '4px',
        padding: '3px 6px',
        // T-153 — the search field stays mono even when the prose scroller is proportional.
        fontFamily: 'var(--font-mono)',
        fontSize: '12px'
      },
      '.cm-textfield:focus': {
        outline: 'none',
        borderColor: 'var(--accent)'
      },
      '.cm-button': {
        backgroundColor: 'var(--panel-raised)',
        backgroundImage: 'none',
        color: 'var(--text)',
        border: '1px solid var(--border-strong)',
        borderRadius: '4px',
        padding: '3px 8px',
        fontSize: '12px',
        cursor: 'pointer'
      },
      '.cm-button:hover': { backgroundColor: 'var(--panel)' },
      '.cm-panel.cm-search [name="close"]': {
        color: 'var(--text-muted)',
        cursor: 'pointer'
      },
      '.cm-searchMatch': {
        backgroundColor: 'var(--warning-tint-strong)',
        borderRadius: '2px'
      },
      '.cm-searchMatch-selected': {
        backgroundColor: 'var(--accent-tint-strong)'
      },
      // ── T-054: `[[wikilink]]` styling parity — same link token as the syntax link tag below,
      // so a wikilink LOOKS like a link in raw mode too (decoration added by wikilinkHighlighter).
      '.cm-wikilink': { color: 'var(--accent-active)' }
    }
  )

  return [theme, followThemeBase(), syntaxHighlighting(buildHighlightStyle())]
}

// ── T-054: wikilink decoration (raw mode) ──────────────────────────────────────
// Visual only — mark every `[[target]]` / `[[target|alias]]` run with `.cm-wikilink` so it reads
// as a link (styled via the token rule in the theme above). No navigation, no serialization
// impact; the underlying text is untouched. Mirrors the rendered-mode ProseMirror decoration.
const WIKILINK_RE = /\[\[[^[\]\n]+\]\]/g
const wikilinkMark = Decoration.mark({ class: 'cm-wikilink' })
const wikilinkMatcher = new MatchDecorator({ regexp: WIKILINK_RE, decoration: wikilinkMark })

export const wikilinkHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = wikilinkMatcher.createDeco(view)
    }
    update(update: ViewUpdate): void {
      this.decorations = wikilinkMatcher.updateDeco(update, this.decorations)
    }
  },
  { decorations: (v) => v.decorations }
)
