// Pomade — E-055: the current picture of a comparison: the file on disk, or an SVG's text in its open doc tab,
// unsaved edits included. Like the picture's own tab it never changes by itself: another writer's change
// raises the notice, and the picture on screen stays until Reload.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { isSvgPath } from '@shared/pictures'
import type { DocChannel, DocChannelState } from '../../editor/doc-buffers'
import { onOpenDocChanged, onPictureRestored } from '../../editor/open-doc-watch'
import { svgAddress, textBytes } from '../../editor/picture/picture-version'
import { readDiskPicture, type PictureSide } from './picture-sides'
import { useDocChannel } from './use-doc-channel'

export interface LivePicture {
  side: PictureSide | null
  /** The doc tab the picture is drawn from, with its state; it has notices of its own. */
  channel: DocChannel | null
  state: DocChannelState | null
  /** Without one: the file changed, or is gone, since the picture was read. */
  changed: boolean
  missing: boolean
  reload: () => void
  dismiss: () => void
}

export function useLivePicture(projectId: string, path: string, on: boolean): LivePicture {
  const svg = isSvgPath(path)
  const channel = useDocChannel(projectId, path, on && svg)
  const [state, setState] = useState<DocChannelState | null>(null)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!channel) {
      setState(null)
      setText(null)
      return
    }
    const sync = (): void => {
      const st = channel.state()
      const now = st.loaded && !st.refused ? channel.read() : null
      setState(st)
      // A text that is not UTF-8 was read with replacement characters: its file draws right.
      setText(now !== null && (st.dirty || !now.includes('\uFFFD')) ? now : null)
    }
    sync()
    return channel.subscribe(sync)
  }, [channel])
  const fromText = text !== null

  const [file, setFile] = useState<PictureSide | null>(null)
  const shownRef = useRef<PictureSide | null>(null)
  /** The address of what is on disk now, and of the change whose notice was dismissed. */
  const [seen, setSeen] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const label = svg ? 'Now' : 'On disk now'
  /** Counts the reads of the file: a check that a later read overtook says nothing. */
  const turnRef = useRef(0)

  const reload = useCallback((): void => {
    turnRef.current++
    void readDiskPicture(path, label).then((side) => {
      shownRef.current = side
      setFile(side)
      setSeen(side.picture?.src ?? null)
      setMissing(false)
    })
  }, [path, label])
  useEffect(() => {
    if (on && !fromText) reload()
  }, [on, fromText, reload])
  useEffect(() => {
    if (!on || fromText) return
    const check = (): void => {
      if (!shownRef.current) return
      const turn = ++turnRef.current
      void readDiskPicture(path, label).then(({ picture }) => {
        if (turn !== turnRef.current) return
        setMissing(picture === null && !!shownRef.current?.picture)
        if (picture) setSeen(picture.src)
      })
    }
    const offDoc = onOpenDocChanged((p) => {
      if (p === path) check()
    })
    const offTree = window.pomade.fs.onChanged(check)
    // Pomade's own Restore is no other writer's change.
    const offRestored = onPictureRestored((p) => {
      if (p.path === path) reload()
    })
    return () => {
      offRestored()
      offDoc()
      offTree()
    }
  }, [on, fromText, path, label, reload])

  const fromDoc = useMemo<PictureSide | null>(
    () => (text === null ? null : { label, picture: { src: svgAddress(text), bytes: textBytes(text) } }),
    [text, label]
  )
  return {
    side: fromDoc ?? file,
    channel: fromText ? channel : null,
    state: fromText ? state : null,
    changed: !fromText && file !== null && seen !== null && seen !== (file.picture?.src ?? null) && seen !== dismissed,
    missing: !fromText && missing,
    reload,
    dismiss: () => setDismissed(seen)
  }
}
