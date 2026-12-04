// Pomade — the go-to-path row's pure resolution: how the typed text maps onto the workspace and
// the active project. No I/O; `GotoBox` stats / probes what this returns.

/** Expand a leading `~` to the home dir (paths users paste straight from a shell). */
export function expandHome(raw: string, home: string): string {
  return raw === '~' || raw.startsWith('~/') ? home + raw.slice(1) : raw
}

export interface GotoPlan {
  /** The workspace-relative form of the input when it lies inside the workspace, else null. */
  rel: string | null
  /** A relative input read against the active project's root, as a workspace-relative path to stat.
   *  Null for an absolute input, the Workspace project (`rootPath` ''), and a `..` input. */
  projectRel: string | null
  /** A relative `..` input's base for main's probe: the active project's absolute root. A `..`
   *  escape can't map cleanly into the workspace, so main resolves it. Null otherwise. */
  projectProbeBase: string | null
}

/** Plan one submit. `input` has `~` already expanded; `base` is the absolute workspace root ('' when
 *  unknown); `rootPath` the active project's workspace-relative root ('' for the Workspace project).
 *
 *  A relative path (no leading `/`) is tried against the project root first (`projectRel` /
 *  `projectProbeBase`), then as workspace-relative (`rel`) — the order agents' and terminals'
 *  project-relative output needs, while the workspace-relative form keeps working. */
export function planGoto(input: string, base: string, rootPath: string): GotoPlan {
  if (input.startsWith('/')) {
    let rel: string | null = null
    if (input === base) rel = ''
    else if (base && input.startsWith(base + '/')) rel = input.slice(base.length + 1)
    return { rel, projectRel: null, projectProbeBase: null }
  }
  const r = input.replace(/^\.\//, '').replace(/\/+$/, '')
  const escapes = r.split('/').includes('..')
  const readsProject = rootPath !== ''
  return {
    rel: escapes ? null : r,
    projectRel: readsProject && !escapes ? (r ? `${rootPath}/${r}` : rootPath) : null,
    projectProbeBase: readsProject && escapes && base ? `${base}/${rootPath}` : null
  }
}

/** Whether a workspace-relative path lies in the active project's tree. */
export function inProject(rel: string | null, rootPath: string): rel is string {
  return rel !== null && (rootPath === '' || rel === rootPath || rel.startsWith(rootPath + '/'))
}
