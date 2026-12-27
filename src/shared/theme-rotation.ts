// Pomade — themes take turns: when the next one comes, and which it is. Pure; `main/theme-rotation.ts`
// owns the clock, Settings ▸ Appearance ▸ Rotate the choices.
//
// A turn starts on a day of the calendar, kept as that day's name and not as a moment: the next one comes
// whole calendar steps later at `TURN_HOUR` by the clock on the wall, whatever the Mac's time zone is by
// then and however late in the day the turn before came.

import { THEMES, themeDef, type ThemeId } from './themes'

export const ROTATION_PERIODS = ['day', 'week', 'two-weeks', 'month'] as const
export type RotationPeriod = (typeof ROTATION_PERIODS)[number]

export const ROTATION_ORDERS = ['listed', 'random'] as const
export type RotationOrder = (typeof ROTATION_ORDERS)[number]

/** What the user chooses. */
export interface RotationChoices {
  every: RotationPeriod
  order: RotationOrder
  /** The themes that take part, in the order of `THEMES`. */
  themes: readonly ThemeId[]
}

export interface ThemeRotation extends RotationChoices {
  on: boolean
  /** The local day the theme in use started its turn, `YYYY-MM-DD`; '' = not known. */
  since: string
}

export const DEFAULT_THEME_ROTATION: ThemeRotation = {
  on: false,
  every: 'two-weeks',
  order: 'listed',
  themes: THEMES.map((t) => t.id),
  since: ''
}

/** Fewer have nothing to change to. */
export const FEWEST_THEMES = 2

/** The hour a new theme may come from, on its day: past a late evening's work, before a morning's. */
const TURN_HOUR = 4

/** `date`'s day in local time, as `ThemeRotation.since` keeps it. */
export function localDay(date: Date): string {
  const part = (n: number, width: number): string => String(n).padStart(width, '0')
  return `${part(date.getFullYear(), 4)}-${part(date.getMonth() + 1, 2)}-${part(date.getDate(), 2)}`
}

/** `day` moved on by months, then days, at `hour` local time; null when `day` names no day. A month that
 *  lacks the day gives its last one. */
function dayAfter(day: string, step: { months?: number; days?: number }, hour: number): Date | null {
  const [y, m, d] = (/^(\d{4})-(\d\d)-(\d\d)$/.exec(day) ?? []).slice(1).map(Number)
  if (y === undefined || localDay(new Date(y, m - 1, d)) !== day) return null
  const month = m - 1 + (step.months ?? 0)
  const lastOfMonth = new Date(y, month + 1, 0).getDate()
  return new Date(y, month, Math.min(d, lastOfMonth) + (step.days ?? 0), hour)
}

const STEPS: Record<RotationPeriod, { months?: number; days?: number }> = {
  day: { days: 1 },
  week: { days: 7 },
  'two-weeks': { days: 14 },
  month: { months: 1 }
}

/** When the turn after the one that started on `since` begins; null when `since` names no day. */
export function nextTurnAt(every: RotationPeriod, since: string): Date | null {
  return dayAfter(since, STEPS[every], TURN_HOUR)
}

/** The themes the next turn may bring, never the one in use: the next one listed, or any for random. */
export function nextThemes({ order, themes }: RotationChoices, inUse: ThemeId): ThemeId[] {
  const at = THEMES.findIndex((t) => t.id === inUse)
  const others = [...THEMES.slice(at + 1), ...THEMES.slice(0, at)].map((t) => t.id).filter((id) => themes.includes(id))
  return order === 'listed' ? others.slice(0, 1) : others
}

/** The theme to have from `now` on and the day its turn started; null = all stays as it is.
 *
 *  However long ago the turn ended, one theme comes, and has a whole turn from today. A turn with no day, or
 *  one that starts in the future (the clock was ahead and is right again), starts today with the theme in
 *  use. Tomorrow is no such future: it is today's name after a flight west.
 *
 *  `random`: 0 up to 1, as `Math.random`. */
export function turnNow(
  rotation: ThemeRotation,
  inUse: ThemeId,
  now: Date,
  random: () => number
): { theme: ThemeId; since: string } | null {
  const next = nextThemes(rotation, inUse)
  if (!rotation.on || next.length === 0) return null
  const since = localDay(now)
  const started = dayAfter(rotation.since, {}, 0)
  const tomorrow = dayAfter(since, { days: 1 }, 0)!
  if (!started || started > tomorrow) return { theme: inUse, since }
  if (now < nextTurnAt(rotation.every, rotation.since)!) return null
  return { theme: next[Math.floor(random() * next.length)], since }
}

/** `themes` as a rotation keeps them: those that exist, once each, in the order of `THEMES`. */
export function inListOrder(themes: readonly unknown[]): ThemeId[] {
  return THEMES.map((t) => t.id).filter((id) => themes.includes(id))
}

export const themesOfBase = (base: 'light' | 'dark'): ThemeId[] =>
  THEMES.map((t) => t.id).filter((id) => themeDef(id).base === base)

/** `raw` read from a settings file: what it lacks or misspells is the default's. One left with fewer than
 *  two themes is off. */
export function themeRotationFrom(raw: unknown): ThemeRotation {
  const { on, every, order, themes, since } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const known = Array.isArray(themes) ? inListOrder(themes) : DEFAULT_THEME_ROTATION.themes
  return {
    on: on === true && known.length >= FEWEST_THEMES,
    every: ROTATION_PERIODS.find((p) => p === every) ?? DEFAULT_THEME_ROTATION.every,
    order: ROTATION_ORDERS.find((o) => o === order) ?? DEFAULT_THEME_ROTATION.order,
    themes: known,
    since: typeof since === 'string' ? since : DEFAULT_THEME_ROTATION.since
  }
}
