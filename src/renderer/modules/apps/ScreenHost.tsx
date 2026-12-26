// Pomade — T-401: apps' screens (docs/HOST-API.md §4 `screen`). The area beside the Projects panel
// holds the project's columns (icon strip, side panel, tabs) and, laid over them, every screen frame
// opened this run (`screen-store.ts`). While a screen is in front the columns are `visibility:
// hidden` under it and the screen's frame is shown; otherwise this host is hidden the same way and
// lets the pointer through. Hiding never takes anything out of layout: the columns' panes, the
// screens' frames and their scroll positions stay exactly as they were, so going between a project
// and a screen moves nothing and reloads nothing. A screen frame is welcomed on the `screen`
// surface; an app that became unavailable shows the "App unavailable" card in its place, and a disabled
// app's screens close: the project comes back. The
// overlay over a screen dims the screen (its scrim lives here, as the panes' lives in PaneHost).

import { useEffect, useRef } from 'react'

import type { HostedApp } from '@shared/types'
import { useAppsStore } from '../../stores/apps-store'
import { useScreenStore, type ScreenFrame } from '../../stores/screen-store'
import { AppFrame, AppUnavailable } from './AppPane'
import { AppOverlay } from './AppOverlay'
import { PopupLayer } from './PopupLayer'
import { focusAppFrame } from './page-keyboard'
import { frameKey } from './frame-reloads'
import styles from './ScreenHost.module.css'

function ScreenSlot({ frame, shown }: { frame: ScreenFrame; shown: boolean }): React.JSX.Element {
  const app: HostedApp | undefined = useAppsStore((s) => s.apps.find((a) => a.id === frame.appId))
  const loaded = useAppsStore((s) => s.loaded)
  const title = app?.screens[frame.screen]?.title ?? app?.name ?? frame.appId
  let body: React.JSX.Element | null = null
  if (!loaded) body = null
  else if (!app || app.unavailable || !app.entryUrl) {
    body = <AppUnavailable appId={frame.appId} app={app} surface="screen" testId={`screen-unavailable-${frame.id}`} />
  } else {
    // A new revision (or entry URL) is a new frame element: the app loads again.
    body = (
      <AppFrame
        key={frameKey(app, 0)}
        app={app}
        request={{ surface: 'screen', screen: frame.screen, route: frame.route, ...(frame.key !== undefined ? { key: frame.key } : {}) }}
        testId={`screen-frame-${frame.appId}`}
        screenId={frame.id}
      />
    )
  }
  return (
    <div
      className={`${styles.slot} ${shown ? styles.shown : ''}`}
      role="region"
      aria-label={title}
      aria-hidden={!shown}
      data-testid="screen-slot"
      data-screen-id={frame.id}
      data-app-id={frame.appId}
      data-shown={shown}
    >
      {body}
      {/* T-402 — the popups over this screen frame. */}
      <PopupLayer screenId={frame.id} shown={shown} />
    </div>
  )
}

export function ScreenHost(): React.JSX.Element {
  const frames = useScreenStore((s) => s.frames)
  const shown = useScreenStore((s) => s.shown)
  const ref = useRef<HTMLDivElement | null>(null)

  const apps = useAppsStore((s) => s.apps)

  useEffect(() => {
    const disabled = new Set(apps.filter((a) => a.disabled).map((a) => a.id))
    for (const f of frames) if (disabled.has(f.appId)) useScreenStore.getState().close(f.id)
  }, [apps, frames])

  // The screen brought in front takes the keyboard, like a tab brought in front.
  useEffect(() => {
    if (shown === null) return
    const frame = ref.current?.querySelector<HTMLIFrameElement>(`[data-screen-id="${CSS.escape(shown)}"] iframe`)
    if (frame) focusAppFrame(frame)
  }, [shown])

  return (
    <div ref={ref} className={`${styles.host} ${shown !== null ? styles.hostShown : ''}`} data-testid="screen-host" data-shown={shown ?? ''}>
      {frames.map((f) => (
        <ScreenSlot key={f.id} frame={f} shown={f.id === shown} />
      ))}
      {/* An app's overlay over the screen in front. */}
      <AppOverlay where="screen" />
    </div>
  )
}
