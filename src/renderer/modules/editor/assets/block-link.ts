// Pomade — E-060: which links `Show as block` is offered for, and what the image that takes their place names.
// The engines write it (`live-blocks.ts`, `rendered-blocks.ts`); nothing becomes a block unless asked.

import { encodeLinkPath, linkPathFrom } from '@shared/assets'
import { normalizeHref, pathOfTarget } from '@shared/href'

import {
  regionFromTarget,
  resolveRegionOutcome,
  type LinkContext,
  type LinkRegionKind
} from '../editor-links'
import { nameOf } from './asset-link'
import { probeLink, type AssetDisk } from './asset-store'

/** The image for a link: its target as markdown source, and the file's name, for a link without a text. */
export interface BlockLink {
  target: string
  name: string
}

/** A bare path as an image's target. A `file://` address stays one; a `:line` is not part of either. */
function targetOfPath(written: string, path: string): string {
  if (!/^file:/i.test(written)) return encodeLinkPath(path)
  return written.replace(/:\d+(?::\d+|-\d+)?$/, '').replace(/[()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * The image for the link whose target is written as `written`; null when it names no file that exists: a web
 * address, a folder, a missing file, one of several. The target stays as written when an image finds the file by
 * it. A link looks further, for a file that ends in its path anywhere in the workspace: such a file's own path
 * is written.
 */
export async function blockLinkOf(
  kind: LinkRegionKind,
  written: string,
  ctx: LinkContext,
  disk: Pick<AssetDisk, 'probe'>
): Promise<BlockLink | null> {
  if (kind === 'wikilink') return null
  const region = regionFromTarget(kind, written)
  const outcome = region && (await resolveRegionOutcome(region, ctx, { bypassCache: true }))
  const found = outcome && 'found' in outcome && outcome.found.kind === 'path' ? outcome.found.probe : null
  if (!region || !found?.isFile) return null
  const target = 'candidate' in region ? targetOfPath(written, region.candidate.target) : written
  const path = pathOfTarget(target)
  const seen = path === null ? null : await probeLink(path, ctx, disk)
  return {
    target: seen?.abs === found.abs ? target : encodeLinkPath(linkPathFrom(ctx.cwdAbs, found.abs)),
    name: nameOf(found.abs)
  }
}

/** The name of the file an image's target names, for a link made of an image without a text. */
export function targetName(target: string): string {
  const href = normalizeHref(target)
  const path = href === null ? target : href.kind === 'path' ? href.path : href.url.split(/[?#]/)[0]
  return nameOf(path.replace(/\/+$/, '')) || target
}
