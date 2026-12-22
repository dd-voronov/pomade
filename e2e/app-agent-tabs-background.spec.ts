// modules: agents, terminal, tabs, core
// T-385 e2e — an app starts agents in the background (docs/HOST-API.md §4 `agentTabs`, `background: true`):
// from a socket client, as an app's backend, with the person writing in a document of another project.
// Nothing in front changes and no key is lost, while the agents — in tabs nobody has looked at — get
// their first prompts, bind a session each, report their state and have their output there when opened.
//
// The agent is a zsh stand-in, slow to come up like a CLI under load: it throws away what was typed
// before its input is ready, and it writes its transcript a moment after its first prompt — so two of
// them prompted at once in one folder could not be told apart. In a folder with a `.untrusted` file it
// asks first, like claude's folder-trust dialog, and any Enter answers.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AgentTabInfo } from 'pomade-kit/protocol'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { configRepo, git } from './fixtures/git-repos'
import { activeProjectOf, activeTabOf, setActiveProject } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { readBuffer, tabsOf, writePty, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP = 'crew-test'
const WORKSPACE = '__workspace__'
const GAMMA = 'proj-gamma'

/** A screenshot for the UI review, only when POMADE_TEST_SHOTS names a folder. */
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, name)
}

const FAKE_AGENT_SLOW = `#!/bin/zsh
store="$FAKE_AGENT_STORE/projects/\${\${PWD:A}//[^a-zA-Z0-9]/-}"
line_json() { print -r -- "{\\"type\\":\\"user\\",\\"message\\":{\\"role\\":\\"user\\",\\"content\\":\\"$1\\"},\\"timestamp\\":\\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\\"}"; }
composer() { print -r -- '────────────────────────'; print -r -- '❯ '; print -r -- '────────────────────────' }
current=""
sleep 1.5
while read -t 0.05 -r typed_too_early; do :; done
printf '\\e]0;✳ Claude\\a'
echo "AGENT_READY $(stty size)"
if [[ -f .untrusted ]]; then
  echo 'Do you want to proceed?'; echo '❯ 1. Yes'; echo '  2. No'; echo 'Esc to cancel'
  IFS= read -r answer
  echo "ANSWERED: [$answer]"
  sleep 0.5
fi
printf '\\e[?2004h'
if [[ "$1" == "--resume" && -n "$2" ]]; then
  current="$2"
  line_json resumed >> "$store/$2.jsonl"
  echo "RESUMED $2"
fi
composer
while IFS= read -r line; do
  line=\${line#$'\\e[200~'}; line=\${line%$'\\e[201~'} # a bracketed paste is one line of text
  if [[ "$line" == /exit ]]; then exit 0; fi
  if [[ "$line" == /size ]]; then echo "SIZE $(stty size)"; continue; fi
  if [[ "$line" == /work ]]; then printf '\\e]0;◐ Working\\a'; echo WORKING; continue; fi
  if [[ -z "$current" ]]; then
    current="$(uuidgen | tr A-Z a-z)"
    sleep 1
    mkdir -p "$store"
    line_json "$line" >> "$store/$current.jsonl"
  fi
  echo "AGENT_GOT: $line"
  composer
done
`

/** The app on disk: no frame and no work of its own — the spec calls with its key, as its backend would. */
async function writeApp(dir: string): Promise<void> {
  await fs.mkdir(join(dir, 'backend'), { recursive: true })
  await fs.writeFile(join(dir, 'index.html'), '<!doctype html><title>Crew</title>')
  await fs.writeFile(join(dir, 'backend', 'main.mjs'), 'setInterval(() => {}, 60_000)\n')
  await fs.writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id: APP,
      name: 'Crew (test)',
      version: '0.1.0',
      hostApi: 0,
      capabilities: ['project.read', 'agentTabs.read', 'tabs.open'],
      backend: { entry: 'backend/main.mjs', mode: 'with-pomade' }
    })
  )
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? String(e)
  )
}

const encoded = (abs: string): string => abs.replace(/[^a-zA-Z0-9]/g, '-')

