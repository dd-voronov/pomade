// Pomade — E-054: the browser bar, one row at the Editor header's height: Back, Forward, Reload
// (Stop while the page loads), the address field in all the free space, the page's buttons (Rendered,
// on a local html file; Open in default browser; Developer tools), ⋯ and Close. The address is always visible; while the field is being edited it shows the typed text, and
// the page's address again once a page answers or Escape is pressed.
//
// Only the address field takes keyboard focus. A button leaves it where it is in Pomade's document; the
// page loses it to any press outside it, so the pane gives it back (`onPressed`).

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

import { addressShown, type ZoomStep } from '@shared/browser'
import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { BackIcon, CrossIcon, DevToolsIcon, ForwardIcon, GlobeIcon, MoreIcon, OpenOutIcon, PageFileIcon, ReloadIcon } from './icons'
import type { PageHistory } from './PageView'
import styles from './BrowserPane.module.css'

export interface BrowserBarHandle {
  /** Focus the address field and select its text. */
  focusAddress: () => void
}

const keys = (text: string): React.JSX.Element => <span className={styles.menuKeys}>{text}</span>

const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

export const BrowserBar = forwardRef<
  BrowserBarHandle,
  {
    /** Something on the bar was pressed, or its menu closed. */
    onPressed: () => void
    url: string
    loading: boolean
    history: PageHistory
    onBack: () => void
    onForward: () => void
    onReload: () => void
    onStop: () => void
    /** Enter in the address field with this text. */
    onSubmit: (text: string) => void
    /** Escape in an unedited address field: focus goes back to the page. */
    onLeaveAddress: () => void
    onCopyAddress: () => void
    onOpenInDefaultBrowser: () => void
    onSitePermissions: () => void
    /** The page's developer tools are open. */
    devTools: boolean
    onDevTools: () => void
    onFind: () => void
    /** The page's zoom factor now; read when ⋯ opens and after each step. */
    readZoom: () => number
    onZoom: (step: ZoomStep) => void
    /** The page is a local html file: Rendered swaps to its Raw view. */
    onRaw: (() => void) | null
    onClose: () => void
  }
