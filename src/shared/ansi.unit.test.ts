import { describe, expect, it } from 'vitest'

import { ansiColours, type AnsiName } from './ansi'
import { contrast } from './colour'
import { themeDef, THEMES } from './themes'

describe.each(THEMES.map((t) => [t.name, t.id] as const))('%s', (_name, id) => {
  const { base, seed } = themeDef(id)

  it("a program's colours read 4.5:1 on the terminal, black in a dark theme aside", () => {
    for (const [name, colour] of Object.entries(ansiColours(id)) as [AnsiName, string][]) {
      if (base === 'dark' && name === 'black') continue
      expect(contrast(colour, seed.raised), name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('all sixteen are different', () => {
    expect(new Set(Object.values(ansiColours(id))).size).toBe(16)
  })
})
