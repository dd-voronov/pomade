// Pomade — E-041: the repo view's In progress section, above History. One row per worktree and
// per branch main does not have — local rows first, then those only on a remote under a *Remote*
// label: yours, then the others — more than OTHER_REMOTE_LIMIT of those are one grouped row that
// expands into a search and the most recent matches. Each row shows its kind, commits ahead of / behind main, uncommitted changes in a worktree,
// a live agent, and its last activity; most recent first. A row opens its branch tab. With the
// agents app installed, a local row also names the agent session working on it (E-043); the link
// focuses the session's live tab, opens the page of the app that runs it, or resumes the session in a new
// tab (`modules/agents/user-session.ts`).
// E-053: a remote fetching every branch, with more than NARROW_OFFER_MIN main does not have, is
// offered to fetch only main and yours (or Keep all, remembered per repo); while it does, the
// Remote group's head says so and offers Fetch a branch… and Fetch all branches….

import { useEffect, useMemo, useRef } from 'react'

import { glossaryLines } from '@shared/git-glossary'
import { relativeTime } from '@shared/git-history'
import {
  NARROW_OFFER_MIN,
  OTHER_REMOTE_LIMIT,
  type BranchSession,
  type InProgressRow,
  type LiveAgent,
  type RemoteBranches,
  type RemoteFetch
} from '@shared/git-branches'
import type { RepoState } from '@shared/git-state'
import type { Id, BranchTab } from '@shared/types'
import { Tooltip } from '../../../components/Tooltip'
import { useToast } from '../../../hooks/useToast'
import { useWorkspaceStore, WORKSPACE_PROJECT } from '../../../stores/workspace-store'
import { useWorkspaceUiStore } from '../../../stores/workspace-ui-store'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { useAppsStore } from '../../../stores/apps-store'
import { useTabsStore } from '../../../stores/tabs-store'
import { openUserSession, shownTab } from '../../agents/user-session'
import { BranchGlyph, Chevron, RemoteGlyph, WorktreeGlyph } from '../icons'
import { openBranchTab } from '../open-git-tabs'
import { openInNewTabItem, useRowMenu } from '../row-menu'
import { sessionClick, type SessionClick } from './session-click'
import { useGitPanelStore } from '../panel/git-panel-store'
import { useGitOpsStore } from '../ops/git-ops-store'
import { useLastRunAt } from '../ops/git-runs-store'
import styles from '../panel/GitPanel.module.css'
import { backgroundFetch, useAgentsKey, useBranchesStore } from './branches-store'

/** `2,924`. */
export function countText(n: number): string {
  return n.toLocaleString('en-US')
}

export function rowName(row: InProgressRow): string {
  return row.branch ?? `${row.path?.slice(row.path.lastIndexOf('/') + 1) ?? 'worktree'} (detached)`
}

/** `3 ahead · 1 behind` against main. */
export function countsLabel(row: InProgressRow, main: string | null): string {
  if (!main) return `${row.ahead} commits`
  const parts = [`${row.ahead} ahead`]
  if (row.behind > 0) parts.push(`${row.behind} behind`)
  return parts.join(' · ')
}

/** The agents' ids, each once. */
export function agentNames(agents: readonly LiveAgent[]): string {
  return [...new Set(agents.map((a) => a.agentId))].join(', ')
}

function sessionLabel(s: BranchSession): string {
  return `${s.agentName} · ${s.name ?? 'unnamed session'}`
}

/** Open the session in its project; in the Workspace project when it has none or that project is gone
 *  (PLATFORM rule 9). What went wrong, or null. */
async function openSession(session: BranchSession): Promise<string | null> {
  const ws = useWorkspaceStore.getState()
  const project = (session.projectId ? ws.projectById(session.projectId) : undefined) ?? WORKSPACE_PROJECT
  try {
    const r = await openUserSession(project, { agentId: session.agentId, sessionId: session.id, cwd: session.cwd })
    return r.ok ? null : r.error.message
  } catch (err) {
    return cleanIpcError(err)
  }
}

