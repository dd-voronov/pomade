import { describe, expect, it } from 'vitest'

import { formatChord, parseChord, type AppShortcut } from 'pomade-kit/protocol'

import {
  POMADE_SHORTCUTS,
  pomadeShortcutConflicts,
  resolveAppShortcuts,
  manifestSummary,
  callCycles,
  parseAppLinks,
  parseDevTarget,
  parseManifest,
  serializeAppLinks,
  validateManifest
} from './app-manifest'

const VALID = {
  id: 'pomade-planner',
  name: 'Planner',
  version: '0.1.0',
  hostApi: 0,
  capabilities: ['project.read', 'files.read']
}

function errorsOf(raw: unknown): string[] {
  const r = validateManifest(raw)
  return 'errors' in r ? r.errors : []
}

describe('validateManifest', () => {
  it('accepts a minimal manifest and defaults the entry', () => {
    const r = validateManifest(VALID)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.manifest.entry).toBe('index.html')
    expect(r.manifest.icon).toBeUndefined()
    expect(r.manifest.strip).toEqual([])
    expect(r.unsupportedKeys).toEqual([])
  })

  it('T-407 — project.create is a capability of its own, listed in the install summary', () => {
    const r = validateManifest({ ...VALID, capabilities: ['project.read', 'project.create'] })
    expect(r.ok && r.manifest.capabilities).toEqual(['project.read', 'project.create'])
    expect(r.ok && manifestSummary(r.manifest, [])).toContain('  Capabilities:  project.read, project.create')
  })

  it('keeps entry and icon, and dedupes capabilities', () => {
    const r = validateManifest({ ...VALID, entry: 'app/main.html', icon: 'icon.svg', capabilities: ['files.read', 'files.read'] })
    expect(r.ok && r.manifest).toMatchObject({ entry: 'app/main.html', icon: 'icon.svg', capabilities: ['files.read'] })
  })

  it('accepts unknown top-level keys and reports them', () => {
    const r = validateManifest({ ...VALID, sidePanel: { icon: 'x.svg' }, dashboard: [] })
    expect(r.ok && r.unsupportedKeys).toEqual(['sidePanel', 'dashboard'])
  })

  it.each([
    ['id missing', { ...VALID, id: undefined }, '"id"'],
    ['id with uppercase', { ...VALID, id: 'Planner' }, '"id"'],
    ['id one char', { ...VALID, id: 'p' }, '"id"'],
    ['id leading digit', { ...VALID, id: '1app' }, '"id"'],
    ['id too long', { ...VALID, id: 'a' + 'b'.repeat(64) }, '"id"'],
    ['name empty', { ...VALID, name: '  ' }, '"name"'],
    ['name not a string', { ...VALID, name: 3 }, '"name"'],
    ['version not semver', { ...VALID, version: '1.0' }, '"version"'],
    ['version leading zero', { ...VALID, version: '01.0.0' }, '"version"'],
    ['hostApi missing', { ...VALID, hostApi: undefined }, '"hostApi"'],
    ['hostApi fractional', { ...VALID, hostApi: 0.5 }, '"hostApi"'],
    ['hostApi negative', { ...VALID, hostApi: -1 }, '"hostApi"'],
    ['entry absolute', { ...VALID, entry: '/index.html' }, '"entry"'],
    ['entry escapes', { ...VALID, entry: '../index.html' }, '"entry"'],
    ['icon escapes', { ...VALID, icon: 'a/../../x.svg' }, '"icon"'],
    ['capabilities missing', { ...VALID, capabilities: undefined }, '"capabilities"'],
    ['capabilities not an array', { ...VALID, capabilities: 'files.read' }, '"capabilities"'],
    ['unknown capability', { ...VALID, capabilities: ['files.delete'] }, '"capabilities"']
  ])('rejects %s, naming the field', (_label, raw, field) => {
    const errors = errorsOf(raw)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(field)
  })

  it('names the received value in the error', () => {
    expect(errorsOf({ ...VALID, hostApi: 'zero' })).toEqual(['"hostApi" must be a non-negative integer (got "zero")'])
    expect(errorsOf({ ...VALID, id: undefined })[0]).toMatch(/\(missing\)$/)
  })

  it('trims the name', () => {
    const r = validateManifest({ ...VALID, name: '  Planner ' })
    expect(r.ok && r.manifest.name).toBe('Planner')
  })

  it('reads strip icons in order, defaulting the route and ignoring unknown icon keys', () => {
    const r = validateManifest({
      ...VALID,
      strip: [
        { id: 'planner', title: ' Planner ', icon: 'planner.svg', action: 'panel', badgeColor: 'x' },
        { id: 'board', title: 'Board', action: 'both', route: 'board', panelRoute: 'needs-you' },
        { id: 'log', title: 'Log', action: 'tab', route: '' }
      ]
    })
    expect(r.ok && r.manifest.strip).toEqual([
      { id: 'planner', title: 'Planner', icon: 'planner.svg', action: 'panel', route: '' },
      { id: 'board', title: 'Board', action: 'both', route: 'board', panelRoute: 'needs-you' },
      { id: 'log', title: 'Log', action: 'tab', route: '' }
    ])
    expect(r.ok && r.unsupportedKeys).toEqual([])
  })

  const icon = { id: 'p', title: 'P', action: 'panel' }
  it('rejects an invalid strip icon with the kit rules, naming the icon field and the value', () => {
    expect(errorsOf({ ...VALID, strip: [icon, { ...icon, id: 'b', action: 'popup' }] })).toEqual([
      '"strip[1].action" must be one of panel, tab, both (got "popup")'
    ])
  })

  it('reads tab views in order, defaulting to none, and lists them in the install summary', () => {
    const tabViews = [
      { id: 'board', title: 'Board', route: 'board' },
      { id: 'roadmap', title: 'Roadmap', route: 'roadmap' }
    ]
    const r = validateManifest({ ...VALID, tabViews })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.tabViews).toEqual(tabViews)
    expect(manifestSummary(r.manifest, r.unsupportedKeys)).toContain('  Tab views:     Board, Roadmap')
    expect(r.unsupportedKeys).toEqual([])
    const none = validateManifest(VALID)
    if (!none.ok) throw new Error('invalid')
    expect(none.manifest.tabViews).toEqual([])
    expect(manifestSummary(none.manifest, []).some((l) => l.startsWith('  Tab views:'))).toBe(false)
  })

  it('a tab view with a tab of its own keeps it, and the install summary says so', () => {
    const tabViews = [
      { id: 'week', title: 'Week', route: 'week' },
      { id: 'board', title: 'Board', route: 'board', tab: { key: 'board' } }
    ]
    const r = validateManifest({ ...VALID, tabViews })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.tabViews).toEqual(tabViews)
    expect(manifestSummary(r.manifest, [])).toContain('  Tab views:     Week, Board (own tab)')
  })

  it('reads the quick actions in order, defaulting to none, and lists them in the install summary', () => {
    const quickActions = [
      { id: 'note', title: 'Create a quick note', action: 'overlay', route: 'note', height: 228 },
      { id: 'clear-done', title: 'Clear done tasks', action: 'run', method: 'tasks.clearDone', detail: { title: 'List', choices: 'lists' } }
    ]
    const r = validateManifest({ ...VALID, api: ['tasks.clearDone', 'lists'], quickActions })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.quickActions).toEqual(quickActions)
    expect(r.unsupportedKeys).toEqual([])
    expect(manifestSummary(r.manifest, [])).toContain('  Quick actions: Create a quick note, Clear done tasks')
    const none = validateManifest(VALID)
    expect(none.ok && none.manifest.quickActions).toEqual([])
    expect(errorsOf({ ...VALID, quickActions }).join()).toContain('"quickActions[1].method"')
  })

  it('rejects an invalid tab view, naming the field and the value', () => {
    const view = { id: 'board', title: 'Board', route: 'board' }
    expect(errorsOf({ ...VALID, tabViews: [view, { id: 'log', title: 'Log', route: 3 }] })).toEqual([
      '"tabViews[1].route" must be a string (got 3)'
    ])
  })

  it('lists strip icons in the install summary', () => {
    const r = validateManifest({ ...VALID, strip: [icon, { id: 'b', title: 'Board', action: 'both' }] })
    if (!r.ok) throw new Error('invalid')
    expect(manifestSummary(r.manifest, [])).toContain('  Strip icons:   P (panel), Board (both)')
    expect(manifestSummary({ ...r.manifest, strip: [] }, [])).toContain('  Strip icons:   (none)')
  })

  it('T-401: keeps the declared screens and lists them in the install summary', () => {
    const r = validateManifest({ ...VALID, screens: { 'first-mate': { title: 'First mate' }, board: { title: 'Board' } } })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.screens).toEqual({ 'first-mate': { title: 'First mate' }, board: { title: 'Board' } })
    expect(manifestSummary(r.manifest, [])).toContain('  Screens:       First mate, Board')
    expect(validateManifest(VALID).ok && manifestSummary({ ...r.manifest, screens: {} }, []).some((l) => l.startsWith('  Screens:'))).toBe(false)
    expect(errorsOf({ ...VALID, screens: { 'First mate': { title: 'x' } } })).toHaveLength(1)
  })

  it('T-405: keeps the group row, its screen resolved, and lists it in the install summary', () => {
    const screens = { 'first-mate': { title: 'First mate' }, board: { title: 'Board' } }
    const r = validateManifest({ ...VALID, screens, groupRow: { title: 'First mate', icon: 'wheel.svg' } })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.groupRow).toEqual({ title: 'First mate', icon: 'wheel.svg', screen: 'first-mate' })
    expect(manifestSummary(r.manifest, [])).toContain('  Group row:     First mate (opens First mate)')
    const none = validateManifest(VALID)
    if (!none.ok) throw new Error('invalid')
    expect(none.manifest.groupRow).toBeNull()
    expect(manifestSummary(none.manifest, []).some((l) => l.startsWith('  Group row:'))).toBe(false)
    expect(errorsOf({ ...VALID, groupRow: { title: 'First mate' } })).toHaveLength(1)
  })

  it('T-449: keeps the row under Workspace, its screen resolved, and lists it in the install summary', () => {
    const screens = { mate: { title: 'First Mate' }, board: { title: 'Board' } }
    const r = validateManifest({ ...VALID, screens, workspaceRow: { title: 'Ship board', screen: 'board' } })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.workspaceRow).toEqual({ title: 'Ship board', screen: 'board' })
    expect(r.unsupportedKeys).toEqual([])
    expect(manifestSummary(r.manifest, [])).toContain('  Workspace row: Ship board (opens Board)')
    const none = validateManifest(VALID)
    if (!none.ok) throw new Error('invalid')
    expect(none.manifest.workspaceRow).toBeNull()
    expect(manifestSummary(none.manifest, []).some((l) => l.startsWith('  Workspace row:'))).toBe(false)
    expect(errorsOf({ ...VALID, workspaceRow: { title: 'First Mate' } })).toHaveLength(1)
  })

  it('T-420: keeps the command of an app that opens web pages, and says so in the install summary', () => {
    const r = validateManifest({ ...VALID, browsers: { command: 'shop-browser' } })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.browsers).toEqual({ command: 'shop-browser' })
    expect(r.unsupportedKeys).toEqual([])
    expect(manifestSummary(r.manifest, [])).toContain('  Web pages:     opens web pages for its agents (shop-browser)')
    const none = validateManifest(VALID)
    if (!none.ok) throw new Error('invalid')
    expect(none.manifest.browsers).toBeNull()
    expect(manifestSummary(none.manifest, []).some((l) => l.startsWith('  Web pages:'))).toBe(false)
    expect(errorsOf({ ...VALID, browsers: { command: 'two words' } })).toHaveLength(1)
  })

  it('E-030: keeps the symlink folders and lists them in the install summary', () => {
    const r = validateManifest({ ...VALID, symlinks: ['Agents/*/skills'] })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.symlinks).toEqual(['Agents/*/skills'])
    expect(r.unsupportedKeys).toEqual([])
    expect(manifestSummary(r.manifest, [])).toContain('  Symlinks in:   Agents/*/skills')
    const none = validateManifest(VALID)
    expect(none.ok && none.manifest.symlinks).toEqual([])
    expect(errorsOf({ ...VALID, symlinks: ['../x'] })).toEqual([
      '"symlinks[0]" must be a workspace-relative folder pattern ("*" = one folder name) (got "../x")'
    ])
  })

  it('outsideWorkspace: keeps the paths as written and lists them in the install summary', () => {
    const r = validateManifest({ ...VALID, outsideWorkspace: ['~/.claude/', '~/.zshrc'] })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.outsideWorkspace).toEqual(['~/.claude/', '~/.zshrc'])
    expect(r.unsupportedKeys).toEqual([])
    expect(manifestSummary(r.manifest, [])).toContain('  Outside the workspace: ~/.claude/, ~/.zshrc')
    const none = validateManifest(VALID)
    expect(none.ok && none.manifest.outsideWorkspace).toEqual([])
    expect(none.ok && manifestSummary(none.manifest, [])).toContain('  Outside the workspace: (none)')
    expect(errorsOf({ ...VALID, outsideWorkspace: ['.claude'] })).toEqual([
      '"outsideWorkspace[0]" must be an absolute path or one starting with "~/", without "." or ".." segments (got ".claude")'
    ])
  })

  it('startOnLaunch: the launch panel is the first panel/both icon; the summary says so', () => {
    const strip = [
      { id: 'log', title: 'Log', action: 'tab' },
      { id: 'board', title: 'Board', action: 'both' },
      { id: 'p', title: 'P', action: 'panel' }
    ]
    const on = validateManifest({ ...VALID, strip, startOnLaunch: true })
    if (!on.ok) throw new Error('invalid')
    expect(on.manifest.launchPanel).toBe('board')
    expect(on.unsupportedKeys).toEqual([])
    expect(manifestSummary(on.manifest, [])).toContain('  Start on launch: the "Board" panel loads hidden when Pomade starts')
    const off = validateManifest({ ...VALID, strip })
    expect(off.ok && off.manifest.launchPanel).toBeNull()
    expect(off.ok && manifestSummary(off.manifest, []).join('\n')).not.toContain('Start on launch')
    expect(errorsOf({ ...VALID, strip: [strip[0]], startOnLaunch: true })).toEqual([
      '"startOnLaunch" needs a strip icon with action "panel" or "both"'
    ])
  })

  it('reports every invalid field at once', () => {
    expect(errorsOf({ id: 'X', version: 'x', hostApi: 'zero' })).toHaveLength(5)
  })

  it.each([null, [], 'manifest', 3])('rejects a non-object (%j)', (raw) => {
    expect(errorsOf(raw)).toEqual(['manifest must be a JSON object'])
  })

  it('accepts pre-release and build semver', () => {
    expect(validateManifest({ ...VALID, version: '1.2.3-beta.1+sha.5' }).ok).toBe(true)
  })
})