>(function BrowserBar(props, handle): React.JSX.Element {
  const { url, loading, history } = props
  const shown = addressShown(url)
  const [draft, setDraft] = useState<string | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const stepZoom = (step: ZoomStep): void => {
    props.onZoom(step)
    setZoom(props.readZoom())
  }
  const inputRef = useRef<HTMLInputElement | null>(null)

  useImperativeHandle(handle, () => ({
    focusAddress: () => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }))

  // The page moved on: typed text stays only while the field has focus.
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(null)
  }, [url])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const text = draft ?? shown
      setDraft(null)
      props.onSubmit(text)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (draft !== null && draft !== shown) {
        setDraft(null)
        requestAnimationFrame(() => inputRef.current?.select())
      } else {
        setDraft(null)
        props.onLeaveAddress()
      }
    }
  }

  return (
    <div className={styles.bar} data-testid="browser-bar" onClick={props.onPressed}>
      <Tooltip lines={['Back']}>
        <button
          type="button"
          className={styles.barBtn}
          aria-label="Back"
          data-testid="browser-back"
          disabled={!history.canGoBack}
          onMouseDown={keepFocus}
          onClick={props.onBack}
        >
          <BackIcon />
        </button>
      </Tooltip>
      <Tooltip lines={['Forward']}>
        <button
          type="button"
          className={styles.barBtn}
          aria-label="Forward"
          data-testid="browser-forward"
          disabled={!history.canGoForward}
          onMouseDown={keepFocus}
          onClick={props.onForward}
        >
          <ForwardIcon />
        </button>
      </Tooltip>
      {loading ? (
        <Tooltip lines={['Stop loading']}>
          <button
            type="button"
            className={styles.barBtn}
            aria-label="Stop loading"
            data-testid="browser-stop"
            onMouseDown={keepFocus}
            onClick={props.onStop}
          >
            <CrossIcon />
          </button>
        </Tooltip>
      ) : (
        <Tooltip lines={['Reload (Cmd+R)']}>
          <button
            type="button"
            className={styles.barBtn}
            aria-label="Reload"
            data-testid="browser-reload"
            disabled={!url}
            onMouseDown={keepFocus}
            onClick={props.onReload}
          >
            <ReloadIcon />
          </button>
        </Tooltip>
      )}
      <label className={styles.address}>
        <span className={styles.addressIcon}>
          {props.onRaw ? <PageFileIcon /> : <GlobeIcon />}
        </span>
        <input
          ref={inputRef}
          className={styles.addressInput}
          data-testid="browser-address"
          aria-label="Address"
          placeholder="Search or enter an address"
          spellCheck={false}
          autoComplete="off"
          value={draft ?? shown}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onMouseDown={(e) => {
            // The first click selects the whole address; the next one places the caret.
            if (document.activeElement === e.currentTarget) return
            e.preventDefault()
            e.currentTarget.focus()
          }}
          onBlur={() => {
            if (draft === shown) setDraft(null)
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className={styles.barEnd}>
        {props.onRaw && (
          <button
            type="button"
            className={styles.mode}
            data-testid="mode-toggle"
            data-mode="rendered"
            onMouseDown={keepFocus}
            onClick={props.onRaw}
          >
            Rendered
          </button>
        )}
        <Tooltip lines={['Open in default browser']}>
          <button
            type="button"
            className={styles.barBtn}
            aria-label="Open in default browser"
            data-testid="browser-open-default"
            disabled={!shown}
            onMouseDown={keepFocus}
            onClick={props.onOpenInDefaultBrowser}
          >
            <OpenOutIcon />
          </button>
        </Tooltip>
        <Tooltip lines={['Developer tools']}>
          <button
            type="button"
            className={styles.barBtn}
            aria-label="Developer tools"
            aria-pressed={props.devTools}
            data-testid="browser-devtools"
            disabled={!shown}
            onMouseDown={keepFocus}
            onClick={props.onDevTools}
          >
            <DevToolsIcon />
          </button>
        </Tooltip>
        <div className={styles.menuWrap}>
          <Tooltip lines={['More']}>
            <button
              type="button"
              className={styles.barBtn}
              aria-label="More"
              data-testid="browser-more"
              onMouseDown={keepFocus}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setZoom(props.readZoom())
                setMenuAnchor(menuAnchor ? null : { x: r.left, y: r.bottom + 2 })
              }}
            >
              <MoreIcon />
            </button>
          </Tooltip>
          {menuAnchor && (
            <ContextMenu
              x={menuAnchor.x}
              y={menuAnchor.y}
              onClose={() => {
                setMenuAnchor(null)
                props.onPressed()
              }}
              testId="browser-more-menu"
              takesFocus
              items={[
                { label: 'Find on page', testId: 'browser-find', disabled: !shown, trailing: keys('Cmd+F'), onSelect: props.onFind },
                {
                  label: 'Zoom in',
                  testId: 'browser-zoom-in',
                  disabled: !shown,
                  trailing: keys('Cmd +'),
                  keepOpen: true,
                  onSelect: () => stepZoom(1)
                },
                {
                  label: 'Zoom out',
                  testId: 'browser-zoom-out',
                  disabled: !shown,
                  trailing: keys('Cmd −'),
                  keepOpen: true,
                  onSelect: () => stepZoom(-1)
                },
                {
                  label: `Reset zoom (${Math.round(zoom * 100)}%)`,
                  testId: 'browser-zoom-reset',
                  disabled: !shown,
                  trailing: keys('Cmd 0'),
                  keepOpen: true,
                  onSelect: () => stepZoom(0)
                },
                { separator: true },
                {
                  label: 'Copy address',
                  testId: 'browser-copy-address',
                  disabled: !shown,
                  onSelect: props.onCopyAddress
                },
                {
                  label: 'Site permissions…',
                  testId: 'browser-site-permissions',
                  disabled: !shown,
                  onSelect: props.onSitePermissions
                }
              ]}
            />
          )}
        </div>
        <Tooltip lines={['Close tab']}>
          <button
            type="button"
            className={styles.barBtn}
            aria-label="Close tab"
            data-testid="browser-close"
            onMouseDown={keepFocus}
            onClick={props.onClose}
          >
            <CrossIcon />
          </button>
        </Tooltip>
      </div>
    </div>
  )
})