/** What the person in front would notice: the project, its tab, the element with the keyboard. */
async function front(page: Page): Promise<{ project: string; tab: string | undefined; focus: string }> {
  const project = await activeProjectOf(page)
  const focus = await page.evaluate(() => {
    const el = document.activeElement
    const pane = el?.closest('[data-tab-id]')?.getAttribute('data-tab-id') ?? ''
    return `${pane}|${el?.className ?? ''}`
  })
  return { project, tab: await activeTabOf(page, project), focus }
}

test.describe('T-385 agents started in the background', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let dir: string
  let store: string
  let alpha: string
  let beta: string
  let notesTab: string
  const started: Record<string, string> = {}

  const SAVED_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const CLOSED_SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

  const listed = async (tabId: string): Promise<AgentTabInfo | undefined> => (await host.agentTabs.list()).find((t) => t.tabId === tabId)
  const tabOf = async (projectId: string, tabId: string): Promise<TabSnap> => {
    const tab = (await tabsOf(page, projectId)).find((t) => t.id === tabId)
    expect(tab, `tab ${tabId} in ${projectId}`).toBeDefined()
    return tab!
  }
  const bufferOf = async (projectId: string, tabId: string): Promise<string> => readBuffer(page, (await tabOf(projectId, tabId)).termId!)
  const seedSession = async (folder: string, sessionId: string): Promise<void> => {
    const sessions = join(store, 'projects', encoded(await fs.realpath(folder)))
    await fs.mkdir(sessions, { recursive: true })
    const file = join(sessions, `${sessionId}.jsonl`)
    await fs.writeFile(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'earlier' }, timestamp: '2026-01-05T10:00:00Z' })}\n`)
    // Older than the bind window looks back: a session of another day, never a new one.
    const earlier = new Date(Date.now() - 3_600_000)
    await fs.utimes(file, earlier, earlier)
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    const script = await seedFakeAgent(fixture, { script: FAKE_AGENT_SLOW })
    // A folder agent's own store is its folder.
    store = join(fixture.workspaceRoot, 'Agents/claude-test')
    const betaRoot = join(fixture.workspaceRoot, 'Projects/beta')
    await seedSession(betaRoot, SAVED_SESSION)
    await seedSession(betaRoot, CLOSED_SESSION)
    // Beta as an earlier run left it: a document in front, and an agent on a session.
    await fs.mkdir(join(fixture.workspaceRoot, '.pomade/state'), { recursive: true })
    await fs.writeFile(
      join(fixture.workspaceRoot, '.pomade/state', `${beta}.json`),
      JSON.stringify({
        openTabs: [
          { id: 'saved-doc', projectId: beta, kind: 'doc', title: 'data.csv', path: 'Projects/beta/data.csv', mode: 'raw', dirty: false },
          {
            id: 'saved-agent',
            projectId: beta,
            kind: 'agent',
            title: 'Reviewer',
            renamed: true,
            termId: 'gone-term',
            agentId: 'claude-test',
            cwd: betaRoot,
            status: 'live',
            lastCommand: script,
            resumeSessionId: SAVED_SESSION,
            bindState: 'bound'
          }
        ],
        activeTabId: 'saved-doc'
      })
    )
    const config = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const workspace = JSON.parse(await fs.readFile(config, 'utf8')) as { projects: unknown[] }
    workspace.projects.push({ id: GAMMA, name: 'Gamma', rootPath: 'Apps/gamma', visibleAgents: ['*'], order: 2 })
    await fs.writeFile(config, JSON.stringify(workspace))
    const gammaDoc = (id: string): object => ({ id, projectId: GAMMA, kind: 'doc', title: 'README.md', path: 'Apps/gamma/README.md', mode: 'raw', dirty: false })
    await fs.writeFile(
      join(fixture.workspaceRoot, '.pomade/state', `${GAMMA}.json`),
      JSON.stringify({ openTabs: [gammaDoc('gamma-1'), gammaDoc('gamma-2')], activeTabId: 'gamma-1' })
    )
    dir = await tempDir(`pomade-${APP}-`)
    await writeApp(dir)
    app = await launchApp(fixture, { POMADE_DEV_APPS: dir, FAKE_AGENT_STORE: store })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP)
    host = await clientAs(fixture.userDataDir, APP, 'backend')
    await setActiveProject(page, alpha)
    await page.evaluate((pid) => {
      window.__pomadeStores.useTabsStore.getState().openDocByPath(pid, 'Projects/alpha/notes.txt')
    }, alpha)
    await expect(page.locator('[data-visible="true"] .cm-content')).toBeVisible()
    notesTab = (await activeTabOf(page, alpha))!
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close().catch(() => {})
    await fixture?.cleanup()
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  test('agents start in other projects, two in one folder at once: the person goes on typing and nothing in front changes', async () => {
    test.slow()
    const editor = page.locator('[data-visible="true"] .cm-content')
    await editor.click()
    const before = await front(page)
    expect(before).toMatchObject({ project: alpha, tab: notesTab })
    expect(before.focus).toContain(notesTab)

    const launches = Promise.all([
      host.agentTabs.launch({ agentId: 'claude-test', projectId: beta, prompt: 'first job', background: true }),
      host.agentTabs.launch({ agentId: 'claude-test', projectId: beta, prompt: 'second job', background: true }),
      host.agentTabs.launch({ agentId: 'claude-test', prompt: 'workspace job', background: true })
    ])
    const text = 'typed while three agents start in the background, every single key of it'
    await page.keyboard.type(text, { delay: 60 })
    const [first, second, workspace] = (await launches).map((r) => r.tabId)
    Object.assign(started, { first, second, workspace })
    await expect(editor).toContainText(text)
    expect(await front(page)).toEqual(before)

    // Each got its own prompt, though no pane of theirs was ever shown.
    await expect.poll(() => bufferOf(beta, first), { timeout: 40_000 }).toContain('AGENT_GOT: first job')
    await expect.poll(() => bufferOf(beta, second), { timeout: 40_000 }).toContain('AGENT_GOT: second job')
    await expect.poll(() => bufferOf(WORKSPACE, workspace), { timeout: 40_000 }).toContain('AGENT_GOT: workspace job')
    // … and its own session: the transcript that holds its prompt.
    const jobs = [
      [first, 'first job', 'Projects/beta'],
      [second, 'second job', 'Projects/beta'],
      [workspace, 'workspace job', '']
    ]
    for (const [tabId, prompt, folder] of jobs) {
      await expect.poll(async () => (await listed(tabId))?.sessionId ?? null, { timeout: 20_000 }).toMatch(/^[0-9a-f-]{36}$/)
      const { sessionId } = (await listed(tabId))!
      const sessions = join(store, 'projects', encoded(await fs.realpath(join(fixture.workspaceRoot, folder))))
      expect(await fs.readFile(join(sessions, `${sessionId}.jsonl`), 'utf8')).toContain(`"${prompt}"`)
    }
    expect(await front(page)).toEqual(before)
    await page.keyboard.type(' and after')
    await expect(editor).toContainText(`${text} and after`)
    await shot(page, 'front-unchanged.png')
  })

  test('the project\'s saved tabs and its active tab stay; the new tabs stand after it in the order they were started', async () => {
    expect((await tabsOf(page, beta)).map((t) => t.id)).toEqual(['saved-doc', started.first, started.second, 'saved-agent'])
    expect(await activeTabOf(page, beta)).toBe('saved-doc')
    // The Workspace project had no tab: its first one is what opening the project shows.
    expect(await activeTabOf(page, WORKSPACE)).toBe(started.workspace)
  })

  test('the state of an agent never looked at is reported', async () => {
    await writePty(page, (await tabOf(beta, started.first)).termId!, '/work\r')
    await expect.poll(async () => (await listed(started.first))?.state).toBe('working')
  })

  test('resume in the background: a running session\'s tab is returned, one waiting for its project comes back in place, a closed one opens', async () => {
    test.slow()
    const before = await front(page)
    const { sessionId } = (await listed(started.second))!
    expect(await host.agentTabs.resume({ agentId: 'claude-test', sessionId: sessionId!, projectId: beta, background: true })).toEqual({ tabId: started.second })

    expect((await listed('saved-agent'))?.state).toBe('exited')
    expect(await host.agentTabs.resume({ agentId: 'claude-test', sessionId: SAVED_SESSION, projectId: beta, background: true })).toEqual({ tabId: 'saved-agent' })
    await expect.poll(() => bufferOf(beta, 'saved-agent'), { timeout: 30_000 }).toContain(`RESUMED ${SAVED_SESSION}`)

    const { tabId } = await host.agentTabs.resume({ agentId: 'claude-test', sessionId: CLOSED_SESSION, projectId: beta, background: true })
    await expect.poll(() => bufferOf(beta, tabId), { timeout: 30_000 }).toContain(`RESUMED ${CLOSED_SESSION}`)
    expect(await listed(tabId)).toMatchObject({ sessionId: CLOSED_SESSION, projectId: beta })
    expect((await tabsOf(page, beta)).map((t) => t.id)).toEqual(['saved-doc', started.first, started.second, tabId, 'saved-agent'])
    expect(await activeTabOf(page, beta)).toBe('saved-doc')
    expect(await front(page)).toEqual(before)
  })

  test('a project whose tabs are not loaded yet keeps its saved tabs', async () => {
    // Gamma as before its load: nothing in the store, its tabs on disk.
    await page.evaluate((pid) => {
      const store = window.__pomadeStores.useTabsStore
      const without = <T>(map: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([id]) => id !== pid))
      const s = store.getState()
      store.setState({
        hydratedProjects: without(s.hydratedProjects as Record<string, boolean>),
        tabsByProject: without(s.tabsByProject),
        activeTabByProject: without(s.activeTabByProject)
      })
    }, GAMMA)
    expect(await tabsOf(page, GAMMA)).toEqual([])
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: GAMMA, background: true })
    expect((await tabsOf(page, GAMMA)).map((t) => t.id)).toEqual(['gamma-1', tabId, 'gamma-2'])
    expect(await activeTabOf(page, GAMMA)).toBe('gamma-1')
    await expect
      .poll(async () => {
        const raw = await fs.readFile(join(fixture.workspaceRoot, '.pomade/state', `${GAMMA}.json`), 'utf8')
        return (JSON.parse(raw) as { openTabs: { id: string }[] }).openTabs.map((t) => t.id)
      })
      .toEqual(['gamma-1', tabId, 'gamma-2'])
  })

  test('a folder-trust dialog holds the prompt back; it goes in once the person has answered', async () => {
    test.slow()
    const folder = join(fixture.workspaceRoot, 'Projects/alpha/new-folder')
    await fs.mkdir(folder)
    await fs.writeFile(join(folder, '.untrusted'), '')
    const before = await front(page)
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: alpha, cwd: 'Projects/alpha/new-folder', prompt: 'careful job', background: true })
    await expect.poll(async () => (await listed(tabId))?.state, { timeout: 20_000 }).toBe('needs-you')
    // Longer than any wait for an agent that is slow to draw.
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the absence of typing over a while is the assertion
    await page.waitForTimeout(5000)
    expect(await bufferOf(alpha, tabId)).not.toContain('careful job')
    // In the project in front too, the tab opens beside the active one and leaves it alone.
    expect(await front(page)).toEqual(before)
    await writePty(page, (await tabOf(alpha, tabId)).termId!, '1\r')
    await expect.poll(() => bufferOf(alpha, tabId), { timeout: 20_000 }).toContain('ANSWERED: [1]')
    await expect.poll(() => bufferOf(alpha, tabId), { timeout: 30_000 }).toContain('AGENT_GOT: careful job')
    await shot(page, 'tab-beside-active.png')
  })

  test('cwd: a worktree under .pomade runs an agent; everything else there is refused', async () => {
    test.slow()
    const root = fixture.workspaceRoot
    const repo = join(root, 'quizlab')
    await fs.mkdir(repo)
    git(repo, 'init', '-q', '-b', 'main')
    configRepo(repo)
    await fs.writeFile(join(repo, 'quiz.md'), '# Quiz\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'Quiz')
    git(repo, 'worktree', 'add', '-q', '-b', 'new-quiz', join(root, '.pomade/worktrees/quizlab/new-quiz'))
    await fs.mkdir(join(root, '.pomade/worktrees/quizlab/plain'))
    await fs.symlink(join(root, '.pomade/state'), join(root, '.pomade/worktrees/quizlab/new-quiz/link'))

    const before = await front(page)
    const cwd = '.pomade/worktrees/quizlab/new-quiz'
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', projectId: beta, cwd, prompt: 'worktree job', background: true })
    await expect.poll(() => bufferOf(beta, tabId), { timeout: 40_000 }).toContain('AGENT_GOT: worktree job')
    await expect.poll(async () => (await listed(tabId))?.sessionId ?? null, { timeout: 20_000 }).toMatch(/^[0-9a-f-]{36}$/)
    expect((await listed(tabId))?.cwd).toBe(await fs.realpath(join(root, cwd)))
    expect(await front(page)).toEqual(before)

    const launch = (at: string): Promise<string> => codeOf(host.agentTabs.launch({ agentId: 'claude-test', cwd: at, background: true }))
    expect(await launch('.pomade')).toBe('capability-denied')
    expect(await launch('.pomade/state')).toBe('capability-denied')
    expect(await launch('.pomade/worktrees/quizlab')).toBe('capability-denied')
    expect(await launch('.pomade/worktrees/quizlab/plain')).toBe('capability-denied')
    expect(await launch(`${cwd}/link`)).toBe('capability-denied')
    expect(await launch('.pomade/worktrees/quizlab/gone')).toBe('not-found')
    expect(await launch(`${cwd}/quiz.md`)).toBe('io-error')
    expect(
      await codeOf(host.agentTabs.launch({ agentId: 'claude-test', background: 'yes' as unknown as boolean }))
    ).toBe('invalid-params')
  })

  test('a project in front with no tabs: the tab joins the strip, unopened, and the pane area says so', async () => {
    await page.evaluate((pid) => {
      const s = window.__pomadeStores.useTabsStore.getState()
      for (const t of s.tabsFor(pid)) s.closeTab(pid, t.id)
    }, WORKSPACE)
    await setActiveProject(page, WORKSPACE)
    await expect(page.getByTestId('panehost-empty')).toContainText('No tabs open in this project.')
    const { tabId } = await host.agentTabs.launch({ agentId: 'claude-test', background: true })
    await expect(page.getByTestId(`tab-${tabId}`)).toBeVisible()
    expect(await activeTabOf(page, WORKSPACE)).toBeUndefined()
    await expect(page.getByTestId('panehost-empty')).toContainText('No tab selected.')
    await shot(page, 'no-tab-selected.png')
    await page.getByTestId(`tab-${tabId}`).click()
    await expect(page.getByTestId('panehost-empty')).toHaveCount(0)
    await expect(page.getByTestId(`terminal-${tabId}`)).toBeVisible()
  })

  test('opening a tab for the first time shows what its agent wrote, at the size of the pane', async () => {
    const { termId } = await tabOf(beta, started.second)
    expect(await readBuffer(page, termId!)).toContain('AGENT_READY 24 80')
    await setActiveProject(page, beta)
    await page.getByTestId(`tab-${started.second}`).click()
    const pane = page.getByTestId(`pane-${started.second}`)
    await expect(pane.locator('.xterm-rows')).toContainText('AGENT_GOT: second job')
    await shot(page, 'opened-later.png')
    await writePty(page, termId!, '/size\r')
    await expect.poll(() => readBuffer(page, termId!)).toMatch(/SIZE \d+ \d+/)
    expect(await readBuffer(page, termId!)).not.toContain('SIZE 24 80')
  })
})