function SessionLink({ session, click }: { session: BranchSession; click: SessionClick }): React.JSX.Element {
  const toast = useToast()
  const live = session.live !== 'closed'
  const open = (): void => {
    void openSession(session).then((problem) => {
      if (problem) toast(`Could not open the session: ${problem}`, 'error')
    })
  }
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  return (
    <button
      type="button"
      className={styles.progressSession}
      data-testid="git-progress-session"
      data-live={live || undefined}
      aria-label={[click.verb, sessionLabel(session)].filter(Boolean).join(' ')}
      onClick={(e) => {
        stop(e)
        open()
      }}
      onKeyDown={stop}
    >
      <span className={styles.progressSessionAgent}>{session.agentName}</span>
      <span className={styles.progressSessionSep}>·</span>
      {session.name ? (
        <span className={styles.progressSessionName}>{session.name}</span>
      ) : (
        <span className={`${styles.progressSessionName} ${styles.progressSessionUnnamed}`}>unnamed session</span>
      )}
    </button>
  )
}

/** `click`: what a click on the row's session does. */
function rowTip(row: InProgressRow, main: string | null, click: SessionClick | null): string[] {
  const kind =
    row.kind === 'worktree'
      ? `Worktree at ${row.path}`
      : row.kind === 'remote'
        ? `Only on the remote — ${row.branch}`
        : row.current
          ? 'A branch — this checkout is on it'
          : 'A branch on this Mac'
  const lines = [kind, `${row.ahead} ${row.ahead === 1 ? 'commit' : 'commits'} ${main ?? 'main'} doesn’t have${row.behind > 0 ? `; ${row.behind} on ${main ?? 'main'} it doesn’t have` : ''}`]
  if (row.uncommitted > 0) lines.push(`${row.uncommitted} uncommitted ${row.uncommitted === 1 ? 'change' : 'changes'} in the worktree`)
  if (row.agents.length > 0) lines.push(`An agent is working here: ${agentNames(row.agents)}`)
  if (row.session && click) lines.push(`Agent session: ${sessionLabel(row.session)} — ${click.how}`)
  if (row.landed) lines.push('Its work is in main — it can be removed')
  return lines
}

function Row({
  row,
  main,
  now,
  repo,
  projectId,
  selected
}: {
  row: InProgressRow
  main: string | null
  now: number
  repo: RepoState
  projectId: Id
  selected: boolean
}): React.JSX.Element {
  const name = rowName(row)
  const ref = row.branch
  const { session } = row
  const inTab = useTabsStore(() => session !== null && shownTab(session.agentId, session.id) !== undefined)
  const apps = useAppsStore((s) => s.apps)
  const click = session && sessionClick(session, inTab, apps)
  const open = (preview: boolean): void => {
    if (ref) openBranchTab(projectId, repo.root, ref, { preview })
  }
  const rowMenu = useRowMenu(() => (ref ? [openInNewTabItem(() => open(false))] : []))
  const Icon = row.kind === 'worktree' ? WorktreeGlyph : row.kind === 'remote' ? RemoteGlyph : BranchGlyph
  return (
    <Tooltip lines={rowTip(row, main, click)}>
      <div
        role="button"
        tabIndex={0}
        className={`${styles.commitRow} ${styles.progressRow} ${selected ? styles.commitSelected : ''}`}
        data-testid={`git-progress-${name}`}
        data-kind={row.kind}
        data-ahead={row.ahead}
        data-behind={row.behind}
        data-live={row.agents.length > 0 || undefined}
        data-session={row.session ? row.session.id : undefined}
        data-landed={row.landed || undefined}
        data-selected={selected || undefined}
        aria-disabled={!ref || undefined}
        onClick={() => open(true)}
        onContextMenu={ref ? rowMenu.onContextMenu : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter') open(false)
        }}
      >
        {rowMenu.menu}
        <span className={styles.progressIcon} data-kind={row.kind}>
          <Icon />
        </span>
        <span className={styles.commitText}>
          <span className={styles.progressName}>
            <span className={styles.progressBranch}>{name}</span>
            {row.agents.length > 0 && (
              <span className={styles.progressLive} data-testid={`git-progress-live-${name}`}>
                agent
              </span>
            )}
          </span>
          <span className={styles.commitMeta}>
            {row.kind === 'branch' && row.current ? 'checked out · ' : ''}
            <span data-testid={`git-progress-counts-${name}`}>{countsLabel(row, main)}</span>
            {row.uncommitted > 0 && ` · ${row.uncommitted} uncommitted`}
            {' · '}
            {relativeTime(row.activity, now)}
          </span>
          {session && click && <SessionLink session={session} click={click} />}
        </span>
      </div>
    </Tooltip>
  )
}

