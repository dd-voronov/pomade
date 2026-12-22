import { SELECTION_TEXT_MAX } from 'pomade-kit/page-comments'
import { describe, expect, it, vi } from 'vitest'

import type { AgentInfo } from '@shared/types'
import { isToldSelection, menuImage, menuLink, pageMenuItems, type PageSpot } from './page-menu'

const WEB = 'https://example.com/garden'
const LOCAL = 'local-page://workspace/k/Users/me/report.html'

describe('menuLink', () => {
  it('takes web links from any page', () => {
    expect(menuLink('https://example.com/beds', WEB)).toBe('https://example.com/beds')
    expect(menuLink('http://localhost:5173/', LOCAL)).toBe('http://localhost:5173/')
    expect(menuLink('view-source:https://example.com/a.css', WEB)).toBe('view-source:https://example.com/a.css')
  })
  it('takes local files from a local page only, as file addresses', () => {
    expect(menuLink('local-page://workspace/k/Users/me/late.html', LOCAL)).toBe('file:///Users/me/late.html')
    expect(menuLink('file:///Users/me/late.html', LOCAL)).toBe('file:///Users/me/late.html')
    expect(menuLink('local-page://workspace/k/Users/me/late.html', WEB)).toBeNull()
    expect(menuLink('file:///etc/hosts', WEB)).toBeNull()
  })
  it('takes nothing else', () => {
    for (const url of ['', 'javascript:alert(1)', 'mailto:nora@example.com', 'view-source:file:///etc/hosts']) expect(menuLink(url, WEB)).toBeNull()
  })
})

describe('menuImage', () => {
  it("takes the web's images and the page's own; a local file only from a local page", () => {
    for (const url of ['https://example.com/a.png', 'data:image/png;base64,AA', 'blob:https://example.com/1']) expect(menuImage(url, WEB)).toBe(url)
    const file = 'local-page://workspace/k/Users/me/logo.svg'
    expect(menuImage(file, LOCAL)).toBe(file)
    expect(menuImage(file, WEB)).toBeNull()
    for (const url of ['file:///Users/me/logo.svg', 'data:text/html,x', '']) expect(menuImage(url, LOCAL)).toBeNull()
  })
})

describe('pageMenuItems', () => {
  const act = { edit: vi.fn(), openLink: vi.fn(), copyLink: vi.fn(), saveImage: vi.fn(), viewSource: vi.fn(), inspect: vi.fn() }
  const spot = (over: Partial<PageSpot> = {}): PageSpot => ({
    x: 0, y: 0, reported: { x: 1, y: 2 }, address: WEB, quote: null, selection: '', field: null, link: null, image: null, ...over
  })
  const labels = (s: PageSpot, actions = {}): unknown[] =>
    pageMenuItems(s, { ...act, ...actions }).map((i) => (i.separator ? '-' : i.disabled ? `(${String(i.label)})` : i.label))

  it('has groups only for what is under the pointer', () => {
    expect(labels(spot())).toEqual(['View page source', 'Inspect'])
    expect(labels(spot(), { viewSource: undefined })).toEqual(['Inspect'])
    expect(labels(spot({ selection: 'beans', link: WEB, image: WEB }))).toEqual([
      'Copy', '-', 'Open link in new tab', 'Copy link address', '-', 'Save image…', '-', 'View page source', 'Inspect'
    ])
  })
  it('hands what is quoted to an agent, next to Copy', () => {
    const agent = { id: 'claude', name: 'Claude', command: 'claude', kind: 'claude', resolved: true } as unknown as AgentInfo
    const quote = { copy: vi.fn(), agents: [agent], newChat: vi.fn() }
    expect(labels(spot({ selection: 'beans', link: WEB }), { quote }).slice(0, 4)).toEqual(['Copy', 'Copy for agent', 'New agent chat', '-'])
    expect(labels(spot(), { quote }).slice(0, 3)).toEqual(['Copy for agent', 'New agent chat', '-'])
    const chat = pageMenuItems(spot(), { ...act, quote }).find((i) => i.label === 'New agent chat')
    chat?.submenu?.[0].onSelect?.()
    expect(quote.newChat).toHaveBeenCalledWith(agent)
  })
  it('offers in a field only what the field can do', () => {
    const field = { cut: true, copy: true, paste: true }
    expect(labels(spot({ field, selection: 'beans' })).slice(0, 3)).toEqual(['Cut', 'Copy', 'Paste'])
    expect(labels(spot({ field })).slice(0, 3)).toEqual(['(Cut)', '(Copy)', 'Paste'])
    expect(labels(spot({ field: { cut: false, copy: true, paste: false }, selection: 'beans' })).slice(0, 3)).toEqual(['(Cut)', 'Copy', '(Paste)'])
  })
})

describe('isToldSelection', () => {
  it('is the selection told of when the words are the same, whatever the spaces', () => {
    expect(isToldSelection('Plant the beans late.', 'Plant the beans late.')).toBe(true)
    expect(isToldSelection('\nPlant the\n beans late. \n', 'Plant the beans late.')).toBe(true)
  })
  it('is not another selection, such as the word macOS selects as the menu opens', () => {
    expect(isToldSelection('Beds', 'Plant the beans late.')).toBe(false)
    expect(isToldSelection('Plant', 'Plant the beans late.')).toBe(false)
    expect(isToldSelection('Plant the beans late. Beds', 'Plant the beans late.')).toBe(false)
    expect(isToldSelection('', '')).toBe(false)
  })
  it('is a long selection the script cut, by its start', () => {
    const told = 'a'.repeat(SELECTION_TEXT_MAX)
    expect(isToldSelection(`${told} and more`, told)).toBe(true)
    expect(isToldSelection(`b${told}`, told)).toBe(false)
  })
})
