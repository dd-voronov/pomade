// modules: core, projects, git
// T-407 e2e — `project.create` (docs/HOST-API.md §4 `project.create`, its own capability) in a real
// Pomade, driven through the raw-protocol conformance fixture (e2e/fixtures/apps/hello, copied with a
// manifest that declares `project.create`; a second copy declares `project.write` only) and over the
// socket as a command, on the git-ops fixture (alpha, beta and gamma are repositories):
//   - a new folder: created with its parents, the project in its group with every agent visible, its
//     repository started with the first commit `Start <name>`, `project.created` to the frame, the
//     active project unchanged;
//   - an existing folder: added as it is, no repository unless asked; asked, one is started;
//   - every refusal answers before anything is written: no project, no folder, no event;
//   - without `project.create` — even with `project.write` — capability-denied;
//   - a command over the socket creates a project too;
//   - where git does not know who you are, the project is created and the answer's `gitProblem` says
//     what to run.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { activeProjectOf, callIn, eventsOf, HELLO_DIR, openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { createGitOpsFixture, gitIn, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)
const GROUP = 'grp-tools'

interface StoredProject {
  id: string
  name: string
  rootPath: string
  groupId?: string
  visibleAgents: string[]
}

/** A copy of the hello fixture under its own id with the given capabilities. It ships a command
 *  (never run), so the spec may connect over the socket as that command. */
async function helloCopy(id: string, capabilities: string[]): Promise<string> {
  const dir = await tempDir(`pomade-${id}-`)
  await fs.cp(HELLO_DIR, dir, { recursive: true })
  await fs.mkdir(join(dir, 'cli'))
  await fs.writeFile(join(dir, 'cli/main.js'), '')
  const manifest = JSON.parse(await fs.readFile(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  const commands = [{ name: id, entry: 'cli/main.js' }]
  await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, id, name: id, capabilities, commands }))
  return dir
}

/** The hello copy `appId`'s frame once its handshake has completed. */
async function frameOf(page: Page, appId: string): Promise<Frame> {
  const prefix = `pomade-app://${appId}/`
  await expect.poll(() => page.frames().some((f) => f.url().startsWith(prefix))).toBe(true)
  const frame = page.frames().find((f) => f.url().startsWith(prefix)) as Frame
  await expect.poll(() => frame.evaluate(() => window.__hello?.status ?? 'loading')).toBe('connected')
  return frame
}

const storedProjects = (page: Page): Promise<StoredProject[]> =>
  page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().projects as StoredProject[])

const exists = (p: string): Promise<boolean> => fs.access(p).then(() => true, () => false)

