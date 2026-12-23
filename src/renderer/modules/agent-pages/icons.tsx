// Pomade — T-421: the glyphs of agents' pages, in the tab strip's stroke language.

import { useId } from 'react'

/** A web page with the agent's star on it: the tab of an agent's page. */
export function AgentPageIcon(): React.JSX.Element {
  const room = useId().replace(/:/g, '')
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" strokeLinecap="round" aria-hidden="true">
      {/* The globe leaves the star its room: nothing is painted between them, on any background. */}
      <mask id={room}>
        <rect width="16" height="16" fill="#fff" />
        <circle cx="11.6" cy="11.6" r="4.4" fill="#000" />
      </mask>
      <g stroke="currentColor" strokeWidth="1.3" mask={`url(#${room})`}>
        <circle cx="6.5" cy="6.5" r="5" />
        <path d="M1.5 6.5h10M6.5 1.5c2.7 2.9 2.7 7.1 0 10M6.5 1.5c-2.7 2.9-2.7 7.1 0 10" />
      </g>
      <path stroke="var(--badge-fg)" strokeWidth="1.5" d="M11.6 8.4v6.4M8.7 9.9l5.8 3.4M14.5 9.9l-5.8 3.4" />
    </svg>
  )
}

/** The agent's star alone, small: the popup's label. */
export function AgentStar(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M8 2.4v11.2M2.9 4.9l10.2 6.2M13.1 4.9 2.9 11.1" />
    </svg>
  )
}
