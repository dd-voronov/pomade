import { beforeEach, describe, expect, it } from 'vitest'

import { WORKSPACE_PROJECT_ID } from '../../shared/types'
import { useWorkspaceStore } from './workspace-store'
import { ownerProjectOf } from './popups-store'

describe('popups store', () => {
  beforeEach(() =>
    useWorkspaceStore.setState({
      projects: [
        { id: WORKSPACE_PROJECT_ID, rootPath: '' },
        { id: 'alpha', rootPath: 'Projects/alpha' },
        { id: 'inner', rootPath: 'Projects/alpha/inner' },
        { id: 'alp', rootPath: 'Projects/alp' }
      ] as never
    })
  )

  it('a file belongs to the deepest project whose folder holds it, else to the Workspace project', () => {
    expect(ownerProjectOf('Projects/alpha/docs/limits.md')).toBe('alpha')
    expect(ownerProjectOf('Projects/alpha/inner/a.md')).toBe('inner')
    expect(ownerProjectOf('Projects/alphabet/a.md')).toBe(WORKSPACE_PROJECT_ID)
    expect(ownerProjectOf('Projects/alp/a.md')).toBe('alp')
    expect(ownerProjectOf('loose.md')).toBe(WORKSPACE_PROJECT_ID)
  })
})