/** Launch Pomade on `fx` with the two hello copies; the create app's frame open in the Beta project. */
async function launch(fx: GitOpsFixture, dirs: string[]): Promise<{ app: ElectronApplication; page: Page; frame: Frame }> {
  const config = JSON.parse(await fs.readFile(join(fx.workspaceRoot, '.pomade/workspace.json'), 'utf8')) as Record<string, unknown>
  await fs.writeFile(
    join(fx.workspaceRoot, '.pomade/workspace.json'),
    JSON.stringify({ ...config, groups: [{ id: GROUP, name: 'Tools', order: 0 }], ungroupedOrder: 1 }, null, 2)
  )
  const app = await launchApp(fx, { ...fx.env, POMADE_DEV_APPS: dirs.join(';') })
  const page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fx.projects.beta}`).click()
  await openHelloFromMenu(page, 'hello-create')
  const frame = await frameOf(page, 'hello-create')
  expect(await callIn(frame, 'events.subscribe', { name: 'project.created' })).toEqual({ ok: true, value: {} })
  return { app, page, frame }
}

test.describe('T-407 project.create', () => {
  test.describe.configure({ mode: 'serial' })
  let fx: GitOpsFixture
  let app: ElectronApplication
  let page: Page
  let frame: Frame
  let dirs: string[] = []

  const git = (dir: string, ...args: string[]): string => gitIn(fx.scratch, dir, ...args).trim()

  test.beforeAll(async () => {
    fx = await createGitOpsFixture()
    dirs = [await helloCopy('hello-create', ['project.read', 'project.create']), await helloCopy('hello-create-plain', ['project.read', 'project.write', 'tabs.open'])]
    ;({ app, page, frame } = await launch(fx, dirs))
  })

  test.afterAll(async () => {
    await app?.close()
    await fx?.cleanupGit()
    for (const d of dirs) await fs.rm(d, { recursive: true, force: true })
  })

  test('a new folder: created with its parents, in its group, every agent visible, a repository with the first commit; project.created; the active project stays', async () => {
    const r = await callIn(frame, 'project.create', { name: ' QuizLab ', groupId: GROUP, folder: { new: 'Projects/labs/quizlab' } })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const { project } = r.value as { project: { id: string } }
    expect(r.value).toEqual({ project: { id: project.id, kind: 'project', name: 'QuizLab', root: 'Projects/labs/quizlab' } })

    const dir = join(fx.workspaceRoot, 'Projects/labs/quizlab')
    expect(git(dir, 'rev-list', '--count', 'HEAD')).toBe('1')
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('Start QuizLab')
    expect((await storedProjects(page)).find((p) => p.id === project.id)).toMatchObject({
      name: 'QuizLab',
      rootPath: 'Projects/labs/quizlab',
      groupId: GROUP,
      visibleAgents: ['*']
    })
    await expect(page.getByTestId(`project-${project.id}`)).toBeVisible()
    await expect.poll(() => eventsOf(frame, 'project.created')).toEqual([(r.value as { project: unknown }).project])
    expect(await activeProjectOf(page)).toBe(fx.projects.beta)
    await saveShot(SHOTS, page, 'T-407-created-in-group.png')
  })

  test('an existing folder: added as it is, ungrouped, no repository unless asked; asked, one is started', async () => {
    await write(join(fx.workspaceRoot, 'Notes/plain.md'), 'plain\n')
    await write(join(fx.workspaceRoot, 'Papers/draft.md'), 'draft\n')
    const plain = await callIn(frame, 'project.create', { name: 'Notes', folder: { existing: './Notes/' } })
    expect(plain.ok, JSON.stringify(plain)).toBe(true)
    expect(await exists(join(fx.workspaceRoot, 'Notes/.git'))).toBe(false)
    const notes = (plain.value as { project: { id: string } }).project.id
    const stored = (await storedProjects(page)).find((p) => p.id === notes)
    expect(stored).toMatchObject({ name: 'Notes', rootPath: 'Notes' })
    expect(stored?.groupId).toBeUndefined()

    const tracked = await callIn(frame, 'project.create', { name: 'Papers', groupId: null, folder: { existing: 'Papers', git: true } })
    expect(tracked.ok, JSON.stringify(tracked)).toBe(true)
    expect(git(join(fx.workspaceRoot, 'Papers'), 'log', '-1', '--format=%s')).toBe('Start Papers')
    expect(await fs.readFile(join(fx.workspaceRoot, 'Papers/draft.md'), 'utf8')).toBe('draft\n')

    // A folder that already is a repository is left as it is.
    const before = git(fx.gamma, 'rev-parse', 'HEAD')
    const gamma = await callIn(frame, 'project.create', { name: 'Gamma', folder: { existing: 'Apps/gamma', git: true } })
    expect(gamma.ok, JSON.stringify(gamma)).toBe(true)
    expect(git(fx.gamma, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(fx.gamma, 'rev-list', '--count', 'HEAD')).toBe('1')
  })

  test('every refusal answers before anything is written: no project, no folder, no event', async () => {
    await fs.symlink(fx.scratch, join(fx.workspaceRoot, 'Projects/outside-link'))
    await write(join(fx.workspaceRoot, 'Loose.md'), 'x\n')
    await fs.mkdir(join(fx.workspaceRoot, 'Projects/alpha/sub'))
    await write(join(fx.workspaceRoot, 'Projects/alpha/sub/a.md'), 'a\n')
    const projects = (await storedProjects(page)).length
    const created = (await eventsOf(frame, 'project.created')).length
    const cases: [string, unknown, string][] = [
      ['a name taken', { name: 'quizlab', folder: { new: 'Projects/other' } }, 'already-exists'],
      ['the Workspace name', { name: 'Workspace', folder: { new: 'Projects/other' } }, 'already-exists'],
      ['a folder already a project', { name: 'Other', folder: { existing: 'Projects/alpha' } }, 'already-exists'],
      ['a folder already a project, in other case', { name: 'Other', folder: { existing: 'projects/ALPHA' } }, 'already-exists'],
      ['a new folder that exists', { name: 'Other', folder: { new: 'Notes' } }, 'already-exists'],
      ['the workspace root', { name: 'Other', folder: { existing: '.' } }, 'already-exists'],
      ['an existing folder that is missing', { name: 'Other', folder: { existing: 'Projects/missing' } }, 'not-found'],
      ['an existing file', { name: 'Other', folder: { existing: 'Loose.md' } }, 'io-error'],
      ['a new folder under a file', { name: 'Other', folder: { new: 'Loose.md/x' } }, 'io-error'],
      ['an unknown group', { name: 'Other', groupId: 'grp-ghost', folder: { new: 'Projects/other' } }, 'not-found'],
      ['a climb out', { name: 'Other', folder: { new: '../other' } }, 'outside-workspace'],
      ['an absolute path', { name: 'Other', folder: { new: join(fx.workspaceRoot, 'Projects/other') } }, 'outside-workspace'],
      ['a symlink out', { name: 'Other', folder: { existing: 'Projects/outside-link' } }, 'outside-workspace'],
      ['a new folder through a symlink out', { name: 'Other', folder: { new: 'Projects/outside-link/x' } }, 'outside-workspace'],
      ['.pomade', { name: 'Other', folder: { new: '.pomade/x' } }, 'capability-denied'],
      ['git in a folder another repository tracks', { name: 'Other', folder: { existing: 'Projects/alpha/sub', git: true } }, 'invalid-params'],
      ['no name', { folder: { new: 'Projects/other' } }, 'invalid-params'],
      ['both folders', { name: 'Other', folder: { new: 'Projects/other', existing: 'Notes' } }, 'invalid-params']
    ]
    for (const [label, params, code] of cases) {
      expect((await callIn(frame, 'project.create', params)).error?.code, label).toBe(code)
    }
    expect(await storedProjects(page)).toHaveLength(projects)
    expect(await exists(join(fx.workspaceRoot, 'Projects/other'))).toBe(false)
    expect(await exists(join(fx.scratch, 'x'))).toBe(false)
    expect(await exists(join(fx.workspaceRoot, 'Projects/alpha/sub/.git'))).toBe(false)
    expect(await eventsOf(frame, 'project.created')).toHaveLength(created)
  })

  test('without project.create: capability-denied, even with project.write', async () => {
    await openHelloFromMenu(page, 'hello-create-plain')
    const plain = await frameOf(page, 'hello-create-plain')
    const projects = (await storedProjects(page)).length
    expect((await callIn(plain, 'project.create', { name: 'Other', folder: { new: 'Projects/other' } })).error?.code).toBe('capability-denied')
    expect(await storedProjects(page)).toHaveLength(projects)
    expect(await exists(join(fx.workspaceRoot, 'Projects/other'))).toBe(false)
  })

  test('over the socket: a command creates a project; a taken name is already-exists', async () => {
    await setActiveProject(page, fx.projects.beta)
    await waitForSocket(fx.userDataDir, 'hello-create')
    const host = await clientAs(fx.userDataDir, 'hello-create', 'command')
    try {
      const { project, gitProblem } = await host.project.create({ name: 'Socket', folder: { new: 'Projects/socket', git: false } })
      expect(project).toMatchObject({ kind: 'project', name: 'Socket', root: 'Projects/socket' })
      expect(gitProblem).toBeUndefined()
      expect(await exists(join(fx.workspaceRoot, 'Projects/socket'))).toBe(true)
      expect(await exists(join(fx.workspaceRoot, 'Projects/socket/.git'))).toBe(false)
      await expect(page.getByTestId(`project-${project.id}`)).toBeVisible()
      await expect(host.project.create({ name: 'socket', folder: { new: 'Projects/socket2' } })).rejects.toMatchObject({ code: 'already-exists' })
      expect(await activeProjectOf(page)).toBe(fx.projects.beta)
    } finally {
      host.close()
    }
  })
})

test.describe('T-407 project.create where git does not know who you are', () => {
  test.describe.configure({ mode: 'serial' })
  let fx: GitOpsFixture
  let app: ElectronApplication
  let page: Page
  let frame: Frame
  let dirs: string[] = []

  test.beforeAll(async () => {
    fx = await createGitOpsFixture({ identity: false })
    dirs = [await helloCopy('hello-create', ['project.read', 'project.create'])]
    ;({ app, page, frame } = await launch(fx, dirs))
  })

  test.afterAll(async () => {
    await app?.close()
    await fx?.cleanupGit()
    for (const d of dirs) await fs.rm(d, { recursive: true, force: true })
  })

  test('the project is created, its repository started, and gitProblem says what to run', async () => {
    const r = await callIn(frame, 'project.create', { name: 'Nameless', folder: { new: 'Projects/nameless' } })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const value = r.value as { project: { id: string }; gitProblem?: string }
    expect(value.gitProblem).toContain('Git doesn’t know your name and email yet')
    expect(value.gitProblem).toContain('git config --global user.email "you@example.com"')
    expect((await storedProjects(page)).some((p) => p.id === value.project.id && p.rootPath === 'Projects/nameless')).toBe(true)
    expect(await exists(join(fx.workspaceRoot, 'Projects/nameless/.git'))).toBe(true)
  })
})
