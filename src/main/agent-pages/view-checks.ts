// Pomade — T-420: what Pomade's window says about an agent's page, checked with the rules' own schemas
// before anything acts on it (the rules take input as it is). A malformed argument throws, which the window
// gets as a rejected call; only an input answers `null`, since the user makes many a second.

import { z } from 'zod'

import type { AgentPageInput, AgentPageRef, AgentPageReturn, AgentPageSize } from '@shared/agent-pages'
import type { BrowserHandle } from 'pomade-kit/protocol'
import {
  taskBrowserHandleSchema,
  taskBrowserInputSchema,
  taskBrowserReturnSchema,
  taskBrowserSizeSchema
} from './ported/shared/taskBrowser'

const nonEmpty = z.string().min(1).max(2_000)
const refSchema = z.object({ appId: nonEmpty, key: nonEmpty })
const placeSchema = z.number().int().positive()

export const ref = (v: unknown): AgentPageRef => refSchema.parse(v)
export const id = (v: unknown): string => nonEmpty.parse(v)
export const place = (v: unknown): number => placeSchema.parse(v)
export const handle = (v: unknown): BrowserHandle => taskBrowserHandleSchema.parse(v)
export const size = (v: unknown): AgentPageSize => taskBrowserSizeSchema.parse(v)
export const returning = (v: unknown): AgentPageReturn => taskBrowserReturnSchema.parse(v ?? {})

export function input(v: unknown): AgentPageInput | null {
  const checked = taskBrowserInputSchema.safeParse(v)
  return checked.success ? checked.data : null
}
