// Pomade — T-421: the row that says who has an agent's page, over its bar, with the one button that changes
// it. White: the agent; blue: the user; amber: the agent asks for the user's help.

import type { AgentPage } from '@shared/agent-pages'
import questions from '../browser/PageQuestions.module.css'
import { holderOf, type PageHolder } from './page-words'
import styles from './AgentPageView.module.css'

const TONE: Record<PageHolder, string> = {
  agent: styles.agent,
  finishing: styles.quiet,
  rest: styles.quiet,
  user: styles.user,
  help: styles.help,
  stopped: styles.quiet,
  none: styles.quiet
}

export function WhoRow({ page, onTake, onReturn }: { page: AgentPage | null; onTake: () => void; onReturn: () => void }): React.JSX.Element {
  const holder = holderOf(page)
  const open = page?.browser.state === 'open' ? page.browser : null
  return (
    <div className={`${styles.who} ${TONE[holder]}`} data-testid="agent-page-who" data-holder={holder}>
      <span className={styles.dot} aria-hidden="true" />
      <div className={styles.words} role="status">
        <Words holder={holder} site={open?.site ?? ''} did={open?.did} request={open?.request} />
      </div>
      {(holder === 'agent' || holder === 'rest' || holder === 'finishing') && (
        <button
          type="button"
          className={`${questions.barBtn} ${styles.button}`}
          data-testid="agent-page-take"
          disabled={holder === 'finishing'}
          onClick={onTake}
        >
          Take control
        </button>
      )}
      {holder === 'help' && (
        <button type="button" className={questions.barBtnPrimary} data-testid="agent-page-take" onClick={onTake}>
          Take control
        </button>
      )}
      {holder === 'user' && (
        <button type="button" className={questions.barBtnPrimary} data-testid="agent-page-return" onClick={onReturn}>
          Return control
        </button>
      )}
    </div>
  )
}

function Words({
  holder,
  site,
  did,
  request
}: {
  holder: PageHolder
  site: string
  did: string | undefined
  request: { reason: string; after: string } | undefined
}): React.JSX.Element {
  switch (holder) {
    case 'agent':
      return (
        <div className={styles.line}>
          <strong>The agent is using this page</strong>
          {did && <span title={did}>{did}</span>}
        </div>
      )
    case 'finishing':
      return <strong>The agent finishes its last step…</strong>
    case 'rest':
      return <strong>The agent is not using this page now</strong>
    case 'user':
      return (
        <>
          <strong>You have control.</strong> The agent waits and can’t see the page. Nothing you type is recorded.
        </>
      )
    case 'help':
      return (
        <>
          <strong>The agent needs your help on {site}</strong>
          {request && (
            <dl className={styles.request}>
              <dt>Why</dt>
              <dd>{request.reason}</dd>
              <dt>After that</dt>
              <dd>{request.after}</dd>
            </dl>
          )}
        </>
      )
    case 'stopped':
      return <strong>The agent’s page is stopped</strong>
    case 'none':
      return <strong>The agent has not opened a page yet</strong>
  }
}
