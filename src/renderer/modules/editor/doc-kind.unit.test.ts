// Which extensions open in a tab: text and pictures do, binary containers do not.

import { describe, expect, it } from 'vitest'
import { opensInTab } from './doc-kind'

describe('opensInTab', () => {
  it.each(['a/logo.svg', 'a/LOGO.SVG', 'notes.md', 'src/app.ts', 'Makefile', 'data.csv', 'pic.png', 'pic.JPG', 'pic.avif', 'app.ico'])(
    '%s opens',
    (path) => {
      expect(opensInTab(path)).toBe(true)
    }
  )

  it.each(['a.icns', 'a.zip', 'doc.pdf', 'db.sqlite'])(
    '%s does not',
    (path) => {
      expect(opensInTab(path)).toBe(false)
    }
  )
})
