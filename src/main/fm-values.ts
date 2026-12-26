// Pomade — the values a text property can be picked from in the Properties panel: which values the
// line parse of a document yields, when a property's values repeat enough to be offered, and in
// which order. Pure logic; `fm-index.ts` reads the documents.

/** A longer value is free text: never offered, though it counts as a value that does not repeat. */
const MAX_VALUE_LENGTH = 40
/** The most values one list offers. */
const MAX_VALUES = 100
/** From this many documents on, a folder tells by itself whether its values repeat. */
const FOLDER_DECIDES_FROM = 8

/** One text property of one document; `null` is a value too long to offer. */
export interface TextProp {
  key: string
  value: string | null
}

/** The lines between a document's leading `---` and the closing `---` or `...`; `null` when it has
 *  no such block. */
export function frontmatterLines(text: string): string[] | null {
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) return null
  const lines: string[] = []
  let at = text.indexOf('\n') + 1
  while (at < text.length) {
    const nl = text.indexOf('\n', at)
    const line = text.slice(at, nl < 0 ? text.length : nl).replace(/\r$/, '')
    if (line === '---' || line === '...') return lines
    if (nl < 0) return null
    lines.push(line)
    at = nl + 1
  }
  return null
}

const TOP_KEY_RE = /^(?!-(?:\s|$))([^\s#][^:]*?):(?:\s|$)/
const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ].*)?$/
const BOOL_OR_NULL_RE = /^(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)$/
// A plain scalar never starts with these: a list, map, anchor, alias, tag, block scalar or an
// unclosed quote.
const NOT_PLAIN_START_RE = /^(?:[[\]{}&*!|>'"%@`,#]|[-?](?:\s|$))/

/** The scalar after `key:` as the Properties panel shows it on a text or number row; `null` when
 *  the row would be of another type, or empty. */
function shownText(afterColon: string): string | null {
  const raw = afterColon.replace(/\s+#.*$/, '').trim()
  let text: string
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    text = raw.slice(1, -1).replaceAll("''", "'")
  } else if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      text = String(JSON.parse(raw))
    } catch {
      return null
    }
  } else {
    if (NOT_PLAIN_START_RE.test(raw) || /:(?:\s|$)/.test(raw)) return null
    text = raw
  }
  // A quoted `"true"` or `"2026-01-05"` is left out too: a pick writes it plain, and the row would
  // turn into a checkbox or a date.
  if (text.trim() === '' || text.includes('\n') || BOOL_OR_NULL_RE.test(text) || DATE_RE.test(text)) {
    return null
  }
  return text
}

/** Whether the value of the key on line `i` runs over the lines below it. */
function continues(lines: readonly string[], i: number): boolean {
  for (let j = i + 1; j < lines.length; j++) {
    const line = lines[j].trim()
    if (line === '' || line.startsWith('#')) continue
    return /^(?:\s|-(?:\s|$))/.test(lines[j])
  }
  return false
}

/** The text and number properties of a frontmatter block that sit on one line. */
export function textProps(lines: readonly string[]): TextProp[] {
  const props: TextProp[] = []
  for (let i = 0; i < lines.length; i++) {
    const rawKey = TOP_KEY_RE.exec(lines[i])?.[1]
    if (rawKey === undefined || continues(lines, i)) continue
    const value = shownText(lines[i].slice(lines[i].indexOf(':') + 1))
    if (value === null) continue
    const key = rawKey.trim().replace(/^(["'])(.*)\1$/, '$2')
    props.push({ key, value: value.length > MAX_VALUE_LENGTH ? null : value })
  }
  return props
}

type Values = readonly (string | null)[]

function countValues(values: Values): Map<string, number> {
  const counts = new Map<string, number>()
  for (const v of values) if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1)
  return counts
}

/** Whether a property behaves like a choice from a set: at least half of the documents share their
 *  value with another one. Takes one value per document. */
export function valuesRepeat(values: Values): boolean {
  let shared = 0
  for (const n of countValues(values).values()) if (n > 1) shared += n
  return shared > 0 && shared * 2 >= values.length
}

function mostUsedFirst(values: Values): string[] {
  return [...countValues(values)]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en', { numeric: true }))
    .map(([v]) => v)
}

/** The values to offer for one property of a document, each argument one value per document.
 *  Values of the same folder come first, then the rest of the workspace. A property whose values
 *  rarely repeat gets none: a folder with enough documents decides that alone, a smaller one is
 *  helped by the rest of the workspace. The rest adds its values only when they repeat there. */
export function valuesToOffer(docs: {
  /** The document's own value; it counts for the rule and is not offered on its own account. */
  own: Values
  /** The other documents of its folder. */
  folder: Values
  /** The documents of every other folder. */
  rest: Values
}): string[] {
  const inFolder = [...docs.own, ...docs.folder]
  const folderRepeats = valuesRepeat(inFolder)
  const restRepeats = valuesRepeat(docs.rest)
  if (!folderRepeats && (!restRepeats || inFolder.length >= FOLDER_DECIDES_FROM)) return []
  const near = mostUsedFirst(docs.folder)
  const far = restRepeats ? mostUsedFirst(docs.rest) : []
  return [...new Set([...near, ...far])].slice(0, MAX_VALUES)
}
