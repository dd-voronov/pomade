// Pomade — E-037: the live doc tab a comparison shares its buffer with.

import { useEffect, useState } from 'react'

import { findDocChannel, onDocChannels, type DocChannel } from '../../editor/doc-buffers'

/** The live doc tab for `path` in `projectId`, following panes as they mount and unmount. */
export function useDocChannel(projectId: string, path: string, enabled: boolean): DocChannel | null {
  const [channel, setChannel] = useState<DocChannel | null>(() => (enabled ? findDocChannel(projectId, path) : null))
  useEffect(() => {
    if (!enabled) return
    const update = (): void => setChannel(findDocChannel(projectId, path))
    update()
    return onDocChannels(update)
  }, [projectId, path, enabled])
  return channel
}
