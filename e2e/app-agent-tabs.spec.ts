// modules: agents, terminal, tabs, core
// E-033 e2e — the agent tabs API (docs/HOST-API.md §4 `agentTabs`), driven from a stand-in agents
// app (e2e/fixtures/apps/agents, id `pomade-agents`): it lists the agent tabs with their sessions
// and live states, launches an agent with a first prompt, renames a tab and marks it unnamed, hears
// the user's rename, focuses a tab, and resumes a closed session in a new tab. It also serves the
// roster the "+" menu reads (rule 7), and the Session history button opens its Sessions view. Every terminal
// — an agent's too — knows its tab (`POMADE_TAB_ID`) and its project (`POMADE_PROJECT_ID`).
//
// The agent is a zsh stand-in: its first prompt writes a real-shape transcript into an isolated
// store (so the session binds exactly as a real CLI's does), `--resume <id>` appends to it, and
// `/work`, `/ask`, `/idle` draw what claude draws for a working turn, a permission dialog and idle
// (the title's ✳ over its empty prompt — a `❯` row alone between two rules). Like claude, `/clear`
// and `/branch` write the new session's transcript at once (a branch's lines name its parent), and
// `/resume <id>` switches to an existing one — what `agentTab.changed` reports the cause of.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedFakeAgentScript } from './fixtures/fake-agent'
import { activeProjectOf, activeTabOf, openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import type { CallResult } from './fixtures/globals'
import { saveShot, shotsDir } from './fixtures/shots'
import { expectQuiet } from './fixtures/timing'

const AGENTS_DIR = resolve(__dirname, 'fixtures/apps/agents')
const SHOTS = shotsDir(__filename)

/** A screenshot for the UI review, only when POMADE_TEST_SHOTS names a folder. */
async function shot(target: { screenshot(o: { path: string }): Promise<unknown> }, name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, target, name)
}

/** The stand-in agent CLI (claude-shaped output). */
const FAKE_AGENT_TABS = `#!/bin/zsh
current=""
store="$FAKE_AGENT_STORE/projects/\${\${PWD:A}//[^a-zA-Z0-9]/-}"
line_json() { print -r -- "{\\"type\\":\\"user\\",\\"message\\":{\\"role\\":\\"user\\",\\"content\\":\\"$1\\"},\\"timestamp\\":\\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\\"}"; }
if [[ "$1" == "--resume" && -n "$2" ]]; then
  current="$2"
  mkdir -p "$store"
  line_json resumed >> "$store/$2.jsonl"
  echo "RESUMED $2"
fi
composer() { print -r -- '────────────────────────'; print -r -- '❯ '; print -r -- '────────────────────────' }
printf '\\e]0;✳ Claude\\a'
echo AGENT_READY
composer
while IFS= read -r line; do
  line=\${line#$'\\e[200~'}; line=\${line%$'\\e[201~'} # a bracketed paste is one line of text
  case "$line" in
    /work) printf '\\e]0;◐ Working\\a'; echo WORKING ;;
    /idle) printf '\\e]0;✳ Claude\\a'; echo IDLE; composer ;;
    /ask) printf '\\e]0;✳ Claude\\a'; echo 'Do you want to proceed?'; echo '❯ 1. Yes'; echo '  2. No'; echo 'Esc to cancel' ;;
    /tabid) echo "TABID=$POMADE_TAB_ID PROJECTID=$POMADE_PROJECT_ID"; composer ;;
    /clear)
      current="$(uuidgen | tr A-Z a-z)"
      print -r -- "{\"type\":\"user\",\"uuid\":\"c-$current\",\"message\":{\"role\":\"user\",\"content\":\"/clear\"}}" >> "$store/$current.jsonl"
      echo "CLEARED $current"; composer ;;
    /branch)
      parent="$current"; current="$(uuidgen | tr A-Z a-z)"
      print -r -- "{\"type\":\"user\",\"uuid\":\"b-$current\",\"forkedFrom\":{\"sessionId\":\"$parent\",\"messageUuid\":\"m1\"}}" >> "$store/$current.jsonl"
      echo "BRANCHED $current FROM $parent"; composer ;;
    "/resume "*)
      current="\${line#/resume }"
      line_json resumed >> "$store/$current.jsonl"
      echo "RESUMED $current"; composer ;;
    /exit) exit 0 ;;
    *)
      if [[ -z "$current" ]]; then
        current="$(uuidgen | tr A-Z a-z)"
        mkdir -p "$store"
      fi
      line_json "$line" >> "$store/$current.jsonl"
      echo "AGENT_GOT: $line"; composer ;;
  esac
done
`

