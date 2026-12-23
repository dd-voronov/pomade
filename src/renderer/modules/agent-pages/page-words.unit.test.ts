// Pomade — T-421: what the view of an agent's page says, from the page's state.

import { describe, expect, it } from 'vitest'

import type { AgentPage, OpenAgentPage } from '@shared/agent-pages'
import { addressText, askWish, cannotShow, holderOf, lockedBecause, pageTitleOf, refusedWords, signedInWords, stoppedWords } from './page-words'

const handle = { session: 's', generation: 1 }
const open = (more: Partial<OpenAgentPage> = {}): OpenAgentPage => ({
  state: 'open',
  handle,
  site: 'shop.example',
  url: 'https://shop.example/cart',
  title: 'Cart',
  ...more
})
const page = (browser: AgentPage['browser'], working = false): AgentPage => ({ appId: 'a', key: 'k', title: 'Seeds', projectId: 'p', working, browser })
const stopped = { state: 'stopped', handle, site: 'shop.example', url: 'https://shop.example/', stopped: 'idle', at: '2026-05-04T10:00:00Z' } as const

describe('who has the page', () => {
  it('names one holder for every state', () => {
    expect(holderOf(null)).toBe('none')
    expect(holderOf(page(stopped))).toBe('stopped')
    expect(holderOf(page(open(), true))).toBe('agent')
    expect(holderOf(page(open()))).toBe('rest')
    // The user's part counts before the agent's turn.
    expect(holderOf(page(open({ control: 'waiting' }), true))).toBe('help')
    expect(holderOf(page(open({ control: 'taking' }), true))).toBe('finishing')
    expect(holderOf(page(open({ control: 'user' }), true))).toBe('user')
  })

  it('says why the bar is locked, and nothing where there is no page to take', () => {
    expect(lockedBecause('agent')).toBe(' · the agent is using the page')
    expect(lockedBecause('help')).toBe(' · take control first')
    expect(lockedBecause('stopped')).toBe('')
  })
})

describe('the title and the address', () => {
  it('titles the tab by the page, by its site without a title, and not at all once it stopped', () => {
    expect(pageTitleOf(null)).toBe('New page')
    expect(pageTitleOf(page(open()))).toBe('Cart')
    expect(pageTitleOf(page(open({ title: ' ' })))).toBe('shop.example')
    expect(pageTitleOf(page(stopped))).toBeNull()
  })

  it('leaves out what goes without saying, and keeps plain http of a website', () => {
    expect(addressText('https://shop.example/')).toBe('shop.example')
    expect(addressText('https://shop.example/a?b=1')).toBe('shop.example/a?b=1')
    expect(addressText('http://localhost:5173/cart')).toBe('localhost:5173/cart')
    expect(addressText('http://127.0.0.1:5173/')).toBe('127.0.0.1:5173')
    expect(addressText('http://shop.example/')).toBe('http://shop.example')
    expect(addressText('https://shop.example/%D1%81%D0%B0%D0%B4')).toBe('shop.example/сад')
    expect(addressText('about:blank')).toBe('')
    expect(addressText('')).toBe('')
  })
})

describe('why there is nothing to see', () => {
  it('tells every stop apart', () => {
    const words = (s: Parameters<typeof stoppedWords>[0]): string => stoppedWords(s, 'Crew')
    const all = [
      words({ stopped: 'user' }),
      words({ stopped: 'agent' }),
      words({ stopped: 'app' }),
      words({ stopped: 'idle' }),
      words({ stopped: 'gone' }),
      words({ stopped: 'gone', quit: true })
    ]
    expect(all).toEqual([
      'You stopped this page',
      'The agent stopped this page',
      'Crew stopped this page',
      'This page was not used for 30 minutes, so it stopped',
      'This page crashed',
      'This page stopped when Pomade quit'
    ])
  })

  it('offers plain http only to the user who has the page', () => {
    expect(cannotShow(open({ blocked: 'insecure' }), true)?.action).toBeUndefined()
    expect(cannotShow(open({ blocked: 'insecure', control: 'user' }), false)?.action).toBe('http')
    expect(cannotShow(open({ blocked: 'private', control: 'user' }), false)?.action).toBeUndefined()
    expect(cannotShow(open({ unanswered: true, control: 'user' }), false)?.action).toBe('reload')
    expect(cannotShow(open({ unanswered: true }), true)?.hint).toContain('The agent is working now.')
    expect(cannotShow(open(), true)).toBeNull()
  })

  it('names what a site did not get', () => {
    expect(refusedWords(open())).toBeNull()
    expect(refusedWords(open({ passkeyRefused: 'bank.example' }))).toContain('bank.example asked for a passkey')
    expect(refusedWords(open({ appRefused: 'bank.example' }))).toContain('bank.example tried to open another app')
    expect(askWish('camera-microphone')).toBe('use your camera and microphone')
    expect(askWish('clipboard')).toBe('read your clipboard')
  })
})

describe('when a sign-in was kept', () => {
  const now = new Date(2026, 11, 23, 12)
  it('says today, the day, and the year of an earlier one', () => {
    expect(signedInWords(new Date(2026, 11, 23, 1).toISOString(), now)).toBe('signed in today')
    expect(signedInWords(new Date(2026, 11, 14, 9).toISOString(), now)).toBe('signed in 14 Dec')
    expect(signedInWords(new Date(2025, 11, 14, 9).toISOString(), now)).toBe('signed in 14 Dec 2025')
  })
})
