// Pomade — E-054: the browser's glyphs (16px, the tab strip's stroke language).

function Glyph({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function PageFileIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M4 2.5h5L12 5.5v8H4zM9 2.5v3h3" />
    </Glyph>
  )
}

export function BackIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </Glyph>
  )
}

export function ForwardIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </Glyph>
  )
}

export function ReloadIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M12.7 6.5A5 5 0 1 0 13 8.8M13 3.5v3h-3" />
    </Glyph>
  )
}

/** Stop loading, and Close. */
export function CrossIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
    </Glyph>
  )
}

/** Open in default browser. */
export function OpenOutIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M6.5 4H4v8h8V9.5M9 3.5h3.5V7M12.3 3.7 7.5 8.5" />
    </Glyph>
  )
}

export function DevToolsIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3" />
    </Glyph>
  )
}

export function MoreIcon(): React.JSX.Element {
  return (
    <Glyph>
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth="2" />
    </Glyph>
  )
}

/** A web page: the address field's mark, and the tab's while its page has no icon. */
export function GlobeIcon(): React.JSX.Element {
  return (
    <Glyph>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M2.5 8h11M8 2.5c3 3.2 3 7.8 0 11M8 2.5c-3 3.2-3 7.8 0 11" />
    </Glyph>
  )
}