interface AgentTab {
  tabId: string
  projectId: string
  agentId: string
  cwd: string | null
  launchedAt: string | null
  sessionId: string | null
  title: string
  titleSource: string
  unnamed: boolean
  state: string
}
interface Changed {
  tab: AgentTab
  changes: string[]
  session?: { cause: string; previousSessionId: string | null }
}

async function agentsFrame(page: Page): Promise<Frame> {
  const iframe = page.getByTestId('app-frame-pomade-agents').first()
  let frame: Frame | null = null
  await expect
    .poll(async () => {
      frame = (await (await iframe.elementHandle())?.contentFrame()) ?? null
      return frame?.evaluate(() => window.__agents?.status ?? 'loading').catch(() => 'loading') ?? 'no frame'
    })
    .toBe('connected')
  return frame!
}

function callIn(frame: Frame, method: string, params?: unknown): Promise<CallResult> {
  return frame.evaluate(([m, p]) => window.__agents.call(m as string, p), [method, params] as const)
}

async function listed(frame: Frame): Promise<AgentTab[]> {
  const r = await callIn(frame, 'agentTabs.list', {})
  return r.ok ? (r.value as { tabs: AgentTab[] }).tabs : []
}

async function changedEvents(frame: Frame): Promise<Changed[]> {
  return frame.evaluate(() =>
    window.__agents.events.filter((e) => e.name === 'agentTab.changed').map((e) => e.payload as Changed)
  )
}

async function eventsFor(frame: Frame, tabId: string): Promise<string[][]> {
  return (await changedEvents(frame)).filter((e) => e.tab.tabId === tabId).map((e) => e.changes)
}

/** Every session change of a tab, as [the new session, why]. */
async function sessionChangesOf(frame: Frame, tabId: string): Promise<[string | null, Changed['session']][]> {
  return (await changedEvents(frame))
    .filter((e) => e.tab.tabId === tabId && e.changes.includes('session'))
    .map((e) => [e.tab.sessionId, e.session])
}

/** The person types a line into the tab and presses Enter — real keystrokes, the only input that
 *  arms a session binding (a `pty.write` does not). */
