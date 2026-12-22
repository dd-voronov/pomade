// T-390 — which pages take comments, and what a review of one is keyed by.
import { describe, expect, it } from 'vitest'

import { localPageUrl } from './local-pages'
import { commentedPage } from './page-comments'

describe('commentedPage', () => {
  it('a local html file, by its path, from both of its addresses', () => {
    const file = { kind: 'file', path: '/Users/me/spring yield.html' }
    expect(commentedPage('file:///Users/me/spring%20yield.html?a=1#costs')).toEqual(file)
    expect(commentedPage(localPageUrl('w1', 'key', '/Users/me/spring yield.html', '#costs'))).toEqual(file)
    expect(commentedPage('file:///Users/me/notes.txt')).toBeNull()
  })

  it.each([
    ['http://localhost:5173/beds?tab=2#late', 'http://localhost:5173/beds'],
    ['https://localhost/', 'https://localhost/'],
    ['http://LOCALHOST:3000', 'http://localhost:3000/'],
    ['http://garden.localhost:8080/a%20b', 'http://garden.localhost:8080/a%20b'],
    ['http://127.0.0.1:4000/x', 'http://127.0.0.1:4000/x'],
    ['http://[::1]:4000/x', 'http://[::1]:4000/x'],
    ['http://nora:secret@localhost:5173/beds', 'http://localhost:5173/beds']
  ])('a site running on this Mac: %s', (address, key) => {
    expect(commentedPage(address)).toEqual({ kind: 'page', address: key })
  })

  it.each([
    'https://example.com/',
    'http://localhost.evil.com/',
    'http://localhost@evil.com/',
    'http://localhost:x@evil.com/',
    'http://evillocalhost/',
    'http://127.0.0.1.evil.com/',
    'http://127.0.0.2/',
    'http://192.168.0.5:3000/',
    'http://evil.com/localhost',
    'http://evil.com/?x=http://localhost/',
    'view-source:http://localhost:5173/',
    'about:blank',
    'data:text/html,localhost',
    'http://',
    ''
  ])('no other page: %s', (address) => {
    expect(commentedPage(address)).toBeNull()
  })
})
