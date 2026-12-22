// Pomade — T-184 link navigation for the editor pane: the doc's link-resolution bases (its own
// directory → project root → workspace root, the same LinkContext the terminal uses), the state of
// the three link surfaces the pane renders (the ambiguity picker, the link popover, the
// missing-target note), and the deterministic `__pomadeEditorLinkResolve` e2e probe. Handed to
// whichever editor engine is mounted; refs keep the bases live under a long-lived pane.

import { useEffect, useRef, useState, type MutableRefObject } from 'react'

import { WORKSPACE_NAME_SCOPE } from 'pomade-kit/protocol'

import { nameScopeOf } from '../../stores/name-scope'

import {
  scanLineRegions,
  resolveRegion,
  type EditorLinkNav,
  type EditorLinkNoteState,
  type EditorLinkPickerState,
  type EditorLinkPopoverState,
  type LinkContext
} from './editor-links'

const NO_CONTEXT: LinkContext = { cwdAbs: '', projectRootAbs: '', wsRootAbs: '', scope: WORKSPACE_NAME_SCOPE }

/**
 * A STABLE nav object for an editor engine built once per path: a fresh `linkNav` prop must not
 * rebuild the editor, so every call delegates to the latest prop through a ref (getContext reads
 * the doc's live resolution bases at hover/click time). Raw, Live and Rendered all use it.
 */
export function useStableLinkNav(linkNav: EditorLinkNav | undefined): EditorLinkNav {
  const linkNavRef = useRef(linkNav)
  linkNavRef.current = linkNav
  return useRef<EditorLinkNav>({
    getContext: () => linkNavRef.current?.getContext() ?? NO_CONTEXT,
    onAmbiguous: (p) => linkNavRef.current?.onAmbiguous(p),
    onPopover: (p) => linkNavRef.current?.onPopover(p),
    onMissing: (n) => linkNavRef.current?.onMissing(n)
  }).current
}

export function useEditorLinkNav(
  pathRef: MutableRefObject<string>,
  wsRoot: string | null,
  rootPath: string,
  tabId: string,
  projectId: string
): {
  linkNav: EditorLinkNav
  linkPicker: EditorLinkPickerState | null
  setLinkPicker: (s: EditorLinkPickerState | null) => void
  linkPopover: EditorLinkPopoverState | null
  setLinkPopover: (s: EditorLinkPopoverState | null) => void
  linkNote: EditorLinkNoteState | null
  setLinkNote: (s: EditorLinkNoteState | null) => void
} {
  // The link ambiguity picker (a wikilink basename / bare name with several matches), the link
  // popover (a plain click in Live / Rendered) and the missing-target note. The CM extension / PM
  // plugin ask for them via the nav callbacks; one surface at a time.
  const [linkPicker, setLinkPicker] = useState<EditorLinkPickerState | null>(null)
  const [linkPopover, setLinkPopover] = useState<EditorLinkPopoverState | null>(null)
  const [linkNote, setLinkNote] = useState<EditorLinkNoteState | null>(null)

  const wsRootRef = useRef(wsRoot)
  wsRootRef.current = wsRoot
  const rootPathRef = useRef(rootPath)
  rootPathRef.current = rootPath
  const projectIdRef = useRef(projectId)
  projectIdRef.current = projectId
  const linkNav = useRef<EditorLinkNav>({
    getContext: (): LinkContext => {
      const p = pathRef.current
      const wsRootAbs = wsRootRef.current ?? ''
      const rp = rootPathRef.current
      const projectRootAbs = rp ? `${wsRootAbs}/${rp}` : wsRootAbs
      let cwdAbs: string
      if (!p) {
        cwdAbs = projectRootAbs // unsaved doc — resolve relative to the project root
      } else if (p.startsWith('/')) {
        const i = p.lastIndexOf('/') // outside-workspace absolute path — its own directory
        cwdAbs = i > 0 ? p.slice(0, i) : '/'
      } else {
        const i = p.lastIndexOf('/') // ws-relative path — <wsRoot>/<its directory>
        const relDir = i >= 0 ? p.slice(0, i) : ''
        cwdAbs = relDir ? `${wsRootAbs}/${relDir}` : wsRootAbs
      }
      return { cwdAbs, projectRootAbs, wsRootAbs, scope: nameScopeOf(projectIdRef.current) }
    },
    onAmbiguous: (picker) => {
      setLinkPopover(null)
      setLinkNote(null)
      setLinkPicker(picker)
    },
    onPopover: (popover) => {
      setLinkNote(null)
      setLinkPopover(popover)
    },
    onMissing: (note) => {
      setLinkPopover(null)
      setLinkNote(note)
    }
  }).current

  // T-184 e2e hook (precedent: `__pomadeTermLinkResolve`): does a line of text hold a link that
  // RESOLVES on disk (i.e. would underline) in THIS doc's context? Lets specs assert the "no dead
  // links" invariant deterministically, using the pane's real resolution bases. Not app surface —
  // only the real Cmd+hover DOM decoration drives navigation. Keyed by tab id.
  useEffect(() => {
    const registry = window as unknown as {
      __pomadeEditorLinkResolve?: Record<string, (text: string) => Promise<boolean>>
    }
    const map = (registry.__pomadeEditorLinkResolve ??= {})
    map[tabId] = async (text: string) => {
      const ctx = linkNav.getContext()
      const results = await Promise.all(
        scanLineRegions(text).map((r) => resolveRegion(r, ctx))
      )
      return results.some((r) => r !== null)
    }
    return () => {
      delete map[tabId]
    }
  }, [tabId, linkNav])

  return { linkNav, linkPicker, setLinkPicker, linkPopover, setLinkPopover, linkNote, setLinkNote }
}