describe('parseManifest', () => {
  it('reports invalid JSON readably', () => {
    const r = parseManifest('{ "id": ')
    expect(r.ok).toBe(false)
    expect('errors' in r && r.errors[0]).toMatch(/^manifest\.json is not valid JSON/)
  })
})

describe('parseDevTarget', () => {
  it.each([
    ['http://localhost:5173', { kind: 'url', url: 'http://localhost:5173' }],
    ['http://localhost:5173/', { kind: 'url', url: 'http://localhost:5173' }],
    ['http://127.0.0.1:8080', { kind: 'url', url: 'http://127.0.0.1:8080' }],
    ['/abs/build/', { kind: 'folder', path: '/abs/build' }]
  ])('accepts %s', (input, expected) => {
    expect(parseDevTarget(input)).toEqual(expected)
  })

  it.each(['https://localhost:5173', 'http://example.com:80', 'http://localhost', 'relative/path'])(
    'refuses %s',
    (input) => {
      expect(parseDevTarget(input)).toHaveProperty('error')
    }
  )
})

describe('app-links.json', () => {
  it('round-trips and skips malformed entries', () => {
    const text = serializeAppLinks([{ id: 'hello', target: '/x' }])
    expect(parseAppLinks(text)).toEqual([{ id: 'hello', target: '/x' }])
    expect(parseAppLinks('{"links":[{"id":"Bad","target":"/x"},{"id":"ok-app"},{"id":"ok-app","target":"/y"}]}')).toEqual([
      { id: 'ok-app', target: '/y' }
    ])
    expect(parseAppLinks('not json')).toEqual([])
  })
})