/** The other remote branches as one row; expanded, a search and the most recent matches. */
function OthersGroup({
  repoRoot,
  summary,
  query,
  rows,
  renderRow
}: {
  repoRoot: string
  summary: RemoteBranches
  /** Expanded: the search as typed; null = collapsed. */
  query: string | null
  rows: readonly InProgressRow[]
  renderRow: (row: InProgressRow) => React.JSX.Element
}): React.JSX.Element {
  const setOthers = useBranchesStore((s) => s.setOthers)
  const input = useRef<HTMLInputElement>(null)
  const open = query !== null
  const label = `${countText(summary.others)} other remote ${summary.others === 1 ? 'branch' : 'branches'}`
  // The list shown is for the query main last answered; while a newer one is on its way it stays.
  // Matches without rows: the expanded list is not read yet.
  const more = rows.length > 0 ? summary.matched - rows.length : 0
  return (
    <>
      <Tooltip
        lines={[
          `Remote branches ${open ? 'listed below' : 'in one row'} — ${countText(summary.others)} that aren’t yours`,
          'Yours: its newest commit’s author or committer is your git email (user.email)',
          open ? 'Click to fold them into one row' : `Click to search them and list the ${OTHER_REMOTE_LIMIT} most recent`,
          ...glossaryLines('remote').map((text) => ({ text, muted: true as const }))
        ]}
      >
        <button
          type="button"
          className={`${styles.commitRow} ${styles.othersRow}`}
          aria-expanded={open}
          data-testid="git-progress-others"
          data-count={summary.others}
          onClick={() => {
            setOthers(repoRoot, open ? undefined : { query: '' })
            if (!open) requestAnimationFrame(() => input.current?.focus())
          }}
        >
          <span className={`${styles.chevron} ${open ? styles.chevronOpen : ''}`}>
            <Chevron />
          </span>
          <span className={styles.othersLabel}>{label}</span>
        </button>
      </Tooltip>
      {open && (
        <>
          <div className={styles.othersSearchRow}>
            <input
              ref={input}
              className={styles.othersSearch}
              data-testid="git-progress-others-search"
              type="text"
              spellCheck={false}
              autoComplete="off"
              placeholder="Search other remote branches…"
              aria-label="Search other remote branches"
              value={query}
              onChange={(e) => setOthers(repoRoot, { query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query !== '') {
                  e.stopPropagation()
                  setOthers(repoRoot, { query: '' })
                }
              }}
            />
          </div>
          {rows.map(renderRow)}
          {summary.matched === 0 ? (
            <div className={styles.note} data-testid="git-progress-others-none">
              No other remote branch matches “{summary.query}”.
            </div>
          ) : (
            more > 0 && (
              <div className={styles.note} data-testid="git-progress-others-more">
                and {countText(more)} more — search to narrow
              </div>
            )
          )}
        </>
      )}
    </>
  )
}

