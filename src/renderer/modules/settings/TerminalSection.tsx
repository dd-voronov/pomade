// Pomade — Settings ▸ Terminal: the font, Copy on select, and the commands in terminals Pomade did
// not start (E-028, CommandsPathRow).

import { TERMINAL_FONTS } from '../../font-catalog'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { CommandsPathRow } from './CommandsPathRow'
import styles from './SettingsModal.module.css'

export function TerminalSection(): React.JSX.Element {
  const terminalAutoCopy = useAppSettingsStore((s) => s.terminalAutoCopy)
  const setTerminalAutoCopy = useAppSettingsStore((s) => s.setTerminalAutoCopy)
  const terminalFont = useAppSettingsStore((s) => s.terminalFont)
  const setTerminalFont = useAppSettingsStore((s) => s.setTerminalFont)

  return (
    <div data-testid="settings-terminal">
      {/* T-153 — the xterm font for terminals AND agent panes (monospace options only). Bundled
          fonts render without being installed to the Mac; changing this restyles live sessions. */}
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Terminal font</span>
          <span className={styles.hint}>
            Font for terminals and agent panes. Bundled fonts (JetBrains Mono, IBM Plex Mono) show
            hyphens and en/em dashes distinctly and aren’t installed on your Mac.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-terminal-font"
          value={terminalFont}
          onChange={(e) => void setTerminalFont(e.target.value)}
        >
          {TERMINAL_FONTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
      </div>
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          data-testid="setting-terminal-auto-copy"
          checked={terminalAutoCopy}
          onChange={(e) => void setTerminalAutoCopy(e.target.checked)}
        />
        <span>Copy on select</span>
      </label>
      <p className={styles.hint}>
        When on (default), finishing a mouse selection in a terminal copies it straight to the
        clipboard and flashes a short confirmation. Cmd+C and the terminal’s right-click Copy
        work either way.
      </p>

      <CommandsPathRow />
    </div>
  )
}
