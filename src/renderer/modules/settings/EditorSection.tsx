// Pomade — Settings ▸ Editor: how markdown documents open and are edited, the raw editor's font, and
// where files added to documents are saved (E-060, AssetsPlaceRows).

import { EDITOR_FONTS } from '../../font-catalog'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { AssetsPlaceRows } from './AssetsPlaceRows'
import styles from './SettingsModal.module.css'

export function EditorSection(): React.JSX.Element {
  const markdownDefaultMode = useAppSettingsStore((s) => s.markdownDefaultMode)
  const setMarkdownDefaultMode = useAppSettingsStore((s) => s.setMarkdownDefaultMode)
  const markdownFormatting = useAppSettingsStore((s) => s.markdownFormatting)
  const setMarkdownFormatting = useAppSettingsStore((s) => s.setMarkdownFormatting)
  const emDashReplace = useAppSettingsStore((s) => s.emDashReplace)
  const setEmDashReplace = useAppSettingsStore((s) => s.setEmDashReplace)
  const editorRawFont = useAppSettingsStore((s) => s.editorRawFont)
  const setEditorRawFont = useAppSettingsStore((s) => s.setEditorRawFont)

  return (
    <div data-testid="settings-editor">
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>New markdown opens as</span>
          <span className={styles.hint}>
            Rich opens a .md file in the view “Editing markdown” picks — Live or Rendered. Raw
            opens its source.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-md-default-mode"
          value={markdownDefaultMode}
          onChange={(e) =>
            void setMarkdownDefaultMode(e.target.value === 'raw' ? 'raw' : 'rendered')
          }
        >
          <option value="rendered">Rich</option>
          <option value="raw">Raw</option>
        </select>
      </div>
      {/* E-024 — which rich view markdown gets: Keep = Live (only your typed bytes change
          the file), Adjust = Rendered (saving an edited doc rewrites the body in Pomade's
          canonical style). Read at open/toggle time — never re-renders open docs. */}
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Editing markdown</span>
          <span className={styles.hint}>
            Keep formatting: the rich view is Live — the file changes only where you type.
            Adjust formatting: the rich view is Rendered — saving an edited doc rewrites its
            body in Pomade’s canonical style. Open docs keep their current view either way.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-md-formatting"
          value={markdownFormatting}
          onChange={(e) => void setMarkdownFormatting(e.target.value === 'adjust' ? 'adjust' : 'keep')}
        >
          <option value="keep">Keep formatting</option>
          <option value="adjust">Adjust formatting</option>
        </select>
      </div>
      {/* T-153 — the raw editor's PROSE font. Code-shaped regions (code blocks, inline code,
          tables, frontmatter) always stay mono, whichever font is picked. */}
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Editor font (raw)</span>
          <span className={styles.hint}>
            Font for the raw source editor. Code blocks, inline code, tables and frontmatter stay
            monospace whatever you pick, so pick a proportional face to read prose comfortably.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-editor-raw-font"
          value={editorRawFont}
          onChange={(e) => void setEditorRawFont(e.target.value)}
        >
          {EDITOR_FONTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      {/* T-152 — app-level `--` + boundary → em-dash (—) while typing, in every editable
          markdown view (raw / live / rendered), prose contexts only. */}
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          data-testid="setting-em-dash-replace"
          checked={emDashReplace}
          onChange={(e) => void setEmDashReplace(e.target.checked)}
        />
        <span>Replace -- with — while typing</span>
      </label>
      <p className={styles.hint}>
        When on (default), typing <code>--</code> followed by a space, Tab, or Enter turns it into
        an em-dash (—) in markdown docs. Never inside code blocks, inline code, or frontmatter.
      </p>
      <AssetsPlaceRows />
    </div>
  )
}