/** "Fetch only main and yours?" — above the Remote group's rows. */
function FetchOffer({ repo, fetch }: { repo: RepoState; fetch: RemoteFetch }): React.JSX.Element {
  const openDialog = useGitOpsStore((s) => s.openDialog)
  const keepAll = useWorkspaceUiStore((s) => s.keepAllBranchesIn)
  return (
    <div className={styles.fetchOffer} data-testid="git-fetch-offer">
      <span className={styles.fetchOfferText} data-testid="git-fetch-offer-text">
        This repository has {countText(fetch.branches)} remote branches. Fetch only main and yours?
      </span>
      <div className={styles.opBarActions}>
        <Tooltip
          lines={[
            `${fetch.remote} fetches only main, your branches and the ones your local branches follow — the others go from here`,
            'Shows what stays and what goes first',
            ...glossaryLines('fetch').map((text) => ({ text, muted: true as const }))
          ]}
        >
          <button
            type="button"
            className={styles.opBarBtn}
            data-variant="primary"
            data-testid="git-fetch-offer-narrow"
            onClick={() => openDialog(repo.root, repo.name, { op: 'fetch-main-and-yours' })}
          >
            Fetch only main and yours
          </button>
        </Tooltip>
        <Tooltip lines={[`Keep fetching every branch of ${fetch.remote} — this question doesn’t come back for this repository`]}>
          <button type="button" className={styles.opBarBtn} data-testid="git-fetch-offer-keep" onClick={() => keepAll(repo.root)}>
            Keep all
          </button>
        </Tooltip>
      </div>
    </div>
  )
}

/** While the remote fetches only main and yours: says so, and offers one more branch by name or
 *  every branch again. */
function NarrowedLine({ repo, fetch }: { repo: RepoState; fetch: RemoteFetch }): React.JSX.Element {
  const openDialog = useGitOpsStore((s) => s.openDialog)
  const muted = glossaryLines('fetch').map((text) => ({ text, muted: true as const }))
  return (
    <div className={styles.remoteScopeLine}>
      <Tooltip lines={[`${fetch.remote} fetches only main, your branches and the ones your local branches follow`, 'Its other branches are not downloaded']}>
        <span className={styles.remoteScopeLabel} data-testid="git-progress-remote-scope">
          Fetching main and yours
        </span>
      </Tooltip>
      <div className={styles.remoteScopeActions}>
      <Tooltip lines={[`Fetch one more branch of ${fetch.remote} by its name — it comes with main and yours from now on`, ...muted]}>
        <button
          type="button"
          className={styles.inlineLink}
          data-testid="git-fetch-branch"
          onClick={() => openDialog(repo.root, repo.name, { op: 'fetch-branch', name: '' })}
        >
          Fetch a branch…
        </button>
      </Tooltip>
      <Tooltip lines={[`Fetch every branch of ${fetch.remote} again — shows what it will do first`, ...muted]}>
        <button
          type="button"
          className={styles.inlineLink}
          data-testid="git-fetch-all-branches"
          onClick={() => openDialog(repo.root, repo.name, { op: 'fetch-all-branches' })}
        >
          Fetch all branches…
        </button>
      </Tooltip>
      </div>
    </div>
  )
}

