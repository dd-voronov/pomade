import { describe, expect, it } from 'vitest'

import { builtFlavor, commandHome, commandUserData, flavorHome, flavorUserData, isFlavorsPlace } from './pomade-homes'

const HOME = '/Users/u'
const APP_DATA = '/Users/u/Library/Application Support'

describe("each Pomade's places", () => {
  it('stable ~/.pomade and …/Pomade, dev ~/.pomade-dev and …/pomade-dev', () => {
    expect(flavorHome('stable', HOME)).toBe('/Users/u/.pomade')
    expect(flavorHome('dev', HOME)).toBe('/Users/u/.pomade-dev')
    expect(flavorUserData('stable', APP_DATA)).toBe('/Users/u/Library/Application Support/Pomade')
    expect(flavorUserData('dev', APP_DATA)).toBe('/Users/u/Library/Application Support/pomade-dev')
  })

  it('a place is at or inside the home or user data, case-insensitive; a lookalike is not', () => {
    expect(isFlavorsPlace('/Users/u/.pomade/bin', 'stable', HOME, APP_DATA)).toBe(true)
    expect(isFlavorsPlace('/users/U/.POMADE', 'stable', HOME, APP_DATA)).toBe(true)
    expect(isFlavorsPlace('/Users/u/Library/Application Support/pomade/run', 'stable', HOME, APP_DATA)).toBe(true)
    expect(isFlavorsPlace('/Users/u/.pomade-dev', 'stable', HOME, APP_DATA)).toBe(false)
    expect(isFlavorsPlace('/Users/u/Library/Application Support/pomade-dev', 'stable', HOME, APP_DATA)).toBe(false)
    expect(isFlavorsPlace('/Users/u/.pomade', 'dev', HOME, APP_DATA)).toBe(false)
  })
})

describe('the folder a command targets', () => {
  // [inherited POMADE_HOME, --stable?, target]
  it.each([
    [undefined, false, '/Users/u/.pomade-dev'],
    [undefined, true, '/Users/u/.pomade'],
    // A terminal of the installed Pomade: a dev command ignores it.
    ['/Users/u/.pomade', false, '/Users/u/.pomade-dev'],
    ['/Users/u/.pomade', true, '/Users/u/.pomade'],
    // A terminal of a dev Pomade: --stable ignores it.
    ['/Users/u/.pomade-dev', false, '/Users/u/.pomade-dev'],
    ['/Users/u/.pomade-dev', true, '/Users/u/.pomade'],
    // Another home (a test's, a shim's): kept.
    ['/var/folders/x/T/home', false, '/var/folders/x/T/home'],
    ['/var/folders/x/T/home', true, '/var/folders/x/T/home'],
    ['  ', false, '/Users/u/.pomade-dev']
  ] as const)('POMADE_HOME=%s, stable %s → %s', (inherited, stable, want) => {
    expect(commandHome({ POMADE_HOME: inherited }, stable ? 'stable' : 'dev', HOME, APP_DATA)).toBe(want)
  })

  it.each([
    [undefined, false, '/Users/u/Library/Application Support/pomade-dev'],
    [undefined, true, '/Users/u/Library/Application Support/Pomade'],
    ['/Users/u/Library/Application Support/Pomade', false, '/Users/u/Library/Application Support/pomade-dev'],
    ['/Users/u/Library/Application Support/pomade-dev', true, '/Users/u/Library/Application Support/Pomade'],
    ['/var/folders/x/T/ud', false, '/var/folders/x/T/ud']
  ] as const)('POMADE_USER_DATA=%s, stable %s → %s', (inherited, stable, want) => {
    expect(commandUserData({ POMADE_USER_DATA: inherited }, stable ? 'stable' : 'dev', HOME, APP_DATA)).toBe(want)
  })
})

describe('the Pomade a built command belongs to', () => {
  it.each([
    ['/Applications/Pomade.app/Contents/Resources/app.asar/out/main', 'stable'],
    ['/Users/u/Apps/Pomade.app/Contents/Resources/app/out/main', 'stable'],
    ['/Users/u/src/Pomade/out/main', 'dev'],
    // A checkout under a folder that only looks like a bundle's resources.
    ['/Users/u/Resources/apps/Pomade/out/main', 'dev'],
    ['/Users/u/Resources/app.asar-notes/out/main', 'dev']
  ] as const)('%s → %s', (dir, want) => {
    expect(builtFlavor(dir)).toBe(want)
  })
})
