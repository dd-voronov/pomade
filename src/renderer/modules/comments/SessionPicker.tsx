// Pomade — T-387 (E-057): the session the comments go to: a button that names it, and the menu of the
// project's open agent tabs with their state. Takes the sessions as props.

import { useRef, useState } from 'react'
import type { AgentTabState } from 'pomade-kit/protocol'

import { ContextMenu, type MenuItem } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import styles from './comments.module.css'

/** A session that can be picked. */
export interface SessionOption {
  tabId: string
  title: string
  agentId: string
  state: AgentTabState
}

const STATE_WORDS: Record<AgentTabState, string> = {
  idle: 'Idle',
  working: 'Working',
  'needs-you': 'Needs you',
  exited: 'Not running'
}

const MENU_GAP = 4

function StateDot({ state }: { state: AgentTabState }): React.JSX.Element {
  return <span className={styles.dot} data-state={state} role="img" aria-label={STATE_WORDS[state]} />
}

export function SessionPicker({
  sessions,
  picked,
  onPick
}: {
  sessions: readonly SessionOption[]
  picked: SessionOption | null
  onPick: (tabId: string) => void
}): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; flipAt: number } | null>(null)

  if (sessions.length === 0) {
    return (
      <span className={styles.noSessions} data-testid="comments-no-sessions">
        No agent tab is open in this project. Start an agent first.
      </span>
    )
  }

  const toggle = (): void => {
    const r = buttonRef.current?.getBoundingClientRect()
    setMenu(menu || !r ? null : { x: r.left, y: r.bottom + MENU_GAP, flipAt: r.top - MENU_GAP })
  }

  const items: MenuItem[] = [
    { header: 'Open tabs' },
    ...sessions.map<MenuItem>((s) => ({
      label: <span className={styles.menuName}>{s.title}</span>,
      glyph: <StateDot state={s.state} />,
      trailing: <span className={styles.agent}>{s.agentId}</span>,
      testId: `comments-session-${s.tabId}`,
      data: { 'data-state': s.state },
      checked: picked?.tabId === s.tabId,
      radio: true,
      disabled: s.state === 'exited',
      tooltip: s.state === 'exited' ? ['Not running: open its tab to resume it'] : undefined,
      onSelect: () => onPick(s.tabId)
    }))
  ]

  return (
    <>
      <Tooltip lines={['Choose a session']}>
        <button
          ref={buttonRef}
          type="button"
          className={styles.session}
          data-testid="comments-session"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={toggle}
        >
          {picked && <StateDot state={picked.state} />}
          <span className={styles.sessionName} data-empty={picked ? undefined : ''}>
            {picked?.title ?? 'Choose a session'}
          </span>
          <span className={styles.agent}>{picked ? `${picked.agentId} ▾` : '▾'}</span>
        </button>
      </Tooltip>
      {menu && (
        <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} testId="comments-session-menu" ariaLabel="Sessions" />
      )}
    </>
  )
}
