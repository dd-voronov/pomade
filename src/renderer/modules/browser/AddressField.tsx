// Pomade — E-054: the address field of the browser bar. The address is always visible; while the field is
// being edited it shows the typed text, and the page's address again once a page answers or Escape is
// pressed.
//
// While the Owner types, the visited pages that fit are listed under the field, over the page. The field
// keeps the keyboard and the typed text; the arrow keys pick a page. Until one is picked, Enter goes to
// what was typed.

import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'

import { parseFileAddress } from '@shared/local-pages'
import { readableAddress, type VisitedPage } from '@shared/visited-pages'
import { OVERLAY_MARGIN, useClampedPosition } from '../../hooks/use-clamped-position'
import { GlobeIcon, PageFileIcon } from './icons'
import styles from './BrowserPane.module.css'

export interface AddressFieldHandle {
  /** Focus the address field and select its text. */
  focusAddress: () => void
}

/** The narrowest the list gets under a short field. */
const LIST_MIN_WIDTH = 320

interface Suggestions {
  pages: VisitedPage[]
  /** The field's box in the window. */
  under: { left: number; bottom: number; width: number }
}

export const AddressField = forwardRef<
  AddressFieldHandle,
  {
    /** The page's address. */
    shown: string
    localFile: boolean
    /** Go to this text. */
    onSubmit: (text: string) => void
    /** Escape in an unedited field. */
    onLeave: () => void
  }
>(function AddressField({ shown, localFile, onSubmit, onLeave }, handle): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null)
  /** The picked suggestion; -1 for none. */
  const [picked, setPicked] = useState(-1)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const boxRef = useRef<HTMLLabelElement | null>(null)
  const listId = useId()
  /** The latest question to main: an answer to an earlier one, or after the list closed, is dropped. */
  const asked = useRef(0)

  useImperativeHandle(handle, () => ({
    focusAddress: () => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }))

  // The page moved on: typed text stays only while the field has focus.
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(null)
  }, [shown])

  const closeList = (): void => {
    asked.current++
    setSuggestions(null)
    setPicked(-1)
  }

  const suggest = async (text: string): Promise<void> => {
    const seq = ++asked.current
    setPicked(-1)
    const pages = text.trim() ? await window.pomade.browser.suggestPages(text).catch(() => []) : []
    const box = boxRef.current?.getBoundingClientRect()
    if (seq !== asked.current || !box) return
    setPicked(-1)
    setSuggestions(pages.length > 0 ? { pages, under: { left: box.left, bottom: box.bottom, width: box.width } } : null)
  }

  // The bar changes under an open list (a page's button comes or goes, a panel is resized).
  const open = !!suggestions
  useEffect(() => {
    const field = boxRef.current
    if (!open || !field) return
    const observer = new ResizeObserver(() => {
      const { left, bottom, width } = field.getBoundingClientRect()
      setSuggestions((s) =>
        !s || (s.under.left === left && s.under.width === width) ? s : { ...s, under: { left, bottom, width } }
      )
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [open])

  const go = (text: string): void => {
    closeList()
    setDraft(null)
    onSubmit(text)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') {
      e.preventDefault()
      go(suggestions?.pages[picked]?.url ?? draft ?? shown)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return
      if (suggestions) {
        e.preventDefault()
        // Past either end lies the typed text, picked as -1.
        const places = suggestions.pages.length + 1
        setPicked(((picked + 1 + (e.key === 'ArrowDown' ? 1 : -1) + places) % places) - 1)
      } else if (draft !== null && e.key === 'ArrowDown') {
        e.preventDefault()
        void suggest(draft)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (suggestions) {
        closeList()
      } else if (draft !== null && draft !== shown) {
        closeList()
        setDraft(null)
        requestAnimationFrame(() => inputRef.current?.select())
      } else {
        closeList()
        setDraft(null)
        onLeave()
      }
    }
  }

  return (
    <>
      <label ref={boxRef} className={styles.address}>
        <span className={styles.addressIcon}>{localFile ? <PageFileIcon /> : <GlobeIcon />}</span>
        <input
          ref={inputRef}
          className={styles.addressInput}
          data-testid="browser-address"
          role="combobox"
          aria-label="Address"
          aria-autocomplete="list"
          aria-expanded={!!suggestions}
          aria-controls={suggestions ? listId : undefined}
          aria-activedescendant={picked >= 0 ? `${listId}-${picked}` : undefined}
          placeholder="Search or enter an address"
          spellCheck={false}
          autoComplete="off"
          value={draft ?? shown}
          onChange={(e) => {
            setDraft(e.target.value)
            void suggest(e.target.value)
          }}
          onFocus={(e) => e.currentTarget.select()}
          onMouseDown={(e) => {
            // The first click selects the whole address; the next one places the caret.
            if (document.activeElement === e.currentTarget) return
            e.preventDefault()
            e.currentTarget.focus()
          }}
          onBlur={() => {
            closeList()
            if (draft === shown) setDraft(null)
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      {suggestions && <SuggestionList id={listId} {...suggestions} picked={picked} onChoose={go} onClose={closeList} />}
    </>
  )
})

function SuggestionList({
  id,
  pages,
  under,
  picked,
  onChoose,
  onClose
}: Suggestions & { id: string; picked: number; onChoose: (url: string) => void; onClose: () => void }): React.JSX.Element {
  const top = under.bottom + 2
  const { ref, left } = useClampedPosition<HTMLDivElement>(under.left, top, under.width)

  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const close = (): void => closeRef.current()
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [])

  useLayoutEffect(() => {
    if (picked >= 0) ref.current?.children[picked]?.scrollIntoView({ block: 'nearest' })
  }, [picked, ref])

  return (
    <div
      ref={ref}
      id={id}
      role="listbox"
      aria-label="Visited pages"
      data-testid="browser-suggestions"
      className={styles.suggestions}
      style={{
        left,
        top,
        width: Math.max(under.width, LIST_MIN_WIDTH),
        maxWidth: `calc(100vw - ${2 * OVERLAY_MARGIN}px)`,
        maxHeight: `calc(100vh - ${top + OVERLAY_MARGIN}px)`
      }}
      // The field keeps the keyboard.
      onMouseDown={(e) => e.preventDefault()}
    >
      {pages.map(({ url, title }, i) => (
        <div
          key={url}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === picked}
          data-testid="browser-suggestion"
          className={styles.suggestion}
          onClick={() => onChoose(url)}
        >
          <span className={styles.addressIcon}>{parseFileAddress(url) ? <PageFileIcon /> : <GlobeIcon />}</span>
          {title && <span className={styles.suggestionTitle}>{title}</span>}
          <span className={styles.suggestionAddress}>{readableAddress(url)}</span>
        </div>
      ))}
    </div>
  )
}
