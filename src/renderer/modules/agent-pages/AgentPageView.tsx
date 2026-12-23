// Pomade — T-421: the view of a page an app's agent works on, in its tab and in a popup over the app's screen
// (docs/modules/browser/agent-pages-view.md). The user watches it live; with Take control the mouse and the
// keyboard are theirs until they return it. Everything shown is main's word about the page
// (`agent-pages-store.ts`), but for what the user is doing right now: a refused input, the question about the
// sign-in, an open menu.

import { useCallback, useEffect, useRef, useState } from 'react'

import type { AgentPageInput, AgentPageResult, AgentPageReturn, OpenAgentPage } from '@shared/agent-pages'
import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import browserStyles from '../browser/BrowserPane.module.css'
import questions from '../browser/PageQuestions.module.css'
import { useOwnerName } from '../terminal/owner-name'
import { AgentPageBar, type AgentPageBarHandle } from './AgentPageBar'
import { KeepSignIn, PageDialogBox } from './AgentPageDialogs'
import { useAgentPage } from './agent-pages-store'
import { fitPage } from './page-points'
import { addressText, askWish, cannotShow, holderOf, lockedBecause, refusedWords, stoppedWords } from './page-words'
import { usePageInput } from './usePageInput'
import { usePagePicture, useRoom, useVisible } from './usePagePicture'
import { WhoRow } from './WhoRow'
import styles from './AgentPageView.module.css'

interface Refusal {
  text: string
  /** The address "Open over http" would open. */
  http?: string
}

