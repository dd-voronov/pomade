// Pomade — T-421: the bar of an agent's page: the browser bar's own row (`BrowserBar`), with what fits a page
// that is not the user's. While the agent has the page it is locked: the buttons rest and the address is only
// read. The address field offers no visited pages: those are of the user's own browser.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { BackIcon, CrossIcon, ForwardIcon, GlobeIcon, MoreIcon, ReloadIcon } from '../browser/icons'
import browser from '../browser/BrowserPane.module.css'
import styles from './AgentPageView.module.css'

export interface AgentPageBarHandle {
  focusAddress: () => void
}

const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

export const AgentPageBar = forwardRef<
  AgentPageBarHandle,
  {
    address: string
    /** Null while the bar is the user's; else why it is locked, after a button's name ('' for no reason). */
    locked: string | null
    onGo: (go: 'back' | 'forward' | 'reload') => void
    onSubmit: (text: string) => void
    /** The keyboard goes back to the page. */
    onLeave: () => void
    onCopyAddress: () => void
    /** Null while there is nothing to stop. */
    onStop: (() => void) | null
    /** The tab's; a popup closes by its header. */
    onClose?: () => void
  }
>(function AgentPageBar({ address, locked, onGo, onSubmit, onLeave, onCopyAddress, onStop, onClose }, handle): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const isLocked = locked !== null

  useImperativeHandle(handle, () => ({
    focusAddress: () => {
      input.current?.focus()
      input.current?.select()
    }
  }))
  // The page moved on, or is not the user's any more: typed text goes.
  useEffect(() => {
    if (isLocked || document.activeElement !== input.current) setDraft(null)
  }, [address, isLocked])

  const button = (go: 'back' | 'forward' | 'reload', label: string, keys: string, icon: React.JSX.Element): React.JSX.Element => (
    <Tooltip lines={[isLocked ? `${label}${locked}` : `${label}${keys}`]}>
      <button
        type="button"
        className={browser.barBtn}
        aria-label={label}
        data-testid={`agent-page-${go}`}
        disabled={isLocked}
        onMouseDown={keepFocus}
        onClick={() => onGo(go)}
      >
        {icon}
      </button>
    </Tooltip>
  )

  return (
    <div className={browser.bar} data-testid="agent-page-bar" data-locked={isLocked}>
      {button('back', 'Back', '', <BackIcon />)}
      {button('forward', 'Forward', '', <ForwardIcon />)}
      {button('reload', 'Reload', ' (Cmd+R)', <ReloadIcon />)}
      <label className={`${browser.address} ${isLocked ? styles.addressLocked : ''}`}>
        <span className={browser.addressIcon}>
          <GlobeIcon />
        </span>
        <input
          ref={input}
          className={browser.addressInput}
          aria-label="Address"
          data-testid="agent-page-address"
          value={draft ?? address}
          placeholder={isLocked ? 'No address yet' : 'Type an address'}
          readOnly={isLocked}
          spellCheck={false}
          autoComplete="off"
          onFocus={(e) => {
            if (!isLocked) e.target.select()
          }}
          onBlur={() => setDraft(null)}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (isLocked || e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && e.currentTarget.value.trim()) {
              // The page gets the keyboard now; this Enter is not for it.
              e.preventDefault()
              onSubmit(e.currentTarget.value.trim())
              onLeave()
            } else if (e.key === 'Escape') {
              // The popup around the page stays open.
              e.preventDefault()
              if (draft === null) onLeave()
              else setDraft(null)
            }
          }}
        />
      </label>
      <div className={browser.barEnd}>
        {/* Esc closes the menu alone, not the popup around it. */}
        <div className={browser.menuWrap} onKeyDown={(e) => menuAt && e.key === 'Escape' && e.preventDefault()}>
          <Tooltip lines={['More']}>
            <button
              type="button"
              className={browser.barBtn}
              aria-label="More"
              aria-haspopup="menu"
              data-testid="agent-page-more"
              onMouseDown={keepFocus}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setMenuAt(menuAt ? null : { x: r.left, y: r.bottom + 2 })
              }}
            >
              <MoreIcon />
            </button>
          </Tooltip>
          {menuAt && (
            <ContextMenu
              x={menuAt.x}
              y={menuAt.y}
              testId="agent-page-more-menu"
              takesFocus
              onClose={() => {
                setMenuAt(null)
                if (!isLocked) onLeave()
              }}
              items={[
                { label: 'Copy address', testId: 'agent-page-copy-address', disabled: !address, onSelect: onCopyAddress },
                { separator: true },
                { label: 'Stop this page', testId: 'agent-page-stop', disabled: !onStop, onSelect: () => onStop?.() }
              ]}
            />
          )}
        </div>
        {onClose && (
          <Tooltip lines={['Close tab']}>
            <button
              type="button"
              className={browser.barBtn}
              aria-label="Close tab"
              data-testid="agent-page-close"
              onMouseDown={keepFocus}
              onClick={onClose}
            >
              <CrossIcon />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  )
})
