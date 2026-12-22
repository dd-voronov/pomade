// modules: core, editor, projects
// T-400 e2e — file name search, nearest first: the project, its group (the top-level group with its
// sub-groups), then the workspace. Pinned through every door that reaches the name index:
//   • the Host API's `files.findByName` (docs/HOST-API.md §4 "files.read"): a list of words in one
//     call, each answered with its matches, their kind and their level; `projectId`, `within`, the
//     cut, the errors; a frame starts from its own project, a socket client from the Workspace project;
//   • the groups are read live: a project moved to another group changes the levels at once;
//   • the Editor's Cmd+click picker lists the same order (the terminal's is
//     terminal-link-levels.spec.ts, heavy);
//   • a name with more matches than the old stored bucket held still answers the nearest one first.
// The workspace: alpha in Tools, beta in Tools › Sub, quiz in Apps; `plan.md` in each, plus one loose
// in Notes/. LIGHT partition: no terminal panes.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import { FIND_BY_NAME_MAX, type NameScope, type WordMatches } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import type { CallResult } from './fixtures/globals'
import { callIn, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP_ID = 't400-names'
const QUIZ = 'proj-quiz'

const PLAN_ALPHA = 'Projects/alpha/docs/plan.md'
const PLAN_BETA = 'Projects/beta/plan.md'
const PLAN_LOOSE = 'Notes/plan.md'
const PLAN_QUIZ = 'Projects/quiz/plan.md'
// 45 copies a level below the workspace root and one deep in alpha: the walk meets the 45 first.
const CROWD = Array.from({ length: 45 }, (_, i) => `Crowd/c${String(i).padStart(2, '0')}/crowd.md`)
const CROWD_ALPHA = 'Projects/alpha/deep/x/y/crowd.md'
const HUB_ALPHA = 'Projects/alpha/notes/hub.md'
const HUB_BETA = 'Projects/beta/notes/hub.md'
const HUB = '# Hub\n\nSee [[plan]] for the plan.\n'

async function write(ws: string, rel: string, content = `# ${rel}\n`): Promise<void> {
  await fs.mkdir(join(ws, rel, '..'), { recursive: true })
  await fs.writeFile(join(ws, rel), content, 'utf8')
}

test.describe('T-400 name search nearest first', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let frame: Frame
  let appDir: string
  let socket: HostClient | undefined
  let alpha: string
  let beta: string

  const find = (params: unknown): Promise<CallResult> => callIn(frame, 'files.findByName', params)
  const results = async (params: unknown): Promise<WordMatches[]> => {
    const r = await find(params)
    expect(r.ok, JSON.stringify(r)).toBe(true)
    return (r as { value: { results: WordMatches[] } }).value.results
  }
  const levels = (word: WordMatches | undefined): [string, string][] =>
    present(word, 'a word').matches.map((m) => [m.path, m.level])
  const findByName = (name: string, scope: NameScope): Promise<string[]> =>
    page.evaluate(([n, s]) => window.pomade.fs.findByName(n, s), [name, scope] as const)
  const pickerPaths = (): Promise<string[]> =>
    page
      .getByTestId('editor-link-picker')
      .locator('[data-testid^="editor-link-candidate-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-path') ?? ''))
  /** Cmd+click the `[[plan]]` wikilink of the shown raw editor. */
  const cmdClickPlan = async (): Promise<void> => {
    const link = page.locator('[data-testid="raw-editor"]:visible .cm-wikilink', { hasText: '[[plan]]' }).first()
    const box = present(await link.boundingBox(), 'the [[plan]] box')
    await page.keyboard.down('Meta')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect
      .poll(() => page.locator('[data-testid="raw-editor"]:visible .cm-editorLink').count())
      .toBeGreaterThan(0)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.up('Meta')
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    const ws = fixture.workspaceRoot
    for (const rel of [PLAN_ALPHA, PLAN_BETA, PLAN_LOOSE, PLAN_QUIZ, ...CROWD, CROWD_ALPHA]) await write(ws, rel)
    await write(ws, HUB_ALPHA, HUB)
    await write(ws, HUB_BETA, HUB)
    await write(
      ws,
      '.pomade/workspace.json',
      JSON.stringify({
        groups: [
          { id: 'g-tools', name: 'Tools', order: 0 },
          { id: 'g-sub', name: 'Sub', parentId: 'g-tools', order: 0 },
          { id: 'g-apps', name: 'Apps', order: 1 }
        ],
        projects: [
          { id: alpha, name: 'Alpha', rootPath: 'Projects/alpha', groupId: 'g-tools', visibleAgents: ['*'], order: 0 },
          { id: beta, name: 'Beta', rootPath: 'Projects/beta', groupId: 'g-sub', visibleAgents: ['*'], order: 0 },
          { id: QUIZ, name: 'Quiz', rootPath: 'Projects/quiz', groupId: 'g-apps', visibleAgents: ['*'], order: 0 }
        ]
      })
    )
    const doc = (id: string, path: string): Record<string, unknown> => ({
      openTabs: [{ id, projectId: '', kind: 'doc', title: 'hub.md', path, mode: 'raw', dirty: false }],
      activeTabId: id
    })
    for (const [project, id, path] of [
      [alpha, 'hub-alpha', HUB_ALPHA],
      [beta, 'hub-beta', HUB_BETA]
    ] as const) {
      const state = doc(id, path)
      ;(state.openTabs as Record<string, unknown>[])[0].projectId = project
      await write(ws, `.pomade/state/${project}.json`, JSON.stringify(state))
    }
    appDir = await tempDir('pomade-t400-app-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    // A command identity, so the spec can call over the socket as the app's command would.
    await write(appDir, 'cli/main.mjs', 'process.exit(0)\n')
    const commands = [{ name: APP_ID, entry: 'cli/main.mjs', title: 'Find names' }]
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({ ...manifest, id: APP_ID, capabilities: ['files.read'], shortcuts: [], commands })
    )
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await openHelloFromMenu(page, APP_ID)
    const prefix = `pomade-app://${APP_ID}/`
    await expect.poll(() => page.frames().some((f) => f.url().startsWith(prefix))).toBe(true)
    frame = present(
      page.frames().find((f) => f.url().startsWith(prefix)),
      'the app frame'
    )
    await expect.poll(() => frame.evaluate(() => window.__hello?.status ?? 'loading')).toBe('connected')
  })

  test.afterAll(async () => {
    socket?.close()
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  test('an app frame: each word answered nearest first from its own project, with kind and level', async () => {
    const [plan, stem, docs, path, none, empty] = await results({
      words: ['plan.md', 'PLAN', 'docs/', 'beta/plan.md', 'nothing.md', '']
    })
    expect(levels(plan)).toEqual([
      [PLAN_ALPHA, 'project'],
      [PLAN_BETA, 'group'],
      [PLAN_LOOSE, 'workspace'],
      [PLAN_QUIZ, 'workspace']
    ])
    expect(plan).toMatchObject({ word: 'plan.md', more: false })
    expect(plan?.matches.every((m) => m.kind === 'file')).toBe(true)
    expect(levels(stem)).toEqual(levels(plan))
    expect(docs?.matches).toEqual([{ path: 'Projects/alpha/docs', kind: 'dir', level: 'project' }])
    expect(levels(path)).toEqual([[PLAN_BETA, 'group']])
    expect(none).toEqual({ word: 'nothing.md', matches: [], more: false })
    expect(empty).toEqual({ word: '', matches: [], more: false })
  })

  test('projectId starts elsewhere; within keeps only the projects named', async () => {
    const [fromBeta] = await results({ words: ['plan.md'], projectId: beta })
    expect(levels(fromBeta)).toEqual([
      [PLAN_BETA, 'project'],
      [PLAN_ALPHA, 'group'],
      [PLAN_LOOSE, 'workspace'],
      [PLAN_QUIZ, 'workspace']
    ])
    const [fromQuiz] = await results({ words: ['plan.md'], projectId: QUIZ })
    expect(levels(fromQuiz).slice(0, 2)).toEqual([
      [PLAN_QUIZ, 'project'],
      [PLAN_LOOSE, 'workspace']
    ])
    const [within] = await results({ words: ['plan.md'], within: [beta, QUIZ] })
    expect(levels(within)).toEqual([
      [PLAN_BETA, 'group'],
      [PLAN_QUIZ, 'workspace']
    ])
  })

  test('a cut never hides a nearer match: the project copy leads 45 farther ones', async () => {
    const [crowd] = await results({ words: ['crowd.md'] })
    expect(crowd?.matches).toHaveLength(FIND_BY_NAME_MAX)
    expect(crowd?.matches[0]).toEqual({ path: CROWD_ALPHA, kind: 'file', level: 'project' })
    expect(crowd?.more).toBe(true)
    // Pomade's own lookup (Cmd+hover) reads the same index.
    expect((await findByName('crowd.md', { project: 'Projects/alpha', group: [] }))[0]).toBe(CROWD_ALPHA)
  })

  test('errors: an unknown project, bad params', async () => {
    expect(await find({ words: ['plan.md'], projectId: 'ghost' })).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await find({ words: ['plan.md'], within: ['ghost'] })).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await find({ words: 'plan.md' })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await find({ words: ['plan.md'], within: [] })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
  })

  test('a socket client searches from the Workspace project: every match at the workspace level', async () => {
    await waitForSocket(fixture.userDataDir, APP_ID)
    socket = await clientAs(fixture.userDataDir, APP_ID)
    const [plan] = await socket.files.findByName({ words: ['plan.md'] })
    expect(plan?.matches.map((m) => m.level)).toEqual(['workspace', 'workspace', 'workspace', 'workspace'])
    const [fromAlpha] = await socket.files.findByName({ words: ['plan.md'], projectId: alpha })
    expect(fromAlpha?.matches[0]).toEqual({ path: PLAN_ALPHA, kind: 'file', level: 'project' })
  })

  test('the groups are read live: beta moved to Apps leaves alpha’s group and joins quiz’s', async () => {
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().updateProject(id, { groupId: 'g-apps' }), beta)
    const [fromAlpha] = await results({ words: ['plan.md'] })
    expect(levels(fromAlpha)).toEqual([
      [PLAN_ALPHA, 'project'],
      [PLAN_LOOSE, 'workspace'],
      [PLAN_BETA, 'workspace'],
      [PLAN_QUIZ, 'workspace']
    ])
    const [fromQuiz] = await results({ words: ['plan.md'], projectId: QUIZ })
    expect(levels(fromQuiz).slice(0, 2)).toEqual([
      [PLAN_QUIZ, 'project'],
      [PLAN_BETA, 'group']
    ])
    await page.evaluate((id) => window.__pomadeStores.useWorkspaceStore.getState().updateProject(id, { groupId: 'g-sub' }), beta)
  })

  test('the Editor: Cmd+click on an ambiguous [[plan]] lists the project, its group, then the workspace', async () => {
    await page.getByTestId('tab-hub-alpha').click()
    await cmdClickPlan()
    const picker = page.getByTestId('editor-link-picker')
    await expect(picker).toBeVisible({ timeout: 10_000 })
    await expect.poll(pickerPaths).toEqual([PLAN_ALPHA, PLAN_BETA, PLAN_LOOSE, PLAN_QUIZ])
    await saveShot(SHOTS, page, '01-editor-picker-from-alpha')
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)

    await page.getByTestId(`project-${beta}`).click()
    await page.getByTestId('tab-hub-beta').click()
    await cmdClickPlan()
    await expect(picker).toBeVisible({ timeout: 10_000 })
    await expect.poll(pickerPaths).toEqual([PLAN_BETA, PLAN_ALPHA, PLAN_LOOSE, PLAN_QUIZ])
    await saveShot(SHOTS, page, '02-editor-picker-from-beta')
    await page.keyboard.press('Escape')
  })
})