export function AgentPageView({
  appId,
  pageKey,
  enlarged = false,
  onClose
}: {
  appId: string
  pageKey: string
  /** The popup is expanded: the page gets the room's own size. */
  enlarged?: boolean
  /** Close the tab; a popup has its own ×. */
  onClose?: () => void
}): React.JSX.Element {
  const known = useAgentPage(appId, pageKey)
  const page = known ?? null
  const holder = holderOf(page)
  const browser = page?.browser.state === 'open' ? page.browser : null
  const held = holder === 'user'
  const ref = useRef({ appId, key: pageKey }).current
  const toast = useToast()
  const appName = useOwnerName(appId)

  const body = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const bar = useRef<AgentPageBarHandle>(null)
  const visible = useVisible(body)
  const room = useRoom(body)
  const picture = usePagePicture(ref, visible, room, enlarged)

  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [asksToKeep, setAsksToKeep] = useState(false)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [reopening, setReopening] = useState(false)
  const rightClick = useRef({ x: 0, y: 0 })

  const url = page?.browser.url ?? ''
  const handleId = page ? `${page.browser.handle.session}:${page.browser.handle.generation}` : ''
  useEffect(() => setRefusal(null), [url, held])
  useEffect(() => {
    if (held) return
    setAsksToKeep(false)
    setMenuAt(null)
  }, [held])
  const isOpen = browser !== null
  const { clear } = picture
  useEffect(() => clear(), [isOpen, handleId, clear])

  /** Do one thing with the page; what went wrong is a toast, as for Pomade's other calls. */
  const act = useCallback(
    async (call: Promise<AgentPageResult | { taken: true } | { taken: false; text: string }>): Promise<void> => {
      try {
        const answer = await call
        if ('text' in answer) toast(answer.text, 'error')
        else if ('warning' in answer && answer.warning) toast(answer.warning, 'error')
      } catch (err) {
        toast(cleanIpcError(err), 'error')
      }
    },
    [toast]
  )

  const isHeld = useRef(held)
  isHeld.current = held
  const sent = useRef(0)
  const send = useCallback(
    (input: AgentPageInput): void => {
      const passing = (input.kind === 'pointer' && input.type === 'move') || ('type' in input && input.type === 'up')
      // A load answers late: only the newest thing done says what the line over the page is.
      const turn = passing ? sent.current : ++sent.current
      window.pomade.agentPages.input(ref, input).then(
        (answer) => {
          if (answer.ok) {
            if (answer.menu) setMenuAt({ ...rightClick.current })
            if (!passing && turn === sent.current) setRefusal(null)
          } else if (!passing && turn === sent.current && isHeld.current) {
            setRefusal({ text: answer.text, ...(answer.http && input.kind === 'open' ? { http: input.url } : {}) })
          }
        },
        () => undefined // the window is going
      )
    },
    [ref]
  )

  const blocked = browser ? cannotShow(browser, page?.working ?? false) : null
  const active = held && !browser?.dialog && !asksToKeep && !blocked
  const input = usePageInput({ sheet, page: picture.page, active, send, onAddress: () => bar.current?.focusAddress() })
  const { field } = input
  const focusPage = useCallback(() => field.current?.focus({ preventScroll: true }), [field])

  // The page has the keyboard when control comes, when its tab shows again and when a dialog over it goes.
  const takesKeys = active && visible
  useEffect(() => {
    if (takesKeys) focusPage()
  }, [takesKeys, focusPage])

  const giveBack = (options: AgentPageReturn): void => {
    if (browser) void act(window.pomade.agentPages.giveBack(ref, browser.handle, options))
  }
  const onReturn = (): void => {
    if (!browser) return
    // A site kept already keeps its rule; only a new sign-in asks.
    if (browser.kept && browser.rule === undefined) setAsksToKeep(true)
    else giveBack(browser.kept ? { site: browser.keepAs ?? browser.site, automatic: browser.rule === 'automatic' } : {})
  }

  const place = fitPage(picture.page, room)
  const ask = held ? browser?.ask : undefined
  const refused = browser && !blocked ? refusedWords(browser) : null

  return (
    <div className={styles.view} data-testid="agent-page" data-app-id={appId} data-page-key={pageKey} data-watched={visible}>
      {known !== undefined && (
        <WhoRow
          page={page}
          onTake={() => browser && void act(window.pomade.agentPages.take(ref, browser.handle))}
          onReturn={onReturn}
        />
      )}
      {browser?.pages && browser.pages.length > 1 && (
        <PageStrip browser={browser} held={held} onPick={(n) => send({ kind: 'page', page: n })} />
      )}
      <AgentPageBar
        ref={bar}
        address={addressText(url)}
        locked={held ? null : lockedBecause(holder)}
        onGo={(go) => {
          send({ kind: 'go', go })
          focusPage()
        }}
        onSubmit={(text) => send({ kind: 'open', url: text })}
        onLeave={focusPage}
        onCopyAddress={() => {
          void window.pomade.app.clipboardWrite(url)
          toast('Copied address')
        }}
        onStop={browser && (() => void act(window.pomade.agentPages.stop(ref, browser.handle)))}
        onClose={onClose}
      />
      {ask && browser && (
        <div className={questions.permission} role="alertdialog" aria-label="Site permission" data-testid="agent-page-ask">
          <span className={questions.wish}>
            <strong>{ask.site}</strong> wants to {askWish(ask.kind)} until you return control.
          </span>
          {[false, true].map((allow) => (
            <button
              key={String(allow)}
              type="button"
              className={allow ? questions.barBtnPrimary : questions.barBtn}
              data-testid={allow ? 'agent-page-ask-allow' : 'agent-page-ask-deny'}
              onClick={() => {
                void act(window.pomade.agentPages.answerAsk(ref, browser.handle, ask.id, allow))
                focusPage()
              }}
            >
              {allow ? 'Allow' : 'Don’t allow'}
            </button>
          ))}
        </div>
      )}
      {(refusal ?? refused) && (
        <div className={questions.permission} role="status" data-testid="agent-page-notice">
          <span className={questions.wish}>{refusal?.text ?? refused}</span>
          {refusal?.http !== undefined && (
            <button
              type="button"
              className={questions.barBtn}
              data-testid="agent-page-http"
              onClick={() => {
                send({ kind: 'http', url: refusal.http! })
                focusPage()
              }}
            >
              Open over http
            </button>
          )}
        </div>
      )}
      <div ref={body} className={styles.body} data-testid="agent-page-body">
        <div
          ref={sheet}
          className={styles.sheet}
          style={{ left: place.left, width: place.width, height: place.height }}
          data-testid="agent-page-sheet"
          data-page-size={`${picture.page.width}x${picture.page.height}`}
          onMouseDown={input.onMouseDown}
          onMouseMove={input.onMouseMove}
          onContextMenu={(e) => {
            e.preventDefault()
            rightClick.current = { x: e.clientX, y: e.clientY }
          }}
        >
          <canvas
            ref={picture.canvas}
            role="img"
            aria-label={browser ? `The agent’s page: ${browser.title || browser.site}` : 'The agent’s page'}
            data-testid="agent-page-picture"
          />
          {held && (
            <textarea
              ref={field}
              className={styles.keys}
              aria-label={`Page: ${browser?.title || browser?.site || ''}`}
              data-testid="agent-page-keys"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          )}
        </div>
        {known === null && (
          <div className={`${browserStyles.message} ${styles.message}`} data-testid="agent-page-none">
            <strong>No page yet</strong>
            <p>The page shows here when the agent opens one.</p>
          </div>
        )}
        {page?.browser.state === 'stopped' && (
          <div className={`${browserStyles.message} ${styles.message}`} data-testid="agent-page-stopped">
            <strong>{stoppedWords(page.browser, appName)}</strong>
            <p>Open again brings back the same address. Sign-ins you did not keep are gone.</p>
            <button
              type="button"
              className={`${questions.barBtn} ${styles.button}`}
              data-testid="agent-page-reopen"
              disabled={reopening}
              onClick={() => {
                setReopening(true)
                void act(window.pomade.agentPages.reopen(ref)).then(() => setReopening(false))
              }}
            >
              Open again
            </button>
          </div>
        )}
        {blocked && (
          <div className={`${browserStyles.message} ${styles.message}`} role="alert" data-testid="agent-page-failure">
            <strong>{blocked.headline}</strong>
            <p>{blocked.hint}</p>
            {blocked.action && (
              <button
                type="button"
                className={`${questions.barBtn} ${styles.button}`}
                data-testid={blocked.action === 'http' ? 'agent-page-http' : 'agent-page-retry'}
                onClick={() => send(blocked.action === 'http' ? { kind: 'http', url } : { kind: 'go', go: 'reload' })}
              >
                {blocked.action === 'http' ? 'Open over http' : 'Retry'}
              </button>
            )}
          </div>
        )}
        {held && browser?.dialog && !asksToKeep && (
          <PageDialogBox
            key={browser.dialog.id}
            ask={browser.dialog}
            visible={visible}
            onAnswer={(accept, text) =>
              send({ kind: 'dialog', id: browser.dialog!.id, accept, ...(text !== undefined ? { text } : {}) })
            }
          />
        )}
        {held && browser && asksToKeep && (
          <KeepSignIn
            site={browser.keepAs ?? browser.site}
            visible={visible}
            onCancel={() => setAsksToKeep(false)}
            onReturn={(options) => {
              setAsksToKeep(false)
              giveBack(options)
            }}
          />
        )}
      </div>
      {menuAt && (
        // Esc closes the menu alone, not the popup around it.
        <div onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()}>
          <ContextMenu
            x={menuAt.x}
            y={menuAt.y}
            testId="agent-page-menu"
            takesFocus
            onClose={() => {
              setMenuAt(null)
              focusPage()
            }}
            items={[
              { label: 'Copy', testId: 'agent-page-menu-copy', onSelect: () => input.command('copy') },
              { label: 'Paste', testId: 'agent-page-menu-paste', onSelect: () => input.command('paste') },
              { label: 'Select all', testId: 'agent-page-menu-select-all', onSelect: () => input.command('selectAll') }
            ]}
          />
        </div>
      )}
    </div>
  )
}

/** The two pages of the agent's browser. The agent picks while it works, the user while they hold it. */
function PageStrip({ browser, held, onPick }: { browser: OpenAgentPage; held: boolean; onPick: (n: number) => void }): React.JSX.Element {
  return (
    <div className={styles.pages} role="tablist" aria-label="The agent’s pages" data-testid="agent-page-pages">
      {browser.pages?.map(({ site, title }, i) => {
        const tab = (
          <button
            type="button"
            role="tab"
            className={styles.pageTab}
            aria-selected={browser.page === i + 1}
            aria-disabled={!held}
            data-testid={`agent-page-page-${i + 1}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => held && onPick(i + 1)}
          >
            <span>{title || site}</span>
          </button>
        )
        return (
          <Tooltip key={i} lines={[held ? title || site : 'The agent chooses the page while it works']}>
            {tab}
          </Tooltip>
        )
      })}
    </div>
  )
}