async function typeSubmit(page: Page, tabId: string, text: string): Promise<void> {
  await page.getByTestId(`tab-${tabId}`).click()
  await page.getByTestId(`terminal-${tabId}`).click({ position: { x: 60, y: 60 } })
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

async function termOf(page: Page, projectId: string, tabId: string): Promise<string> {
  return (await tabsOf(page, projectId)).find((t) => t.id === tabId)?.termId ?? ''
}

test.describe('E-033 agent tabs API', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let agents: Frame
  let store: string
  let script: string
  let launched: string
  let sessionId: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    script = await seedFakeAgentScript(fixture.workspaceRoot, { script: FAKE_AGENT_TABS })
    store = join(fixture.userDataDir, 'agent-store')
    await fs.mkdir(store, { recursive: true })
    app = await launchApp(fixture, { POMADE_DEV_APPS: AGENTS_DIR, FAKE_AGENT_STORE: store })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await setActiveProject(page, fixture.projects.beta)
    await openHelloFromMenu(page, 'pomade-agents')
    agents = await agentsFrame(page)
    // What the agents app answers for the roster: the fixture's folder agent (its own store), and
    // an agent only the app knows, with a mode of its own.
    await agents.evaluate(
      ([s, cmd]) => {
        window.__agents.roster = [
          { id: 'claude-test', name: 'Claude Test', command: cmd, provider: 'claude', configDir: s },
          {
            id: 'app-only',
            name: 'App-only agent',
            command: cmd,
            provider: 'claude',
            configDir: s,
            modes: [
              { id: 'normal', name: 'Normal', args: [] },
              { id: 'plan', name: 'Plan', args: ['--plan'] }
            ]
          }
        ]
      },
      [store, script] as const
    )
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('launch: an agent with a first prompt in a project; listed with its folder, launch time and bound session', async () => {
    const r = await callIn(agents, 'agentTabs.launch', { agentId: 'claude-test', projectId: fixture.projects.alpha, prompt: 'hello there' })
    expect(r.ok).toBe(true)
    launched = (r.value as { tabId: string }).tabId
    expect(await activeProjectOf(page)).toBe(fixture.projects.alpha)
    expect(await activeTabOf(page, fixture.projects.alpha)).toBe(launched)
    const termId = await termOf(page, fixture.projects.alpha, launched)
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain('AGENT_GOT: hello there')
    const alphaAbs = await fs.realpath(join(fixture.workspaceRoot, 'Projects/alpha'))
    await expect
      .poll(async () => (await listed(agents)).find((t) => t.tabId === launched)?.sessionId ?? null, { timeout: 15_000 })
      .toMatch(/^[0-9a-f-]{36}$/)
    const tab = (await listed(agents)).find((t) => t.tabId === launched)!
    sessionId = tab.sessionId!
    expect(tab).toMatchObject({
      projectId: fixture.projects.alpha,
      agentId: 'claude-test',
      cwd: alphaAbs,
      title: 'Claude Test',
      titleSource: 'default',
      unnamed: false,
      state: 'idle'
    })
    expect(Date.now() - Date.parse(tab.launchedAt!)).toBeLessThan(60_000)
    await fs.access(join(store, 'projects', alphaAbs.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`))
    const changes = await eventsFor(agents, launched)
    expect(changes[0]).toEqual(['opened'])
    expect(changes.some((c) => c.includes('session'))).toBe(true)
  })

  test('live state: working, needs you at a permission prompt, idle — read from the agent\'s output', async () => {
    const termId = await termOf(page, fixture.projects.alpha, launched)
    const stateOf = async (): Promise<string | undefined> => (await listed(agents)).find((t) => t.tabId === launched)?.state
    await writePty(page, termId, '/work\r')
    await expect.poll(stateOf, { timeout: 10_000 }).toBe('working')
    await writePty(page, termId, '/ask\r')
    await expect.poll(stateOf, { timeout: 10_000 }).toBe('needs-you')
    await writePty(page, termId, '/idle\r')
    await expect.poll(stateOf, { timeout: 10_000 }).toBe('idle')
    const states = (await changedEvents(agents)).filter((e) => e.tab.tabId === launched && e.changes.includes('state')).map((e) => e.tab.state)
    expect(states).toEqual(['working', 'needs-you', 'idle'])
  })

  test('titles both ways: the app names the tab, marks it unnamed (italics + dot), and hears the user rename it', async () => {
    const title = page.getByTestId(`tab-title-${launched}`)
    expect(await callIn(agents, 'agentTabs.setTitle', { tabId: launched, title: 'G4 tickets' })).toEqual({ ok: true, value: {} })
    await expect(title).toHaveText('G4 tickets')
    await expect(page.getByTestId(`tab-unnamed-${launched}`)).toHaveCount(0)

    expect(await callIn(agents, 'agentTabs.setTitle', { tabId: launched, title: null })).toEqual({ ok: true, value: {} })
    await expect(title).toHaveText('Claude Test')
    await expect(title).toHaveCSS('font-style', 'italic')
    await expect(page.getByTestId(`tab-unnamed-${launched}`)).toBeVisible()
    await shot(page.getByTestId('tabstrip'), 'agent-tab-unnamed.png')
    expect((await listed(agents)).find((t) => t.tabId === launched)).toMatchObject({ title: 'Claude Test', titleSource: 'default', unnamed: true })

    await title.dblclick()
    const input = page.getByTestId(`tab-rename-input-${launched}`)
    await input.fill('Mine now')
    await input.press('Enter')
    await expect(title).toHaveText('Mine now')
    await expect(title).toHaveCSS('font-style', 'normal')
    await expect(page.getByTestId(`tab-unnamed-${launched}`)).toHaveCount(0)
    await expect
      .poll(async () => (await changedEvents(agents)).filter((e) => e.tab.tabId === launched && e.changes.includes('title')).map((e) => [e.tab.title, e.tab.titleSource, e.tab.unnamed]))
      .toEqual([
        ['G4 tickets', 'app', false],
        ['Claude Test', 'default', true],
        ['Mine now', 'user', false]
      ])
    expect((await callIn(agents, 'agentTabs.setTitle', { tabId: 'nope', title: 'x' })).error?.code).toBe('not-found')
  })

  test('focus: the tab\'s project becomes active and the tab its active tab', async () => {
    await setActiveProject(page, fixture.projects.beta)
    await expect.poll(() => activeProjectOf(page)).toBe(fixture.projects.beta)
    expect((await callIn(agents, 'agentTabs.focus', { tabId: launched })).ok).toBe(true)
    expect(await activeProjectOf(page)).toBe(fixture.projects.alpha)
    expect(await activeTabOf(page, fixture.projects.alpha)).toBe(launched)
  })

  test('every terminal knows its tab and project: POMADE_TAB_ID and POMADE_PROJECT_ID in the agent\'s session and in a plain shell', async () => {
    const agentTerm = await termOf(page, fixture.projects.alpha, launched)
    await writePty(page, agentTerm, '/tabid\r')
    await expect.poll(() => readBuffer(page, agentTerm)).toContain(`TABID=${launched} PROJECTID=${fixture.projects.alpha}`)
    await page.evaluate(async (pid) => {
      const s = window.__pomadeStores
      await s.useTerminalsStore.getState().newTerminal(s.useWorkspaceStore.getState().projectById(pid))
    }, fixture.projects.alpha)
    const shell = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.kind === 'terminal')!
    await expect.poll(() => readBuffer(page, shell.termId!), { timeout: 15_000 }).not.toBe('')
    await writePty(page, shell.termId!, 'echo "SHELL_TAB=$POMADE_TAB_ID SHELL_PROJECT=$POMADE_PROJECT_ID"\r')
    await expect
      .poll(() => readBuffer(page, shell.termId!), { timeout: 10_000 })
      .toContain(`SHELL_TAB=${shell.id} SHELL_PROJECT=${fixture.projects.alpha}`)
    // The Workspace project's terminals name its id.
    await page.evaluate(async () => {
      const s = window.__pomadeStores
      await s.useTerminalsStore.getState().newTerminal(s.useWorkspaceStore.getState().projectById('__workspace__'))
    })
    const wsShell = (await tabsOf(page, '__workspace__')).find((t) => t.kind === 'terminal')!
    await expect.poll(() => readBuffer(page, wsShell.termId!), { timeout: 15_000 }).not.toBe('')
    await writePty(page, wsShell.termId!, 'echo "WS_PROJECT=$POMADE_PROJECT_ID"\r')
    await expect.poll(() => readBuffer(page, wsShell.termId!), { timeout: 10_000 }).toContain('WS_PROJECT=__workspace__')
    // A plain terminal is no agent tab.
    expect((await listed(agents)).map((t) => t.tabId)).toEqual([launched])
  })

  test('a session change says why: /clear, /branch (a fork, with its parent), an in-session /resume', async () => {
    await setActiveProject(page, fixture.projects.alpha)
    const termId = await termOf(page, fixture.projects.alpha, launched)
    const sessionOf = async (): Promise<string | null> => (await listed(agents)).find((t) => t.tabId === launched)?.sessionId ?? null

    await typeSubmit(page, launched, '/clear')
    await expect.poll(() => readBuffer(page, termId), { timeout: 10_000 }).toMatch(/CLEARED [0-9a-f-]{36}/)
    const cleared = /CLEARED ([0-9a-f-]{36})/.exec(await readBuffer(page, termId))![1]
    await typeSubmit(page, launched, 'first prompt after the clear')
    await expect.poll(sessionOf, { timeout: 15_000 }).toBe(cleared)

    await typeSubmit(page, launched, '/branch')
    await expect.poll(() => readBuffer(page, termId), { timeout: 10_000 }).toMatch(/BRANCHED [0-9a-f-]{36}/)
    const branched = /BRANCHED ([0-9a-f-]{36})/.exec(await readBuffer(page, termId))![1]
    await typeSubmit(page, launched, 'first prompt of the branch')
    await expect.poll(sessionOf, { timeout: 15_000 }).toBe(branched)

    await typeSubmit(page, launched, `/resume ${sessionId}`)
    await expect.poll(sessionOf, { timeout: 15_000 }).toBe(sessionId)

    // The launch's first prompt bound the first session; each command after it says why.
    expect(await sessionChangesOf(agents, launched)).toEqual([
      [sessionId, { cause: 'first', previousSessionId: null }],
      [cleared, { cause: 'clear', previousSessionId: sessionId }],
      [branched, { cause: 'fork', previousSessionId: cleared }],
      [sessionId, { cause: 'resume', previousSessionId: branched }]
    ])
    // A change without `session` carries no `session` part.
    expect((await changedEvents(agents)).filter((e) => !e.changes.includes('session') && e.session !== undefined)).toEqual([])
  })

  test('resume: a closed session reopens in a new tab; resuming a session a live tab holds focuses it', async () => {
    await page.evaluate(
      ([pid, tid]) => window.__pomadeStores.useTabsStore.getState().closeTab(pid, tid),
      [fixture.projects.alpha, launched] as const
    )
    await expect.poll(() => listed(agents)).toEqual([])
    await expect.poll(() => eventsFor(agents, launched).then((c) => c.at(-1))).toEqual(['closed'])

    const r = await callIn(agents, 'agentTabs.resume', { agentId: 'claude-test', sessionId, projectId: fixture.projects.alpha })
    expect(r.ok).toBe(true)
    const resumed = (r.value as { tabId: string }).tabId
    expect(resumed).not.toBe(launched)
    const termId = await termOf(page, fixture.projects.alpha, resumed)
    await expect.poll(() => readBuffer(page, termId), { timeout: 20_000 }).toContain(`RESUMED ${sessionId}`)
    await expect.poll(async () => (await listed(agents)).map((t) => [t.tabId, t.sessionId])).toEqual([[resumed, sessionId]])

    const again = await callIn(agents, 'agentTabs.resume', { agentId: 'claude-test', sessionId, projectId: fixture.projects.alpha })
    expect(again).toEqual({ ok: true, value: { tabId: resumed } })
    expect((await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'agent')).toHaveLength(1)

    const missing = await callIn(agents, 'agentTabs.resume', { agentId: 'claude-test', sessionId: 'no-such-session', projectId: fixture.projects.alpha })
    expect(missing.error?.code).toBe('not-found')
    expect((await callIn(agents, 'agentTabs.launch', { agentId: 'ghost' })).error?.code).toBe('not-found')
    expect((await callIn(agents, 'agentTabs.launch', { agentId: 'claude-test', mode: 'turbo' })).error?.code).toBe('invalid-params')
    expect((await callIn(agents, 'agentTabs.launch', { agentId: 'claude-test', cwd: 'Projects/missing' })).error?.code).toBe('not-found')
  })

  test('a mode the app\'s roster gives is launched with its args', async () => {
    const r = await callIn(agents, 'agentTabs.launch', { agentId: 'app-only', projectId: fixture.projects.beta, mode: 'plan' })
    expect(r.ok).toBe(true)
    const tabId = (r.value as { tabId: string }).tabId
    const tab = (await tabsOf(page, fixture.projects.beta)).find((t) => t.id === tabId)!
    expect(tab.lastCommand).toBe(`${script} --plan`)
    await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('AGENT_READY')
  })

  /** T-395 — stand-in agents that print the arguments they got, one bracket each, so a spec sees exactly
   *  what the shell handed the CLI. Resolves with the script; `restore` puts the app's roster back. */
  async function argsAgents(): Promise<{ argsScript: string; restore: () => Promise<void> }> {
    const argsScript = await seedFakeAgentScript(fixture.workspaceRoot, {
      name: 'fake-agent-args.sh',
      script: `#!/bin/zsh\nprint -r -- "ARGV=[\${(j:][:)@}]"\necho AGENT_READY\nwhile IFS= read -r line; do [[ $line == /exit ]] && exit 0; echo "AGENT_GOT: $line"; done\n`
    })
    const roster = await agents.evaluate(() => window.__agents.roster)
    await agents.evaluate(
      ([cmd, s]) => {
        // Every agent keeps its sessions in the isolated store, never the real ~/.claude or ~/.codex.
        window.__agents.roster = [
          ...(window.__agents.roster ?? []),
          {
            id: 'claude-args',
            name: 'Claude args',
            command: cmd,
            provider: 'claude',
            configDir: s,
            modes: [
              { id: 'normal', name: 'Normal', args: [] },
              { id: 'pinned', name: 'Pinned', args: ['--model', 'sonnet', '--verbose'] }
            ]
          },
          { id: 'codex-args', name: 'Codex args', command: cmd, provider: 'codex', configDir: s },
          { id: 'codex-pinned', name: 'Codex pinned', command: `${cmd} -m o3`, provider: 'codex', configDir: s }
        ]
      },
      [argsScript, store] as const
    )
    return {
      argsScript,
      restore: () =>
        agents.evaluate((r) => {
          window.__agents.roster = r
        }, roster)
    }
  }

  test('T-395 launch on a named model: --model <model> on the command, for Claude and Codex agents; the agent gets it as one argument', async () => {
    const { argsScript, restore } = await argsAgents()
    const launchArgv = async (params: Record<string, unknown>): Promise<{ command: string | undefined; argv: string }> => {
      const r = await callIn(agents, 'agentTabs.launch', { projectId: fixture.projects.beta, background: true, ...params })
      expect(r.ok, JSON.stringify(r.error)).toBe(true)
      const tabId = (r.value as { tabId: string }).tabId
      const tab = (await tabsOf(page, fixture.projects.beta)).find((t) => t.id === tabId)!
      await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('AGENT_READY')
      const argv = /ARGV=(\[.*\])/.exec(await readBuffer(page, tab.termId!))?.[1] ?? ''
      return { command: tab.lastCommand, argv }
    }

    expect(await launchArgv({ agentId: 'claude-args', model: 'claude-opus-5-5' })).toEqual({
      command: `${argsScript} --model claude-opus-5-5`,
      argv: '[--model][claude-opus-5-5]'
    })
    // The tab keeps the model, on disk too, for a revive after a restart (revive.spec.ts); the agent
    // handing the shell back clears it.
    const onModel = (await tabsOf(page, fixture.projects.beta)).find((t) => 'model' in t && t.model === 'claude-opus-5-5')!
    expect(onModel).toMatchObject({ kind: 'agent', model: 'claude-opus-5-5', agentMode: 'normal' })
    const stateFile = join(fixture.workspaceRoot, '.pomade', 'state', `${fixture.projects.beta}.json`)
    const persisted = async (): Promise<string | undefined> => {
      const state = JSON.parse(await fs.readFile(stateFile, 'utf8').catch(() => '{}')) as { openTabs?: { id: string; model?: string }[] }
      return state.openTabs?.find((t) => t.id === onModel.id)?.model
    }
    await expect.poll(persisted).toBe('claude-opus-5-5')
    await writePty(page, onModel.termId!, '/exit\r')
    await expect.poll(async () => (await tabsOf(page, fixture.projects.beta)).find((t) => t.id === onModel.id)?.kind).toBe('terminal')
    const handedBack = (await tabsOf(page, fixture.projects.beta)).find((t) => t.id === onModel.id)
    expect(handedBack && 'model' in handedBack ? handedBack.model : undefined).toBeUndefined()
    expect(handedBack && 'agentMode' in handedBack ? handedBack.agentMode : undefined).toBeUndefined()
    await expect.poll(persisted).toBeUndefined()
    expect(await launchArgv({ agentId: 'codex-args', mode: 'full-autonomy', model: ' gpt-5.5 ' })).toEqual({
      command: `${argsScript} --dangerously-bypass-approvals-and-sandbox --model gpt-5.5`,
      argv: '[--dangerously-bypass-approvals-and-sandbox][--model][gpt-5.5]'
    })
    // Quoted for the shell: the CLI gets the name exactly, as one argument.
    expect((await launchArgv({ agentId: 'claude-args', model: "it's$(echo-x)" })).argv).toBe("[--model][it's$(echo-x)]")
    // The named model wins over the mode's own.
    expect(await launchArgv({ agentId: 'claude-args', mode: 'pinned', model: 'opus' })).toEqual({
      command: `${argsScript} --verbose --model opus`,
      argv: '[--verbose][--model][opus]'
    })
    // An effort level: claude's flag, codex's config value; the tab keeps it.
    expect(await launchArgv({ agentId: 'claude-args', model: 'opus', effort: 'xhigh' })).toEqual({
      command: `${argsScript} --model opus --effort xhigh`,
      argv: '[--model][opus][--effort][xhigh]'
    })
    expect((await tabsOf(page, fixture.projects.beta)).find((t) => t.lastCommand === `${argsScript} --model opus --effort xhigh`)).toMatchObject({ effort: 'xhigh' })
    expect((await launchArgv({ agentId: 'codex-args', effort: 'high' })).argv).toBe('[-c][model_reasoning_effort=high]')
    expect((await callIn(agents, 'agentTabs.launch', { agentId: 'claude-args', projectId: fixture.projects.beta, effort: 'very high' })).error?.code).toBe('invalid-params')
    // Without a model, the command is as before.
    expect((await launchArgv({ agentId: 'claude-args', mode: 'pinned' })).argv).toBe('[--model][sonnet][--verbose]')
    expect((await launchArgv({ agentId: 'codex-pinned' })).argv).toBe('[-m][o3]')

    const opened = (await tabsOf(page, fixture.projects.beta)).length
    // Codex refuses a second model flag: a codex command that names one cannot launch on another.
    const pinned = await callIn(agents, 'agentTabs.launch', { agentId: 'codex-pinned', projectId: fixture.projects.beta, model: 'gpt-5.5' })
    expect(pinned.error?.code).toBe('invalid-params')
    expect(pinned.error?.message).toContain('names its own model')
    for (const model of ['', 'two words', 'a\nb', '--dangerously-skip-permissions', 5]) {
      expect((await callIn(agents, 'agentTabs.launch', { agentId: 'claude-args', projectId: fixture.projects.beta, model })).error?.code).toBe('invalid-params')
    }
    expect(await tabsOf(page, fixture.projects.beta)).toHaveLength(opened)

    await restore()
  })

  test('T-395 resume in a mode, on a model and at an effort the app names: each on the resume command, and the tab keeps them', async () => {
    const { restore } = await argsAgents()
    // A resume in a mode the app names: the mode's args go with the resume command; without one, none.
    const alphaReal = await fs.realpath(join(fixture.workspaceRoot, 'Projects/alpha'))
    const sessionDir = join(store, 'projects', alphaReal.replace(/[^a-zA-Z0-9]/g, '-'))
    await fs.mkdir(sessionDir, { recursive: true })
    for (const id of ['mode-session-1', 'mode-session-2']) {
      await fs.writeFile(join(sessionDir, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' }, timestamp: new Date().toISOString() })}\n`)
    }
    const resumeArgv = async (params: Record<string, unknown>): Promise<string> => {
      const r = await callIn(agents, 'agentTabs.resume', { agentId: 'claude-args', projectId: fixture.projects.alpha, background: true, ...params })
      expect(r.ok, JSON.stringify(r.error)).toBe(true)
      const tab = (await tabsOf(page, fixture.projects.alpha)).find((t) => t.id === (r.value as { tabId: string }).tabId)!
      await expect.poll(() => readBuffer(page, tab.termId!), { timeout: 20_000 }).toContain('AGENT_READY')
      return /ARGV=(\[.*\])/.exec(await readBuffer(page, tab.termId!))?.[1] ?? ''
    }
    expect(await resumeArgv({ sessionId: 'mode-session-1', mode: 'pinned' })).toBe('[--model][sonnet][--verbose][--resume][mode-session-1]')
    expect(await resumeArgv({ sessionId: 'mode-session-2' })).toBe('[--resume][mode-session-2]')
    // The tab keeps the mode a resume names, for a revive; a resume that names none keeps none.
    const resumedTabs = (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'agent' && t.resumeSessionId?.startsWith('mode-session-'))
    expect(resumedTabs.map((t) => [t.resumeSessionId, 'agentMode' in t ? t.agentMode : undefined]).sort()).toEqual([
      ['mode-session-1', 'pinned'],
      ['mode-session-2', undefined]
    ])
    expect((await callIn(agents, 'agentTabs.resume', { agentId: 'claude-args', sessionId: 'mode-session-2', mode: 'turbo' })).error?.code).toBe('invalid-params')
    expect((await callIn(agents, 'agentTabs.resume', { agentId: 'claude-args', sessionId: 'mode-session-2', mode: 'a/b' })).error?.code).toBe('invalid-params')

    // A resume on a model and at an effort the app names: both go after the resume args, the named
    // model wins over the mode's own, and the tab keeps them for a revive.
    for (const id of ['model-session-1', 'model-session-2']) {
      await fs.writeFile(join(sessionDir, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' }, timestamp: new Date().toISOString() })}\n`)
    }
    expect(await resumeArgv({ sessionId: 'model-session-1', model: ' opus ', effort: 'max' })).toBe('[--resume][model-session-1][--model][opus][--effort][max]')
    expect(await resumeArgv({ sessionId: 'model-session-2', mode: 'pinned', model: 'haiku' })).toBe('[--verbose][--resume][model-session-2][--model][haiku]')
    const onModels = (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'agent' && t.resumeSessionId?.startsWith('model-session-'))
    expect(
      onModels.map((t) => [t.resumeSessionId, 'model' in t ? t.model : undefined, 'effort' in t ? t.effort : undefined, 'agentMode' in t ? t.agentMode : undefined]).sort()
    ).toEqual([
      ['model-session-1', 'opus', 'max', undefined],
      ['model-session-2', 'haiku', undefined, 'pinned']
    ])
    const alphaTabs = (await tabsOf(page, fixture.projects.alpha)).length
    for (const bad of [{ model: 'two words' }, { effort: '-x' }, { model: '' }]) {
      expect((await callIn(agents, 'agentTabs.resume', { agentId: 'claude-args', sessionId: 'mode-session-2', ...bad })).error?.code).toBe('invalid-params')
    }
    const codexPinned = await callIn(agents, 'agentTabs.resume', { agentId: 'codex-pinned', sessionId: 'mode-session-2', model: 'gpt-5.5' })
    expect(codexPinned.error?.code).toBe('invalid-params')
    expect(codexPinned.error?.message).toContain('names its own model')
    expect(await tabsOf(page, fixture.projects.alpha)).toHaveLength(alphaTabs)
    await restore()
  })

  test('the "+" menu lists the app\'s roster; the Session history button opens the app\'s Sessions view', async () => {
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-agent-app-only')).toHaveText('App-only agent')
    await expect(page.getByTestId('tab-add-agent-claude-test')).toHaveText('Claude Test')
    await expect(page.getByTestId('tab-add-agent-claude')).toHaveCount(0)
    await shot(page.getByTestId('tab-add-menu'), 'plus-menu-app-roster.png')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-add-menu')).toHaveCount(0)

    await page.getByTestId('session-history-open').click()
    await expect(page.getByTestId('session-history')).toHaveCount(0)
    const project = await activeProjectOf(page)
    await expect
      .poll(async () => (await tabsOf(page, project)).filter((t) => t.kind === 'app').map((t) => (t as { route?: string }).route))
      .toEqual(['sessions'])
    await expect(agents.locator('#route')).toHaveText('Route: "sessions"')
    await shot(page, 'agents-app-sessions.png')
  })

  test('while the app answers, its commands and its list win over .pomade/agents.json', async () => {
    await fs.writeFile(
      join(fixture.workspaceRoot, '.pomade', 'agents.json'),
      JSON.stringify({ commands: { 'claude-test': '/no/such/claude-test', 'app-only': '/no/such/app-only' }, hidden: ['app-only'] })
    )
    const roster = await page.evaluate(() => window.pomade.agents.roster())
    expect(roster.map((a) => [a.id, a.command, a.resolved])).toEqual([
      ['claude-test', script, true],
      ['app-only', script, true]
    ])
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-agent-app-only')).toBeVisible()
    await expect(page.getByTestId('tab-add-agent-claude-test')).toBeVisible()
    const before = (await tabsOf(page, fixture.projects.beta)).map((t) => t.id)
    await page.getByTestId('tab-add-agent-claude-test').click()
    await expect
      .poll(async () => (await tabsOf(page, fixture.projects.beta)).filter((t) => !before.includes(t.id)).map((t) => t.lastCommand))
      .toEqual([script])

    // The mapping dialog's save has no effect here, so it says whose setting the command is.
    const refused = await page.evaluate(() =>
      window.pomade.agents.setCommand('claude-test', 'other').then(
        () => '',
        (e: unknown) => String(e)
      )
    )
    expect(refused).toContain("set in the Agents app")
    expect(JSON.parse(await fs.readFile(join(fixture.workspaceRoot, '.pomade', 'agents.json'), 'utf8')).commands['claude-test']).toBe('/no/such/claude-test')
  })

  test('an agents app that stops answering: the "+" menu falls back to Pomade\'s own scan, and agents.json applies again', async () => {
    await agents.evaluate(() => {
      window.__agents.silent = true
    })
    await fs.writeFile(join(fixture.workspaceRoot, '.pomade', 'agents.json'), JSON.stringify({ commands: {}, hidden: ['codex'] }))
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-agent-claude')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('tab-add-agent-codex')).toHaveCount(0)
    await expect(page.getByTestId('tab-add-agent-app-only')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })
})

// The bind window is short here, so a pause longer than it is a few seconds instead of half a minute.
test.describe('a pause after /clear or /branch longer than the bind window', () => {
  const WINDOW_MS = 4_000
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let agents: Frame

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    const script = await seedFakeAgentScript(fixture.workspaceRoot, { script: FAKE_AGENT_TABS })
    const store = join(fixture.userDataDir, 'agent-store')
    await fs.mkdir(store, { recursive: true })
    app = await launchApp(fixture, {
      POMADE_DEV_APPS: AGENTS_DIR,
      FAKE_AGENT_STORE: store,
      POMADE_TEST_SESSION_BIND_WINDOW_MS: String(WINDOW_MS)
    })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await setActiveProject(page, fixture.projects.beta)
    await openHelloFromMenu(page, 'pomade-agents')
    agents = await agentsFrame(page)
    await agents.evaluate(
      ([s, cmd]) => {
        window.__agents.roster = [{ id: 'claude-test', name: 'Claude Test', command: cmd, provider: 'claude', configDir: s }]
      },
      [store, script] as const
    )
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await fixture?.cleanup()
  })

  test('the tab is bound to the new session, and the app hears why and which session it left', async () => {
    test.slow()
    const alpha = fixture.projects.alpha
    const r = await callIn(agents, 'agentTabs.launch', { agentId: 'claude-test', projectId: alpha, prompt: 'hello there' })
    const tabId = (r.value as { tabId: string }).tabId
    const termId = await termOf(page, alpha, tabId)
    const sessionOf = async (): Promise<string | null> => (await listed(agents)).find((t) => t.tabId === tabId)?.sessionId ?? null
    await expect.poll(sessionOf, { timeout: 20_000 }).toMatch(/^[0-9a-f-]{36}$/)
    const first = (await sessionOf())!

    /** The command, a pause past the window, then a message: the session the agent moved to. */
    const moveTo = async (command: string, said: RegExp): Promise<string> => {
      const before = await sessionOf()
      await typeSubmit(page, tabId, command)
      await expect.poll(() => readBuffer(page, termId), { timeout: 10_000 }).toMatch(said)
      const id = said.exec(await readBuffer(page, termId))![1]
      await expectQuiet(async () => expect(await sessionOf()).toBe(before), WINDOW_MS + 1_000)
      await typeSubmit(page, tabId, `a message after ${command.slice(1)}`)
      await expect.poll(sessionOf, { timeout: 15_000 }).toBe(id)
      return id
    }
    const cleared = await moveTo('/clear', /CLEARED ([0-9a-f-]{36})/)
    const branched = await moveTo('/branch', /BRANCHED ([0-9a-f-]{36})/)
    expect(await sessionChangesOf(agents, tabId)).toEqual([
      [first, { cause: 'first', previousSessionId: null }],
      [cleared, { cause: 'clear', previousSessionId: first }],
      [branched, { cause: 'fork', previousSessionId: cleared }]
    ])
    await expect(page.getByTestId(`tab-unbound-${tabId}`)).toHaveCount(0)
  })
})
