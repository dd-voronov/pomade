// T-423 — the words of an In progress row's session: they follow the order a click goes in.
import { describe, expect, it } from 'vitest'

import { sessionClick } from './session-click'

const apps = [
  { id: 'harbor', name: 'Harbor', unavailable: null },
  { id: 'broken', name: 'Broken', unavailable: 'No entry file' }
]
const page = { tab: { route: 'cards/QUIZ-3' } }
const closed = { live: 'closed', reported: null } as const

describe('what a click on the session does', () => {
  it('a tab that shows it, whoever runs it', () => {
    expect(sessionClick(closed, true, apps)).toEqual({ verb: 'Go to', how: 'click it to go to its tab' })
    expect(sessionClick({ live: 'working', reported: { app: 'harbor', page } }, true, apps).how).toBe('click it to go to its tab')
  })

  it('the page of the app that runs it, live or not', () => {
    for (const live of ['working', 'closed'] as const)
      expect(sessionClick({ live, reported: { app: 'harbor', page } }, false, apps)).toEqual({ verb: 'Open', how: 'click it to open its page in Harbor' })
  })

  it('nothing to open: no page, or its app is not there', () => {
    const how = (app: string | null, p: typeof page | null): string => sessionClick({ live: 'closed', reported: { app, page: p } }, false, apps).how
    expect(how('harbor', null)).toBe('it belongs to Harbor, which named no page for it')
    expect(how(null, page)).toBe('it belongs to another app, which named no page for it')
    expect(how('gone', page)).toBe('it belongs to gone, which is not available')
    expect(how('broken', page)).toBe('it belongs to Broken, which is not available')
  })

  it('an ordinary session: a resume, or that it runs without a tab', () => {
    expect(sessionClick(closed, false, apps)).toEqual({ verb: 'Resume', how: 'click it to resume it in a new tab' })
    expect(sessionClick({ live: 'working', reported: null }, false, apps)).toEqual({ verb: '', how: 'it runs without a tab' })
  })
})
