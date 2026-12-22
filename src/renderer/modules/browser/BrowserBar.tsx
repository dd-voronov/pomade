// Pomade — E-054: the browser bar, one row at the Editor header's height: Back, Forward, Reload
// (Stop while the page loads), the address field in all the free space (`AddressField`), the page's
// buttons (Comment mode and Comments, on a page that takes them; Rendered, on a local html file; Open in default browser; Developer tools), ⋯ and Close.
//
// Only the address field takes keyboard focus. A button leaves it where it is in Pomade's document; the
// page loses it to any press outside it, so the pane gives it back (`onPressed`).

import { forwardRef, useState } from 'react'

import { addressShown, type ZoomStep } from '@shared/browser'
import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { AddressField, type AddressFieldHandle } from './AddressField'
import { BackIcon, CrossIcon, DevToolsIcon, ForwardIcon, MoreIcon, OpenOutIcon, ReloadIcon } from './icons'
import type { PageHistory } from './PageView'
import styles from './BrowserPane.module.css'

export type BrowserBarHandle = AddressFieldHandle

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
    /** The page shows something that can be saved (not a blank page, a failed load or a source). */
    canSave: boolean
    onSavePage: () => void
    onOpenInDefaultBrowser: () => void
    onSitePermissions: () => void
    onClearData: () => void
    /** The page's developer tools are open. */
    devTools: boolean
    onDevTools: () => void
    onFind: () => void
    /** The page's zoom factor now; read when ⋯ opens and after each step. */
    readZoom: () => number
    onZoom: (step: ZoomStep) => void
    /** The page is a local html file: Rendered swaps to its Raw view. */
    onRaw: (() => void) | null
    /** The page's comments; null on a page that takes none. */
    comments: { open: boolean; count: number; toggle: () => void; mode: boolean; toggleMode: () => void } | null
    onClose: () => void
  }
>(function BrowserBar(props, handle): React.JSX.Element {
  const { url, loading, history } = props
  const shown = addressShown(url)
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const stepZoom = (step: ZoomStep): void => {
    props.onZoom(step)
    setZoom(props.readZoom())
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
      <AddressField
        ref={handle}
        shown={shown}
        localFile={!!props.onRaw}
        onSubmit={props.onSubmit}
        onLeave={props.onLeaveAddress}
      />
      <div className={styles.barEnd}>
        {props.comments && (
          <Tooltip lines={['Comment on blocks and areas']}>
            <button
              type="button"
              className={styles.mode}
              aria-label="Comment mode"
              data-testid="browser-comment-mode"
              aria-pressed={props.comments.mode}
              onMouseDown={keepFocus}
              onClick={props.comments.toggleMode}
            >
              ▣<span className={styles.modeWords}> Comment mode</span>
            </button>
          </Tooltip>
        )}
        {props.comments && (
          <Tooltip lines={['Comments (Cmd+Shift+M)']}>
            <button
              type="button"
              className={styles.mode}
              data-testid="browser-comments"
              aria-pressed={props.comments.open}
              onMouseDown={keepFocus}
              onClick={props.comments.toggle}
            >
              Comments{props.comments.count > 0 ? ` ${props.comments.count}` : ''}
            </button>
          </Tooltip>
        )}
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
                { label: 'Save page as…', testId: 'browser-save-page', disabled: !props.canSave, onSelect: props.onSavePage },
                {
                  label: 'Site permissions…',
                  testId: 'browser-site-permissions',
                  disabled: !shown,
                  onSelect: props.onSitePermissions
                },
                { label: 'Clear browser data…', testId: 'browser-clear-data', onSelect: props.onClearData }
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
