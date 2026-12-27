// Pomade — what Settings says about themes that take turns.

import { nextThemes, nextTurnAt, type RotationOrder, type RotationPeriod, type ThemeRotation } from '@shared/theme-rotation'
import { themeDef, type ThemeId } from '@shared/themes'

export const PERIOD_LABELS: Record<RotationPeriod, string> = {
  day: 'Every day',
  week: 'Every week',
  'two-weeks': 'Every 2 weeks',
  month: 'Every month'
}

export const ORDER_LABELS: Record<RotationOrder, string> = { listed: 'As listed', random: 'Random' }

/** What comes after the turn of `inUse` that started on `rotation.since`, and when; '' when nothing does. */
export function nextWords(rotation: ThemeRotation, inUse: ThemeId): string {
  const next = nextThemes(rotation, inUse)
  const at = nextTurnAt(rotation.every, rotation.since)
  if (next.length === 0 || !at) return ''
  const others = rotation.themes.includes(inUse) ? 'the other ' : ''
  const which = next.length === 1 ? themeDef(next[0]).name : `a random one of ${others}${next.length}`
  const day = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return `Next: ${which}, on ${day}.`
}
