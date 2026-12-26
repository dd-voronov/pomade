// Pomade — modal shell (Wave 2a). A centered dialog over a scrim, used by the
// project/group config modals, delete confirmations, and the file-tree name prompt.

import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { useTopmostEscape } from './escape-stack'
import styles from './Modal.module.css'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  testId?: string
  width?: number | string
  height?: string
  /** The body takes all the height under the header and neither pads nor scrolls: the children lay it
   *  out and scroll their own parts. */
  fillBody?: boolean
  /** The children fill the dialog: no header (`title` still names it) and no padding of their own. */
  bare?: boolean
  /** Take keyboard focus while open: over a page in the browser, which would get Escape itself. The
   *  owner gives it back (`onClose`). */
  takesFocus?: boolean
}

export function Modal({ title, onClose, children, footer, testId, width, height, fillBody = false, bare = false, takesFocus = false }: ModalProps): React.JSX.Element {
  useTopmostEscape(onClose)

  const dialogRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (takesFocus) dialogRef.current?.focus({ preventScroll: true })
  }, [takesFocus])

  return (
    <div className={styles.scrim} onMouseDown={onClose}>
      <div
        className={styles.dialog}
        style={{ width, height }}
        ref={dialogRef}
        tabIndex={takesFocus ? -1 : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {!bare && (
          <div className={styles.header}>
            <span className={styles.title}>{title}</span>
            <button
              type="button"
              className={styles.close}
              aria-label="Close"
              data-testid="modal-close"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        )}
        {bare ? (
          children
        ) : (
          <div className={fillBody ? styles.bodyFill : styles.body}>{children}</div>
        )}
        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </div>
  )
}
