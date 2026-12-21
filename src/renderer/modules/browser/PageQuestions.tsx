// Pomade — E-054: what a page asks, shown in its own tab and hidden with it, so no page takes the screen
// from another tab. A site's wish for the camera, microphone, location or notifications is a row between
// the bar and the page, and the page goes on meanwhile. A page's message, its use of a picked file and
// its wish not to be left stop the page, so they lie over it; the bar and the rest of Pomade stay usable.

import { useEffect, useRef, useState } from 'react'

import { permissionWish, type FileAccess, type PageAnswer, type PageQuestion } from '@shared/page-questions'
import type { Tab } from '@shared/types'
import { DialogShell } from '../../components/DialogShell'
import dialog from '../../components/dialog.module.css'
import { basename } from '../../lib/path-display'
import { useTabsStore } from '../../stores/tabs-store'
import { usePageQuestionsStore } from './page-questions-store'
import styles from './PageQuestions.module.css'

const answer = (question: PageQuestion, given: PageAnswer): void => {
  void window.pomade.browser.answer(question.id, given)
}

interface Waiting {
  permission: PageQuestion | null
  dialog: PageQuestion | null
}

/** The oldest question of each kind that the page waits on. */
export function usePageQuestion(pageId: number | null): Waiting {
  const questions = usePageQuestionsStore((s) => s.questions)
  const own = pageId === null ? [] : questions.filter((q) => q.webContentsId === pageId)
  return {
    permission: own.find((q) => q.ask.kind === 'permission') ?? null,
    dialog: own.find((q) => q.ask.kind !== 'permission') ?? null
  }
}

/** A web page's tab closes once the page agrees or the Owner says Leave, whichever way it is closed. An
 *  html file's tab is guarded by its Editor. */
export function useClosePage(tab: Tab, pageId: number | null): void {
  const { id, projectId, kind } = tab
  useEffect(() => {
    if (kind !== 'browser' || pageId === null) return
    const { registerCloseGuard, unregisterCloseGuard, closeTab, setActive } = useTabsStore.getState()
    registerCloseGuard(id, (done) => {
      // The question shows in the tab, so the tab shows with it.
      const off = usePageQuestionsStore.subscribe(({ questions }) => {
        const last = questions[questions.length - 1]
        if (last?.webContentsId === pageId && last.ask.kind === 'leave') setActive(projectId, id)
      })
      void window.pomade.browser
        .mayClose(pageId)
        .catch(() => true)
        .then((closes) => {
          off()
          if (closes) closeTab(projectId, id)
          done?.(closes ? 'proceed' : 'cancel')
        })
    })
    return () => unregisterCloseGuard(id)
  }, [id, projectId, kind, pageId])
}

export function PermissionBar({ question }: { question: Waiting }): React.JSX.Element | null {
  const q = question.permission
  if (q?.ask.kind !== 'permission') return null
  return (
    <div className={styles.permission} role="alertdialog" aria-label="Site permission" data-testid="page-permission">
      <span className={styles.wish}>
        <strong>{q.site}</strong> wants to {permissionWish(q.ask.permissions)}.
      </span>
      <button type="button" className={styles.barBtn} data-testid="page-permission-block" onClick={() => answer(q, { ok: false })}>
        Don’t allow
      </button>
      <button type="button" className={styles.barBtnPrimary} data-testid="page-permission-allow" onClick={() => answer(q, { ok: true })}>
        Allow
      </button>
    </div>
  )
}

export function PageDialog({
  question,
  visible,
  onDone
}: {
  question: Waiting
  /** The tab is on screen: its dialog takes the keyboard. */
  visible: boolean
  /** The question is answered: the keyboard goes back to the page. */
  onDone: () => void
}): React.JSX.Element | null {
  const q = question.dialog
  // Another question is another dialog: nothing typed or ticked passes over.
  return q && <DialogOf key={q.id} q={q} visible={visible} onDone={onDone} />
}

function DialogOf({ q, visible, onDone }: { q: PageQuestion; visible: boolean; onDone: () => void }): React.JSX.Element {
  const { ask, site } = q
  const [text, setText] = useState(ask.kind === 'dialog' ? ask.defaultText : '')
  const [mute, setMute] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)

  // After the pane has given the page the keyboard, which it does in the next frame when the tab shows.
  useEffect(() => {
    if (!visible) return
    const timer = setTimeout(() => {
      const target = box.current?.querySelector<HTMLElement>('[data-first]')
      target?.focus()
      if (target instanceof HTMLInputElement) target.select()
    }, 50)
    return () => clearTimeout(timer)
  }, [visible])

  const give = (given: PageAnswer): void => {
    answer(q, { ...given, ...(mute ? { mute } : {}) })
    onDone()
  }
  const no = (): void => give({ ok: false })
  const yes = (access?: FileAccess): void => give({ ok: true, text, ...(access ? { access } : {}) })

  const button = (label: string, testId: string, onClick: () => void, primary = false, first = primary): React.JSX.Element => (
    <button
      type="button"
      className={primary ? dialog.btnPrimary : dialog.btnGhost}
      data-testid={testId}
      data-first={first || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  )

  let title: string
  let body: React.ReactNode
  let footer: React.ReactNode
  if (ask.kind === 'file') {
    const change = ask.access === 'change'
    title = `Let ${site} ${change ? 'change' : 'read'} ${basename(ask.path)}?`
    body = (
      <>
        <p className={styles.path}>{ask.path}</p>
        <p className={dialog.modalText}>This file only, until the page goes elsewhere or its tab closes.</p>
      </>
    )
    footer = (
      <>
        {button('Don’t allow', 'page-dialog-cancel', no, false, true)}
        {button(change ? 'Allow changes' : 'Read and change', 'page-file-change', () => yes('change'), change, false)}
        {!change && button('Read only', 'page-file-read', () => yes('read'), true, false)}
      </>
    )
  } else if (ask.kind === 'leave') {
    title = `Leave ${site}?`
    body = (
      <p className={dialog.modalText}>
        Changes you made may not be saved.{ask.form && ' To send the form, choose Leave and press its button again.'}
      </p>
    )
    footer = (
      <>
        {button('Stay', 'page-dialog-cancel', no)}
        {button(ask.closing ? 'Close tab' : 'Leave', 'page-dialog-ok', () => yes(), true)}
      </>
    )
  } else if (ask.kind === 'dialog') {
    title = `${site} says`
    body = (
      <>
        {ask.message && <p className={styles.message}>{ask.message}</p>}
        {ask.dialog === 'prompt' && (
          <input
            className={styles.input}
            aria-label={ask.message || 'Answer'}
            data-testid="page-dialog-input"
            data-first
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) yes()
            }}
          />
        )}
        {ask.again && (
          <label className={styles.mute}>
            <input type="checkbox" checked={mute} data-testid="page-dialog-mute" onChange={(e) => setMute(e.target.checked)} />
            Show no more messages from this site
          </label>
        )}
      </>
    )
    footer = (
      <>
        {ask.dialog !== 'alert' && button('Cancel', 'page-dialog-cancel', no)}
        {button('OK', 'page-dialog-ok', () => yes(), true, ask.dialog !== 'prompt')}
      </>
    )
  }

  return (
    <div
      ref={box}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        no()
      }}
    >
      <DialogShell testId="page-dialog" ariaLabel={title!} title={title!} footer={footer}>
        {body}
      </DialogShell>
    </div>
  )
}
