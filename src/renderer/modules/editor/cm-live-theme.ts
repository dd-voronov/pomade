// Pomade E-024 — the LIVE view's CodeMirror theme, on the tokens.css
// variables (same single-source-of-truth discipline as cm-theme.ts). The live view must
// READ like the Milkdown rendered view — prose font, 82ch measure, the same heading
// scale / code chip / quote border — while remaining a plain text editor underneath.
//
// Layout note: unlike the raw editor (whose CodeMirror owns its scroller), the live view
// grows to its natural height and scrolls in an OUTER container (.liveScroll), exactly the
// architecture the rendered view uses — that is what lets the properties panel share one
// scroll with the body (E-013 Obsidian-style).

import { EditorView } from '@codemirror/view'
import { syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'

import { buildHighlightStyle, followThemeBase, searchRules } from './cm-theme'

/** Build the live-view theme on the tokens. */
export function buildLiveTheme(): Extension {
  const theme = EditorView.theme(
    {
      '&': {
        color: 'var(--text)',
        backgroundColor: 'var(--panel-raised)',
        // Natural height — the outer .liveScroll owns scrolling (rendered-view parity).
        height: 'auto',
        fontSize: '14px'
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-ui)',
        lineHeight: '1.65',
        overflow: 'visible'
      },
      '.cm-content': {
        caretColor: 'var(--accent-active)',
        padding: 'var(--space-5) var(--space-6)',
        maxWidth: '82ch',
        margin: '0 auto'
      },
      '&.cm-focused': { outline: 'none' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent-active)' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        { backgroundColor: 'var(--selection)' },

      // ── Headings (Milkdown scale parity) ──
      '.cm-live-heading': { fontWeight: '600', lineHeight: '1.3' },
      '.cm-live-h1': {
        fontSize: '1.7em',
        paddingBottom: '0.2em',
        borderBottom: '1px solid var(--border)'
      },
      '.cm-live-h2': { fontSize: '1.4em' },
      '.cm-live-h3': { fontSize: '1.15em' },
      '.cm-live-h4, .cm-live-h5, .cm-live-h6': { fontSize: '1em' },

      // ── Inline constructs ──
      '.cm-live-strong': { fontWeight: '600' },
      '.cm-live-em': { fontStyle: 'italic' },
      '.cm-live-strike': { textDecoration: 'line-through' },
      '.cm-live-highlight': { backgroundColor: 'var(--warning-soft)', borderRadius: '2px' },
      '.cm-live-code': {
        fontFamily: 'var(--font-mono)',
        fontSize: '0.9em',
        backgroundColor: 'var(--panel)',
        padding: '1px var(--space-1)',
        borderRadius: 'var(--radius-sm)'
      },
      '.cm-live-dim': { color: 'var(--text-faint)' },

      // ── Blocks ──
      '.cm-live-codeblock': {
        fontFamily: 'var(--font-mono)',
        fontSize: '0.9em',
        backgroundColor: 'var(--panel)'
      },
      '.cm-live-fence': { color: 'var(--text-faint)' },
      '.cm-live-table': {
        fontFamily: 'var(--font-mono)',
        fontSize: '0.85em',
        backgroundColor: 'var(--panel)'
      },
      '.cm-live-quote': {
        borderLeft: '3px solid var(--accent)',
        paddingLeft: 'var(--space-3)',
        color: 'var(--text-muted)'
      },

      // ── Atomic objects ──
      '.cm-live-hr': {
        display: 'inline-block',
        width: '100%',
        verticalAlign: 'middle',
        borderTop: '1px solid var(--border)'
      },
      '.cm-live-bullet': { color: 'var(--accent-active)' },
      '.cm-live-list-mark': { color: 'var(--accent-active)' },
      '.cm-live-checkbox': {
        margin: '0 0.45em 0 0',
        verticalAlign: 'text-top',
        width: '1em',
        height: '1em',
        cursor: 'pointer',
        accentColor: 'var(--accent)'
      },

      // ── Links ──
      '.cm-live-link': { color: 'var(--accent-active)', cursor: 'pointer' },
      '.cm-wikilink': { color: 'var(--accent-active)' },

      // ── Find ──
      ...searchRules
    }
  )

  return [theme, followThemeBase(), syntaxHighlighting(buildHighlightStyle())]
}
