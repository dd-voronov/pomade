// Pomade — T-421: what lies over an agent's page while the user has it: a dialog the page itself opened, and
// the question whether a sign-in stays. Both are the browser's own dialogs (`PageQuestions`): over the page
// alone, so the row, the bar and the rest of Pomade stay usable.

import { useEffect, useId, useRef, useState } from 'react'

import type { AgentPageDialog, AgentPageReturn } from '@shared/agent-pages'
import { DialogShell } from '../../components/DialogShell'
import dialog from '../../components/dialog.module.css'
import questions from '../browser/PageQuestions.module.css'
import styles from './AgentPageView.module.css'

/** The dialog takes the keyboard when it shows, and again when its tab does; Esc is its Cancel. */
function OverPage({ visible, onEscape, children }: { visible: boolean; onEscape: () => void; children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!visible) return
    const target = box.current?.querySelector<HTMLElement>('[data-first]')
    target?.focus({ preventScroll: true })
    if (target instanceof HTMLInputElement) target.select()
  }, [visible])
  return (
    <div
      ref={box}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        onEscape()
      }}
    >
      {children}
    </div>
  )
}

export function PageDialogBox({
  ask,
  visible,
  onAnswer
}: {
  ask: AgentPageDialog
  visible: boolean
  onAnswer: (accept: boolean, text?: string) => void
}): React.JSX.Element {
  const [text, setText] = useState(ask.text ?? '')
  const yes = (): void => onAnswer(true, ask.kind === 'prompt' ? text : undefined)
  const no = (): void => onAnswer(false)
  const title = `${ask.site} says`
  return (
    <OverPage visible={visible} onEscape={no}>
      <DialogShell
        testId="agent-page-dialog"
        ariaLabel={title}
        title={title}
        footer={
          <>
            {ask.kind !== 'alert' && (
              <button type="button" className={dialog.btnGhost} data-testid="agent-page-dialog-cancel" onClick={no}>
                Cancel
              </button>
            )}
            <button
              type="button"
              className={dialog.btnPrimary}
              data-testid="agent-page-dialog-ok"
              data-first={ask.kind !== 'prompt' || undefined}
              onClick={yes}
            >
              OK
            </button>
          </>
        }
      >
        {ask.message && <p className={questions.message}>{ask.message}</p>}
        {ask.kind === 'prompt' && (
          <input
            className={questions.input}
            aria-label={ask.message || 'Answer'}
            data-testid="agent-page-dialog-input"
            data-first
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) yes()
            }}
          />
        )}
      </DialogShell>
    </OverPage>
  )
}

export function KeepSignIn({
  site,
  visible,
  onReturn,
  onCancel
}: {
  site: string
  visible: boolean
  onReturn: (options: AgentPageReturn) => void
  onCancel: () => void
}): React.JSX.Element {
  const [automatic, setAutomatic] = useState(false)
  const name = useId()
  const title = `Keep your sign-in for ${site}?`
  const rule = (value: boolean, label: string, testId: string): React.JSX.Element => (
    <label className={styles.rule}>
      <input type="radio" name={name} checked={automatic === value} data-testid={testId} onChange={() => setAutomatic(value)} />
      {label}
    </label>
  )
  return (
    <OverPage visible={visible} onEscape={onCancel}>
      <DialogShell
        testId="agent-page-keep"
        ariaLabel={title}
        title={title}
        footer={
          <>
            <button type="button" className={`${dialog.btnGhost} ${styles.apart}`} data-testid="agent-page-keep-cancel" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className={dialog.btnGhost} data-testid="agent-page-keep-no" onClick={() => onReturn({ site, keep: false })}>
              Don’t keep
            </button>
            <button
              type="button"
              className={dialog.btnPrimary}
              data-testid="agent-page-keep-yes"
              data-first
              onClick={() => onReturn({ site, automatic })}
            >
              Keep
            </button>
          </>
        }
      >
        <p className={dialog.modalText}>
          The agent goes on signed in now. This is about the next time an agent opens this site.
        </p>
        <div className={styles.rules} role="radiogroup" aria-label="The next time an agent opens this site">
          {rule(true, 'Use it without asking', 'agent-page-keep-automatic')}
          {rule(false, 'Ask me each time', 'agent-page-keep-ask')}
        </div>
      </DialogShell>
    </OverPage>
  )
}
