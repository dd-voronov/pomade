import { describe, expect, it } from 'vitest'

import {
  clipMessage,
  MESSAGE_MAX,
  permissionWish,
  siteKey,
  siteName,
  wantsOwnWindow,
  windowTitle
} from './page-questions'

const SITE = 'https://quizlab.example/login'
const LOCAL = 'local-page://workspace/key/Users/me/report.html'

describe('wantsOwnWindow', () => {
  const ask = (url: string, features = '', disposition = 'foreground-tab', opener = SITE): boolean =>
    wantsOwnWindow({ url, features, disposition }, opener)

  it('a window asked for by its features', () => {
    expect(ask('https://id.example/', 'width=480,height=600', 'new-window')).toBe(true)
    expect(ask('http://localhost:3000/', 'popup', 'new-window')).toBe(true)
  })
  it('a blank window the page sends somewhere next', () => {
    expect(ask('about:blank')).toBe(true)
    expect(ask('')).toBe(true)
  })
  it('links and plain requests are ordinary', () => {
    expect(ask('https://id.example/')).toBe(false)
    expect(ask('https://id.example/', '', 'background-tab')).toBe(false)
    // Shift+click on a link.
    expect(ask('https://id.example/', '', 'new-window')).toBe(false)
  })
  it('a request without its opener is ordinary', () => {
    expect(ask('https://id.example/', 'noopener,width=300', 'new-window')).toBe(false)
    expect(ask('https://id.example/', 'width=300, noreferrer', 'new-window')).toBe(false)
    expect(ask('https://id.example/', 'width=300,noopener=0', 'new-window')).toBe(true)
  })
  it('never a local page or another scheme, and no blank window for a local page', () => {
    expect(ask(LOCAL, 'width=300', 'new-window', LOCAL)).toBe(false)
    expect(ask('pomade-app://planner/', 'width=300', 'new-window')).toBe(false)
    expect(ask('javascript:alert(1)', 'width=300', 'new-window')).toBe(false)
    expect(ask('about:blank', '', 'foreground-tab', LOCAL)).toBe(false)
    expect(ask('https://id.example/', 'width=300', 'new-window', LOCAL)).toBe(true)
  })
})

describe('sites', () => {
  it('a website is its origin, a local page its file', () => {
    expect(siteKey('https://quizlab.example/', SITE)).toBe('https://quizlab.example')
    expect(siteKey('http://localhost:3000/', 'http://localhost:3000/a')).toBe('http://localhost:3000')
    expect(siteKey('local-page://workspace', LOCAL)).toBe('file:///Users/me/report.html')
    expect(siteKey('', '')).toBeNull()
    expect(siteKey('null', 'about:blank')).toBeNull()
    expect(siteKey('local-page://workspace', 'about:blank')).toBeNull()
  })
  it('names', () => {
    expect(siteName('https://quizlab.example')).toBe('quizlab.example')
    expect(siteName('http://quizlab.example')).toBe('http://quizlab.example')
    expect(siteName('http://localhost:3000')).toBe('localhost:3000')
    expect(siteName('file:///Users/me/report.html')).toBe('report.html')
  })
  it('what a site wants', () => {
    expect(permissionWish(['microphone'])).toBe('use your microphone')
    expect(permissionWish(['camera', 'microphone'])).toBe('use your camera and microphone')
    expect(permissionWish(['location'])).toBe('know your location')
  })
})

describe('windowTitle', () => {
  it('is the address without its query', () => {
    expect(windowTitle('https://id.example/sign-in?state=abc#x')).toBe('https://id.example/sign-in')
    expect(windowTitle('https://id.example/')).toBe('https://id.example')
    expect(windowTitle('about:blank')).toBe('Blank page')
  })
  it('a long host keeps its end', () => {
    const title = windowTitle(`https://accounts.quizlab.example.${'a'.repeat(60)}.evil.example/`)
    expect(title.startsWith('https://…')).toBe(true)
    expect(title.endsWith('.evil.example')).toBe(true)
  })
})

it('clipMessage keeps a page from filling the pane', () => {
  expect(clipMessage('hi')).toBe('hi')
  expect(clipMessage('x'.repeat(MESSAGE_MAX + 5))).toHaveLength(MESSAGE_MAX + 1)
})