export function InProgressSection({
  repo,
  visible,
  projectId,
  now
}: {
  repo: RepoState
  visible: boolean
  projectId: Id
  now: number
}): React.JSX.Element | null {
  const list = useBranchesStore((s) => s.lists[repo.root])
  const load = useBranchesStore((s) => s.load)
  const collapsed = useGitPanelStore((s) => s.toggles[repo.root]?.progressCollapsed === true)
  const others = useBranchesStore((s) => s.others[repo.root])
  const keptAll = useWorkspaceUiStore((s) => s.keepAllBranches.includes(repo.root))
  const setToggle = useGitPanelStore((s) => s.setToggle)
  const activeBranch = useTabsStore((s) => {
    const id = s.activeTabByProject[projectId]
    const t = id ? s.tabsByProject[projectId]?.find((x) => x.id === id) : undefined
    return t && t.kind === 'branch' && (t as BranchTab).repo === repo.root ? (t as BranchTab).branch : null
  })

  // Reload whenever the repo's state moves (a commit, a branch made in a terminal, a fetch),
  // after a `pomade-git` run, and whenever an agent starts or ends.
  const agentsKey = useAgentsKey()
  const lastRunAt = useLastRunAt(repo.root)
  useEffect(() => {
    if (!visible || !repo.hasCommits) return
    const t = setTimeout(() => load(repo.root), 150)
    return () => clearTimeout(t)
  }, [visible, repo, load, agentsKey, lastRunAt, others])

  // Opening the repo view fetches in the background (throttled), so others' branches show.
  useEffect(() => {
    if (visible && repo.remoteUrl !== null) void backgroundFetch(repo.root)
  }, [visible, repo.root, repo.remoteUrl])

  const data = list?.data
  const rows = useMemo(() => data?.rows ?? [], [data])
  const local = useMemo(() => rows.filter((r) => r.kind !== 'remote'), [rows])
  const yours = useMemo(() => rows.filter((r) => r.kind === 'remote' && r.yours), [rows])
  const theirs = useMemo(() => rows.filter((r) => r.kind === 'remote' && !r.yours), [rows])
  if (!repo.hasCommits) return null
  const main = list?.data?.main ?? null
  const summary = data?.remote ?? null
  const total = local.length + (summary?.total ?? 0)
  const fetch = data?.fetch ?? null
  const narrowed = fetch?.mode === 'narrowed'
  const offer = fetch !== null && fetch.mode === 'all' && fetch.branches > NARROW_OFFER_MIN && !keptAll
  const remoteRow = (r: InProgressRow): React.JSX.Element => (
    <Row key={`remote:${r.branch}`} row={r} main={main} now={now} repo={repo} projectId={projectId} selected={r.branch === activeBranch} />
  )

  return (
    <section className={styles.section} data-testid="git-progress">
      <div className={styles.sectionHead}>
        <Tooltip lines={glossaryLines('in-progress')}>
          <button
            type="button"
            className={styles.sectionToggle}
            aria-expanded={!collapsed}
            data-testid="git-progress-toggle"
            onClick={() => setToggle(repo.root, { progressCollapsed: !collapsed })}
          >
            <span className={`${styles.chevron} ${collapsed ? '' : styles.chevronOpen}`}>
              <Chevron />
            </span>
            <span className={styles.sectionTitle}>In progress</span>
            <span className={styles.sectionCount} data-testid="git-progress-count">
              {countText(total)}
            </span>
          </button>
        </Tooltip>
      </div>
      {!collapsed &&
        (list?.error && !list.data ? (
          <div className={`${styles.note} ${styles.noteError}`} data-testid="git-progress-error">
            Could not read the branches: {list.error}
          </div>
        ) : !list?.data ? (
          <div className={styles.note}>Loading…</div>
        ) : total === 0 && !narrowed ? (
          <div className={styles.note} data-testid="git-progress-empty">
            Nothing in progress — every branch is in {main ?? 'main'}.
          </div>
        ) : (
          <div className={styles.history} data-testid="git-progress-list">
            {local.map((r) => (
              <Row key={`${r.kind}:${r.path ?? r.branch}`} row={r} main={main} now={now} repo={repo} projectId={projectId} selected={!!r.branch && r.branch === activeBranch} />
            ))}
            {summary && (summary.total > 0 || narrowed) && (
              <div className={styles.groupHead} data-testid="git-progress-remote">
                <span>Remote</span>
                <span className={styles.groupCount} data-testid="git-progress-remote-count">
                  {countText(summary.total)}
                </span>
              </div>
            )}
            {narrowed && fetch && <NarrowedLine repo={repo} fetch={fetch} />}
            {offer && fetch && <FetchOffer repo={repo} fetch={fetch} />}
            {yours.map(remoteRow)}
            {summary?.grouped ? (
              <OthersGroup repoRoot={repo.root} summary={summary} query={others ? others.query : null} rows={theirs} renderRow={remoteRow} />
            ) : (
              theirs.map(remoteRow)
            )}
          </div>
        ))}
    </section>
  )
}
