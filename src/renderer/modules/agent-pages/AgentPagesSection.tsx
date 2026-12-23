// Pomade — T-421: Settings > Agents' pages: the private network's sites agents may open, and the sign-ins the
// user kept for them. Both are main's lists (docs/contracts/agent-pages.md), read when the section opens;
// every change is made there first and shown as it answers.

import { useCallback, useEffect, useState } from 'react'

import type { AgentPageResult, AgentPrivateSitesResult, AgentSignIn } from '@shared/agent-pages'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Tooltip } from '../../components/Tooltip'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import settings from '../settings/SettingsModal.module.css'
import { signedInWords } from './page-words'
import styles from './AgentPagesSection.module.css'

export function AgentPagesSection(): React.JSX.Element {
  return (
    <div data-testid="agent-pages-settings">
      <PrivateSites />
      <KeptSignIns />
    </div>
  )
}

function PrivateSites(): React.JSX.Element {
  const [sites, setSites] = useState<string[] | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    window.pomade.agentPages.privateSites().then(
      (list) => live && setSites(list),
      (err: unknown) => live && setError(cleanIpcError(err))
    )
    return () => {
      live = false
    }
  }, [])

  const change = async (call: Promise<AgentPrivateSitesResult>): Promise<boolean> => {
    try {
      const answer = await call
      setError(answer.ok ? null : answer.text)
      if (answer.ok) setSites(answer.sites)
      return answer.ok
    } catch (err) {
      setError(cleanIpcError(err))
      return false
    }
  }
  const add = async (): Promise<void> => {
    const name = draft.trim()
    if (name && (await change(window.pomade.agentPages.addPrivateSite(name)))) setDraft('')
  }

  return (
    <section aria-label="Private addresses">
      <p className={`${settings.sectionTitle} ${styles.title}`}>Private addresses</p>
      <p className={styles.hint}>
        Agents open public websites and pages they start themselves on this Mac. To let them open a site on your home or office
        network, add its name here.
      </p>
      {sites?.length === 0 && (
        <p className={styles.hint} data-testid="private-sites-empty">
          No private addresses.
        </p>
      )}
      {sites !== null && sites.length > 0 && (
        <ul className={`${settings.ignoreList} ${styles.list}`} data-testid="private-sites-list">
          {sites.map((site) => (
            <li key={site} className={`${settings.ignoreRow} ${styles.row}`} data-testid={`private-site-${site}`}>
              <span className={`${settings.ignoreName} ${styles.name}`}>{site}</span>
              <span className={styles.note}>{site.startsWith('.') ? 'and every name that ends with it' : ''}</span>
              <Tooltip lines={[`Remove ${site}`]}>
                <button
                  type="button"
                  className={settings.iconRemove}
                  aria-label={`Remove ${site}`}
                  data-testid={`private-site-remove-${site}`}
                  onClick={() => void change(window.pomade.agentPages.removePrivateSite(site))}
                >
                  ×
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      <div className={settings.addRow}>
        <input
          className={settings.textInput}
          value={draft}
          placeholder="name, e.g. wiki.home.example"
          aria-label="Private address"
          aria-invalid={error !== null}
          data-testid="private-site-input"
          onChange={(e) => {
            setDraft(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add()
          }}
        />
        <button type="button" className={settings.btn} data-testid="private-site-add" onClick={() => void add()}>
          Add
        </button>
      </div>
      {error !== null && (
        <p className={styles.error} role="alert" data-testid="private-site-error">
          {error}
        </p>
      )}
    </section>
  )
}

function KeptSignIns(): React.JSX.Element {
  const [signIns, setSignIns] = useState<AgentSignIn[] | null>(null)
  const [removingAll, setRemovingAll] = useState(false)
  const toast = useToast()

  const read = useCallback(async (): Promise<void> => {
    try {
      setSignIns(await window.pomade.agentPages.signIns())
    } catch (err) {
      toast(cleanIpcError(err), 'error')
    }
  }, [toast])
  useEffect(() => void read(), [read])

  const change = async (call: Promise<AgentPageResult>): Promise<void> => {
    try {
      const answer = await call
      if (!answer.ok) toast(answer.text, 'error')
      else if (answer.warning) toast(answer.warning, 'error')
    } catch (err) {
      toast(cleanIpcError(err), 'error')
    }
    await read()
  }

  const now = new Date()
  return (
    <section className={settings.group} aria-label="Kept sign-ins">
      <p className={`${settings.sectionTitle} ${styles.title}`}>Kept sign-ins</p>
      <p className={styles.hint}>
        Sites where you signed in on an agent’s page and kept it. Only agents use these, on this Mac. Your own browser tabs have
        their own sign-ins.
      </p>
      {signIns?.length === 0 && (
        <p className={styles.hint} data-testid="sign-ins-empty">
          No kept sign-ins.
        </p>
      )}
      {signIns !== null && signIns.length > 0 && (
        <>
          <ul className={`${settings.ignoreList} ${styles.list}`} data-testid="sign-ins-list">
            {signIns.map(({ id, site, savedAt, automatic }) => (
              <li key={id} className={`${settings.ignoreRow} ${styles.row} ${styles.signIn}`} data-testid={`sign-in-${site}`}>
                <span className={`${settings.ignoreName} ${styles.name}`}>{site}</span>
                <span className={styles.note}>{signedInWords(savedAt, now)}</span>
                <select
                  className={settings.select}
                  aria-label={`${site}: next time`}
                  data-testid={`sign-in-rule-${site}`}
                  value={automatic ? 'automatic' : 'ask'}
                  onChange={(e) => void change(window.pomade.agentPages.setSignInRule(site, id, e.target.value === 'automatic'))}
                >
                  <option value="automatic">Use it without asking</option>
                  <option value="ask">Ask me each time</option>
                </select>
                <Tooltip lines={[`Remove, and sign agents out of ${site}`]}>
                  <button
                    type="button"
                    className={settings.iconRemove}
                    aria-label={`Remove, and sign agents out of ${site}`}
                    data-testid={`sign-in-remove-${site}`}
                    onClick={() => void change(window.pomade.agentPages.removeSignIn(site))}
                  >
                    ×
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
          <button type="button" className={settings.btn} data-testid="sign-ins-remove-all" onClick={() => setRemovingAll(true)}>
            Remove all
          </button>
        </>
      )}
      {removingAll && (
        <ConfirmDialog
          title="Remove all kept sign-ins?"
          message="Agents are signed out of every site in this list. Your own browser tabs stay signed in. This can’t be undone."
          confirmLabel="Remove all"
          takesFocus
          onConfirm={() => void change(window.pomade.agentPages.removeAllSignIns())}
          onClose={() => setRemovingAll(false)}
        />
      )}
    </section>
  )
}