const sc = (id: string, key: string, title = id): AppShortcut => ({ id, title, key, action: 'tab', route: '' })

describe('shortcuts', () => {
  it('Cmd+G is free for apps; Cmd+Shift+G is the quick peek', () => {
    expect(POMADE_SHORTCUTS['Cmd+G']).toBeUndefined()
    expect(POMADE_SHORTCUTS['Cmd+Shift+G']).toBe('Quick peek')
    expect(resolveAppShortcuts([{ id: 'a', shortcuts: [sc('next', 'Cmd+G')] }]).get('a')).toEqual({
      active: [sc('next', 'Cmd+G')],
      conflicts: []
    })
  })

  it("Pomade's own chords are spelled canonically", () => {
    for (const key of Object.keys(POMADE_SHORTCUTS)) {
      const chord = parseChord(key)
      expect(chord && formatChord(chord), key).toBe(key)
    }
  })

  it('validateManifest keeps the declared shortcuts, keys canonical; [] when none', () => {
    const r = validateManifest({
      ...VALID,
      shortcuts: [{ id: 'today', title: 'Today', key: 'shift+cmd+y', action: 'tab', route: 'today' }]
    })
    expect(r.ok && r.manifest.shortcuts).toEqual([{ id: 'today', title: 'Today', key: 'Cmd+Shift+Y', action: 'tab', route: 'today' }])
    const none = validateManifest(VALID)
    expect(none.ok && none.manifest.shortcuts).toEqual([])
  })

  it("conflicts with Pomade's chords name both sides", () => {
    expect(pomadeShortcutConflicts([sc('close', 'Cmd+W', 'Close it'), sc('ok', 'Cmd+Shift+Y')])).toEqual([
      'Cmd+W ("Close it") is Pomade\'s Close Tab'
    ])
  })

  it('E-031: keeps the declared events and lists them in the install summary', () => {
    const r = validateManifest({
      ...VALID,
      events: { publish: ['run.started', 'run.finished'], subscribe: ['project.renamed', 'pomade-agents:session.closed'] }
    })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.events).toEqual({
      publish: ['run.started', 'run.finished'],
      subscribe: ['project.renamed', 'pomade-agents:session.closed']
    })
    expect(manifestSummary(r.manifest, [])).toContain(
      '  Events:        publishes run.started, run.finished · subscribes to project.renamed, pomade-agents:session.closed'
    )
    const listen = validateManifest({ ...VALID, events: { subscribe: ['pomade.ready'] } })
    if (!listen.ok) throw new Error('invalid')
    expect(manifestSummary(listen.manifest, [])).toContain('  Events:        publishes (none) · subscribes to pomade.ready')
    const plain = validateManifest(VALID)
    if (!plain.ok) throw new Error('invalid')
    expect(plain.manifest.events).toEqual({ publish: [], subscribe: [] })
    expect(manifestSummary(plain.manifest, [])).toContain('  Events:        (none)')
    const bad = validateManifest({ ...VALID, events: { subscribe: ['Project.Deleted'] } })
    expect(bad.ok).toBe(false)
  })

  it('T-250: an unknown platform event is dropped with a summary warning; a malformed app event still fails', () => {
    const r = validateManifest({ ...VALID, events: { subscribe: ['project.purged', 'project.renamed', 'workspace.switched'] } })
    if (!r.ok) throw new Error('invalid')
    expect(r.manifest.events).toEqual({ publish: [], subscribe: ['project.renamed'], unknown: ['project.purged', 'workspace.switched'] })
    const summary = manifestSummary(r.manifest, r.unsupportedKeys)
    const events = summary.indexOf('  Events:        publishes (none) · subscribes to project.renamed')
    expect(events).toBeGreaterThan(-1)
    expect(summary[events + 1]).toBe(
      '  Warning: this Pomade has no events project.purged, workspace.switched — ignored; the app never hears them'
    )
    const one = validateManifest({ ...VALID, events: { subscribe: ['project.purged'] } })
    if (!one.ok) throw new Error('invalid')
    expect(manifestSummary(one.manifest, [])).toContain(
      '  Warning: this Pomade has no event project.purged — ignored; the app never hears it'
    )
    expect(manifestSummary(one.manifest, [])).toContain('  Events:        (none)')
    const known = validateManifest({ ...VALID, events: { subscribe: ['project.renamed'] } })
    if (!known.ok) throw new Error('invalid')
    expect(known.manifest.events).not.toHaveProperty('unknown')
    expect(manifestSummary(known.manifest, []).some((l) => l.includes('Warning'))).toBe(false)
    const app = validateManifest({ ...VALID, events: { subscribe: ['pomade-agents:Session'] } })
    expect(app.ok === false && app.errors).toEqual([expect.stringContaining('"events.subscribe[0]"')])
  })

  it('the summary lists shortcuts and the conflicts Pomade wins', () => {
    const r = validateManifest({
      ...VALID,
      shortcuts: [
        { id: 'today', title: 'Today', key: 'Cmd+Shift+Y', action: 'tab', route: 'today' },
        { id: 'save', title: 'Save all', key: 'Cmd+S', action: 'tab' },
        { id: 'add', title: 'Quick add', key: 'Cmd+Shift+J', action: 'overlay', route: 'add', height: 228 }
      ]
    })
    if (!r.ok) throw new Error('invalid')
    const lines = manifestSummary(r.manifest, [])
    expect(lines).toContain('  Shortcuts:     Today Cmd+Shift+Y (tab "today"), Save all Cmd+S (tab), Quick add Cmd+Shift+J (overlay "add", 228 px)')
    expect(lines).toContain('  Shortcut conflicts — Pomade wins, these do nothing: Cmd+S ("Save all") is Pomade\'s Save')
    const plain = validateManifest(VALID)
    if (!plain.ok) throw new Error('invalid')
    expect(manifestSummary(plain.manifest, [])).toContain('  Shortcuts:     (none)')
    expect(manifestSummary(plain.manifest, []).join('\n')).not.toContain('conflicts')
  })

  it("resolveAppShortcuts: Pomade wins, then the app first by id; per app, in manifest order", () => {
    const r = resolveAppShortcuts([
      { id: 'zeta', shortcuts: [sc('a', 'Cmd+Shift+Y'), sc('b', 'Cmd+Alt+P')] },
      { id: 'alpha', shortcuts: [sc('c', 'Cmd+Shift+Y'), sc('d', 'Cmd+W'), sc('e', 'Cmd+Ctrl+J')] }
    ])
    expect(r.get('alpha')).toEqual({
      active: [sc('c', 'Cmd+Shift+Y'), sc('e', 'Cmd+Ctrl+J')],
      conflicts: ['Cmd+W ("d") is Pomade\'s Close Tab']
    })
    expect(r.get('zeta')).toEqual({
      active: [sc('b', 'Cmd+Alt+P')],
      conflicts: ['Cmd+Shift+Y ("a") is taken by the app "alpha"']
    })
    expect(resolveAppShortcuts([]).size).toBe(0)
  })
})

