// Pomade — Settings ▸ Quick actions: the Icon row. Change… opens the icon picker of groups and projects
// without its images, in a popover; a pick is saved and closes it, Escape closes it alone.

import { useLayoutEffect, useRef, useState } from 'react'

import type { QuickAction } from '@shared/types'
import { Popover } from '../../components/Popover'
import { useClampedPosition } from '../../hooks/use-clamped-position'
import { IconPicker } from '../projects-panel/IconPicker'
import { DoesGlyph, QuickActionIcon } from '../side-panels/quick-action-glyphs'
import settings from './SettingsModal.module.css'
import apps from './AppsSection.module.css'
import styles from './QuickActions.module.css'

export function QuickActionIconRow({
  testId,
  action,
  onChange
}: {
  testId: string
  action: QuickAction
  /** `''` = the icon of what it does. */
  onChange: (icon: string) => void
}): React.JSX.Element {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const changeRef = useRef<HTMLButtonElement | null>(null)

  // Focus goes back to the button, so the keyboard never lands on the page behind Settings.
  const close = (): void => {
    setAnchor(null)
    changeRef.current?.focus()
  }

  return (
    <>
      <div className={apps.setting}>
        <span className={settings.rowLabel}>Icon</span>
        <span className={styles.iconControls}>
          <span className={styles.iconBox} data-testid={`${testId}-icon-now`}>
            <QuickActionIcon icon={action.icon} does={action.does} />
          </span>
          <button
            ref={changeRef}
            type="button"
            className={settings.btn}
            aria-haspopup="dialog"
            aria-expanded={anchor !== null}
            aria-label={`Change the icon of ${action.name}`}
            data-testid={`${testId}-icon`}
            onClick={(e) => setAnchor(e.currentTarget.getBoundingClientRect())}
          >
            Change…
          </button>
        </span>
      </div>
      {anchor && (
        <IconPopover anchor={anchor} action={action} onClose={close}>
          <IconPicker
            icon={action.icon ?? ''}
            onIconChange={(icon) => {
              onChange(icon)
              close()
            }}
            defaultGlyph={<DoesGlyph does={action.does} />}
            testIdPrefix="quick-action"
          />
        </IconPopover>
      )}
    </>
  )
}

function IconPopover({
  anchor,
  action,
  onClose,
  children
}: {
  anchor: DOMRect
  action: QuickAction
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(anchor.right, anchor.bottom + 4, undefined, anchor.top - 4, true)
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [ref])
  return (
    <div
      className={styles.contents}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <Popover
        onDismiss={onClose}
        style={{ left, top }}
        ariaLabel={`Icon of ${action.name}`}
        testId="quick-action-icon-popover"
        scrimTestId="quick-action-icon-scrim"
        panelClassName={styles.iconPopover}
        panelRef={ref}
        tabIndex={-1}
      >
        {children}
      </Popover>
    </div>
  )
}
