// Pomade — T-387, T-388 (E-057): the session the comments go to: a button that names it, and the picker with
// "New session" and its agent, the project's open agent tabs with their state, and its other sessions with
// a search. Everything comes as props.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentTabInfo, AgentTabState, SessionStatus } from 'pomade-kit/protocol'

import type { SessionChoice } from '@shared/doc-comments'
import { relativeTime } from '@shared/git-history'
import type { ProjectSession } from '@shared/project-sessions'
import { Popover } from '../../components/Popover'
import { Tooltip } from '../../components/Tooltip'
import { useClampedPosition } from '../../hooks/use-clamped-position'
import styles from './comments.module.css'
import {
  FOUND_SESSIONS_MAX,
  findSessions,
  otherSessions,
  sessionChoice,
  sessionName,
  tabChoice,
  type SessionList,
  type Target
} from './session-choice'

export interface SessionPickerProps {
  /** The agents a new session can start with. */
  agents: readonly { id: string; resolved: boolean }[]
  /** The one that is filled in; null = the project has none, or they are not read yet. */
  agentId: string | null
  /** The project's open agent tabs. */
  tabs: readonly AgentTabInfo[]
  /** Those of every project: a session in one of them is not listed as one without a tab. */
  allTabs: readonly AgentTabInfo[]
  /** The project's sessions; null = not read yet. */
  sessions: SessionList | null
  target: Target
  onPick: (choice: SessionChoice) => void
  /** The picker opens: time to read the sessions again. */
  onOpen: () => void
}

const STATE_WORDS: Record<AgentTabState, string> = {
  idle: 'Idle',
  working: 'Working',
  'needs-you': 'Needs you',
  exited: 'Not running'
}

/** What a found session says when it is not an Active one. */
const STATUS_WORDS: Record<SessionStatus, string | null> = {
  active: null,
  'on-hold': 'On hold',
  finished: 'Finished',
  done: 'Done',
  'done-skip': 'Done'
}

const MENU_GAP = 4

function StateDot({ state }: { state: AgentTabState }): React.JSX.Element {
  return <span className={styles.dot} data-state={state} role="img" aria-label={STATE_WORDS[state]} />
}

/** The name on the button, its state, and what stands at its right. */
function nameOf(target: Target): { name: string; state: AgentTabState | null; agent: string } {
  if (target.kind === 'tab') return { name: target.tab.title, state: target.tab.state, agent: target.tab.agentId }
  if (target.kind === 'session') return { name: target.title, state: null, agent: target.agentId }
  return { name: target.agentId ? `New session · ${target.agentId}` : 'New session', state: null, agent: '' }
}

function Row({
  testId,
  name,
  detail,
  picked,
  state,
  disabled = false,
  onClick
}: {
  testId: string
  name: string
  detail: string
  picked: boolean
  state?: AgentTabState
  disabled?: boolean
  onClick: () => void
}): React.JSX.Element {
  const row = (
    <button
      type="button"
      className={styles.pickRow}
      data-testid={testId}
      data-state={state}
      aria-pressed={picked}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onClick()
      }}
    >
      {state && <StateDot state={state} />}
      <span className={styles.sessionName}>{name}</span>
      <span className={styles.agent}>{detail}</span>
    </button>
  )
  return disabled ? <Tooltip lines={['Not running: open its tab to resume it']}>{row}</Tooltip> : row
}

