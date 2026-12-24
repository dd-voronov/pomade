import { expect, it } from 'vitest'

import { createCopiedFiles } from './copied-files'

it('knows the files by their text until another copy', () => {
  const copied = createCopiedFiles()
  const paths = ['/ws/a.png', '/ws/b c.pdf']
  expect(copied.of('')).toBeNull()
  const text = copied.put(paths)
  expect(text).toBe('/ws/a.png\n/ws/b c.pdf')
  expect(copied.of(text)).toEqual(paths)
  expect(copied.of('/ws/a.png')).toBeNull()
  copied.forget()
  expect(copied.of(text)).toBeNull()
})