describe('E-028 backend, api, calls', () => {
  it('T-410: an update waits for the next start only when a with-Pomade backend says so', () => {
    const of = (backend: unknown): ReturnType<typeof validateManifest> =>
      validateManifest({ id: 'quizlab', name: 'QuizLab', version: '1.0.0', hostApi: 0, capabilities: [], strip: [], ...(backend ? { backend } : {}) })
    const waits = (backend: unknown): boolean | null => {
      const r = of(backend)
      return r.ok ? r.manifest.updatesAtNextStart : null
    }
    const withPomade = { entry: 'b/main.js', mode: 'with-pomade' }
    expect(waits({ ...withPomade, update: 'next-start' })).toBe(true)
    expect(waits({ ...withPomade, update: 'now' })).toBe(false)
    expect(waits(withPomade)).toBe(false)
    expect(waits(null)).toBe(false)
    expect(waits({ entry: 'b/main.js', mode: 'always-on', update: 'next-start' })).toBeNull()
    const r = of({ ...withPomade, update: 'next-start' })
    expect(r.ok && manifestSummary(r.manifest, []).join('\n')).toContain("restarted if it crashes; an update waits for Pomade's next start")
  })

  it('summarizes the backend, the API it offers and the apps it calls', () => {
    const r = validateManifest({
      ...VALID,
      backend: { entry: 'b/main.js', mode: 'always-on', restartOnUpdate: true },
      api: ['today'],
      calls: ['pomade-agents']
    })
    if (!r.ok) throw new Error('errors' in r ? r.errors.join() : '')
    expect(r.manifest).toMatchObject({ api: ['today'], calls: ['pomade-agents'] })
    const lines = manifestSummary(r.manifest, [])
    expect(lines).toContain('  Backend:       b/main.js — always on: a login item that keeps running when Pomade quits; an update restarts it')
    expect(lines).toContain('  API offered:   today')
    expect(lines).toContain('  Calls apps:    pomade-agents')
    const plain = validateManifest(VALID)
    if (!plain.ok) throw new Error()
    expect(manifestSummary(plain.manifest, [])).toEqual(
      expect.arrayContaining(['  Backend:       (none)', '  API offered:   (none)', '  Calls apps:    (none)'])
    )
  })

  it('callCycles finds each cycle once, from its smallest id', () => {
    expect(callCycles([{ id: 'a', calls: ['b'] }, { id: 'b', calls: ['c'] }, { id: 'c', calls: [] }])).toEqual([])
    expect(callCycles([{ id: 'b', calls: ['a'] }, { id: 'a', calls: ['b'] }])).toEqual([['a', 'b', 'a']])
    expect(
      callCycles([
        { id: 'c', calls: ['a'] },
        { id: 'a', calls: ['b', 'x'] },
        { id: 'b', calls: ['c'] }
      ])
    ).toEqual([['a', 'b', 'c', 'a']])
  })
})