function Picker({ at, onClose, ...props }: SessionPickerProps & { at: DOMRect; onClose: () => void }): React.JSX.Element {
  const { agents, agentId, tabs, allTabs, sessions, target, onPick } = props
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  const rows = useMemo(() => {
    if (!sessions) return []
    return searching ? findSessions(sessions, query, allTabs) : otherSessions(sessions, allTabs)
  }, [sessions, allTabs, searching, query])
  // The box keeps its place while the rows of a search come and go.
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(
    at.left,
    at.bottom + MENU_GAP,
    `${sessions?.sessions.length}|${tabs.length}`,
    at.top - MENU_GAP
  )
  const [height, setHeight] = useState<number>()

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const pick = (choice: SessionChoice): void => {
    onPick(choice)
    onClose()
  }
  const now = Date.now()
  const detail = (s: ProjectSession): string =>
    [s.agentId, s.status && STATUS_WORDS[s.status], s.at > 0 && relativeTime(s.at, now)].filter(Boolean).join(' · ')

  return (
    <Popover
      onDismiss={onClose}
      style={{ left, top, minHeight: height }}
      ariaLabel="Sessions"
      testId="comments-session-menu"
      scrimTestId="comments-session-menu-scrim"
      panelClassName={styles.picker}
      panelRef={ref}
    >
      <div className={styles.pickNew} data-picked={target.kind === 'new' || undefined}>
        <button
          type="button"
          className={styles.pickNewName}
          data-testid="comments-new-session"
          aria-pressed={target.kind === 'new'}
          disabled={agentId === null}
          onClick={() => {
            if (agentId !== null) pick({ kind: 'new', agentId })
          }}
        >
          New session
        </button>
        {agentId !== null && (
          <select
            className={styles.agentSelect}
            aria-label="Agent of the new session"
            data-testid="comments-new-agent"
            value={agentId}
            onChange={(e) => pick({ kind: 'new', agentId: e.target.value })}
          >
            {!agents.some((a) => a.id === agentId) && <option value={agentId}>{agentId}</option>}
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.resolved ? a.id : `${a.id} (command not found)`}
              </option>
            ))}
          </select>
        )}
      </div>
      {tabs.length > 0 && (
        <>
          <div className={styles.pickSep} />
          <div className={styles.pickGroup}>Open tabs</div>
          {tabs.map((t) => (
            <Row
              key={t.tabId}
              testId={`comments-session-${t.tabId}`}
              name={t.title}
              detail={t.agentId}
              state={t.state}
              picked={target.kind === 'tab' && target.tab.tabId === t.tabId}
              disabled={t.state === 'exited'}
              onClick={() => pick(tabChoice(t))}
            />
          ))}
        </>
      )}
      <div className={styles.pickSep} />
      <div className={styles.pickGroup} data-testid="comments-others-title">
        {searching ? 'All sessions' : sessions?.from === 'history' ? 'Other sessions' : 'Other active sessions'}
      </div>
      <input
        className={`${styles.field} ${styles.pickSearch}`}
        placeholder="Search all sessions"
        aria-label="Search all sessions"
        data-testid="comments-session-search"
        value={query}
        onChange={(e) => {
          setHeight(ref.current?.offsetHeight)
          setQuery(e.target.value)
        }}
      />
      <div data-testid="comments-other-sessions">
        {rows.slice(0, FOUND_SESSIONS_MAX).map((s) => (
          <Row
            key={`${s.agentId} ${s.id}`}
            testId={`comments-other-${s.id}`}
            name={sessionName(s)}
            detail={detail(s)}
            picked={(target.kind === 'session' && target.id === s.id) || (target.kind === 'tab' && target.tab.sessionId === s.id)}
            onClick={() => pick(sessionChoice(s))}
          />
        ))}
        {rows.length > FOUND_SESSIONS_MAX && (
          <div className={styles.pickEmpty}>{rows.length - FOUND_SESSIONS_MAX} more. Type more words to find one.</div>
        )}
        {rows.length === 0 && (
          <div className={styles.pickEmpty} data-testid="comments-others-empty">
            {sessions === null ? 'Reading the sessions…' : searching ? 'No session found' : 'None'}
          </div>
        )}
      </div>
    </Popover>
  )
}

export function SessionPicker(props: SessionPickerProps): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<DOMRect | null>(null)
  const { name, state, agent } = nameOf(props.target)

  const toggle = (): void => {
    if (!at) props.onOpen()
    setAt(at ? null : (buttonRef.current?.getBoundingClientRect() ?? null))
  }

  return (
    <>
      <Tooltip lines={['Choose a session']}>
        <button
          ref={buttonRef}
          type="button"
          className={styles.session}
          data-testid="comments-session"
          aria-haspopup="dialog"
          aria-expanded={at !== null}
          onClick={toggle}
        >
          {state && <StateDot state={state} />}
          <span className={styles.sessionName}>{name}</span>
          <span className={styles.agent}>{agent ? `${agent} ▾` : '▾'}</span>
        </button>
      </Tooltip>
      {at && (
        <Picker
          {...props}
          at={at}
          onClose={() => {
            setAt(null)
            buttonRef.current?.focus()
          }}
        />
      )}
    </>
  )
}
