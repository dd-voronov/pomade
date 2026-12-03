// T-306 — which extensions the editor opens: text images (svg) open from every opener; raster
// images and binary containers do not.

import { describe, expect, it } from 'vitest'
import { opensInEditor } from './doc-kind'

describe('opensInEditor', () => {
  it.each(['a/logo.svg', 'a/LOGO.SVG', 'notes.md', 'src/app.ts', 'Makefile', 'data.csv'])(
    '%s opens in the editor',
    (path) => {
      expect(opensInEditor(path)).toBe(true)
    }
  )

  it.each(['pic.png', 'pic.JPG', 'pic.jpeg', 'pic.gif', 'pic.webp', 'pic.bmp', 'a.zip', 'doc.pdf', 'db.sqlite'])(
    '%s does not',
    (path) => {
      expect(opensInEditor(path)).toBe(false)
    }
  )
})
