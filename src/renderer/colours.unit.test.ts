import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { expect, it } from 'vitest'

/** Files that name colours of their own, and why. */
const OWN: Record<string, string> = {
  'tokens.css': "Diamond light's colours",
  'modules/settings/ThemePreview.module.css': 'the made-up wallpaper behind a see-through preview',
  'modules/editor/ColorPickerPopover.module.css': 'the colour field and its handle, the same over any colour'
}

/** A mask's black and white say what shows, not a colour. */
const MASKS = [/mask(-image)?:[^;]*;/g, /<mask[\s\S]*?<\/mask>/g]
const LITERAL = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgb|hsl)a?\(\s*\d/gi

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]))
}

function literals(file: string): string[] {
  let text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  if (!file.endsWith('.css')) text = text.replace(/(^|\s)\/\/.*$/gm, '')
  for (const mask of MASKS) text = text.replace(mask, '')
  return text.match(LITERAL) ?? []
}

it('no style or component names a colour: all are tokens, which a theme replaces', () => {
  const found = files(__dirname)
    .filter((file) => /\.(css|tsx?)$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => [relative(__dirname, file), literals(file)] as const)
    .filter(([, colours]) => colours.length > 0)
  expect(Object.fromEntries(found.filter(([file]) => !(file in OWN)))).toEqual({})
  // A file that no longer needs its leave is off the list.
  expect(found.map(([file]) => file).filter((file) => file in OWN).sort()).toEqual(Object.keys(OWN).sort())
})
