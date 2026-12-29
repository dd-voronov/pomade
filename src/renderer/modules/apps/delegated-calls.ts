// Pomade — E-030: Host API calls whose work is renderer-owned state. Main has already gated the
// capability and validated the params (and checked the paths on disk); it hands the call back
// as `{ delegate }` and the frame bridge serves it here, against the stores.
//
//   files.reveal       — T-275: the Files panel of the target project (the Workspace project when the path
//                        lies outside its folder) shows, expanded to the path, which is selected
//   tabs.openFile      — open (or focus) the file's doc tab in the target project, right of its
//                        active tab, and switch to that project — except for a tab frame's call that
//                        names no project: it opens in the frame's own project, which stays behind
//                        the project in front. T-358: a tab in front takes the keyboard focus (a
//                        fresh one with its caret at the document's start), after the open overlay
//                        closes when one is open
//   tabs.openTerminal  — a terminal tab in `cwd` running `command`, same placement and switch
//   tabs.openAttached  — E-034: a terminal tab attached to an app's session, same placement and switch
//   tabs.openLink      — T-394: a web link opens as Pomade's own links open (`web-links.ts`): a browser
//                        tab, same placement and switch, or the default browser, where nothing moves
//   files.findByName   — T-400: the words looked up in main's name index (`fs.findWords`), nearest first
//                        from the target project: its folder, its group's project folders
//                        (`stores/name-scope.ts`), the workspace; `within` resolved to project folders
//   project.list       — the Projects panel's groups → projects tree (`project-list.ts`), each with its
//                        icon (`project-icons.ts`), answered once the workspace's projects are loaded:
//                        a backend may ask before Pomade is ready, and an empty store there is not an
//                        empty workspace
//   project.get/setSettings — the calling app's entry in `Project.appSettings` (merge; null removes)
//   project.get/setAgents   — `Project.visibleAgents` (the Workspace project: every agent, read-only)
//   project.create     — T-407: the name, the folder and the group checked against the projects
//                        (`projectCreateRefusal`), then the dialog's steps (`new-project.ts`): a new
//                        folder created, the project added (not made active), its repository started
//                        when asked; a failed first commit is the answer's `gitProblem`
//   project.activate   — T-324: the project becomes active, its tabs as they are; the Projects panel
//                        reveals its row (T-311)
//   files.pickFolder   — resolves the root project to its folder, then main's native picker
//                        (`apps.pickFolder`, which re-checks the frame and the paths)
//   tabs.openApp       — E-027: open or focus the calling app's own tab at a route (`openAppRoute`);
//                        T-268: with `key`, that keyed tab; T-415: `background` brings nothing in front
//   tabs.update        — T-415: the calling app's keyed tab: title, unread dot, `quiet`, state
//   tabs.setRoute      — T-269: the calling tab frame navigated by itself — its tab records the route,
//                        and the frame gets no `route.changed` for it
//   tabs.setTitle      — T-268: the calling tab frame retitles its own tab, unless the user renamed it
//   tabs.close         — T-268: the calling tab frame closes its own tab, as the user's close does
//   overlay.open       — T-236: the calling app's overlay at a route, height and anchor
//                        (`overlay-store.ts`) — only while the calling frame is shown; closing
//                        returns focus to that frame
//   overlay.resize     — T-238: the overlay frame's new height (the card clamps it)
//   overlay.close      — E-027: answered here; the frame bridge then closes the overlay frame
//   panel.show         — T-325: the calling app's panel for the icon main resolved comes forward in the
//                        active project's side panel, expanded — a click on that strip icon, minus its
//                        tab — at `route` when given (`app-panel-routes.ts`); focus is not moved
//   pictures.show      — T-384: the picture popup over the window — only while the calling frame is shown;
//                        closing it returns the keyboard to that frame
//   screen.open        — T-401: the calling app's screen (the one main resolved, its `key` frame) comes in
//                        front of the project's columns (`screen-store.ts`) — only while the calling
//                        frame is shown; the screen frame takes the keyboard (`ScreenHost`)
//   screen.close       — T-401: the calling screen frame goes away, after the answer
//   apps.open          — T-409: a page of the app it names — what that app's own `tabs.openApp` or
//                        `screen.open` opens, by the same code — only while the calling frame is shown
//   browsers.take / useSignIn — T-420: the page an agent works on comes to show beside the calling frame and
//                        the user takes it, or lets it use a kept sign-in (`modules/agent-pages`) — only while
//                        the calling frame is shown
//   tabs.openBrowser   — T-420: that page's tab, in its own project
//   groupRow.setCount  — T-405: the number on the app's group row in a top-level group (a mark,
//                        `group-rows.ts`), once the workspace's groups are loaded
//   workspaceRow.setCount — T-449: the number on the app's row under Workspace (a mark, `workspace-rows.ts`)
//   workspaceRow.get   — T-449: whether the user hid that row, once the settings are loaded
//   git.getState / git.watch / git.unwatch — the git-state snapshot, scoped (`git-calls.ts`)
//   git.reveal         — T-320: the Git panel of the target project (the Workspace project when the
//                        repo is outside its scope) shows the repo's view, as a click on its row (T-353)
//   notices.post       — E-032: the notice joins the notices store (list + toast); an action without
//                        a project belongs to the caller's project (`postingProject`)
//   notices.withdraw   — T-383: the app's notice with that key leaves the store
//   agentTabs.*        — E-033: the agent tabs (`modules/agents/agent-tab-calls.ts`)
//
// A call's target project is `params.projectId`, else `home` — the project of the calling surface
// (PLATFORM rule 9): a tab frame's tab's project, even while another project is in front; the active
// project for a panel or an overlay frame; the Workspace project for a screen frame, a backend or a
// command (`socket-bridge.ts`). A call that shows a project (`showProject`) brings it in front of an
// app's screen too. An id that names no project (nor the Workspace project) is `not-found`.

import {
  brokerErrors,
  checkAppPageOf,
  mergeProjectSettings,
  projectCreateRefusal,
  settingsSizeProblem,
  type AppPage,
  type CheckedAppPage,
  type CheckedOpenScreenParams,
  type JsonValue,
  type OpenAppParams,
  type ProjectRef
} from 'pomade-kit/protocol'

import {
  WORKSPACE_PROJECT_ID,
  type AppCallOutcome,
  type AppTab,
  type AppDelegatedCall,
  type HostedApp,
  type Id,
  type Project
} from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useAppsStore } from '../../stores/apps-store'
import { useRevealStore } from '../../stores/reveal-store'
import { useSidePanelStore } from '../../stores/side-panel-store'
import { useJumpStore } from '../../stores/jump-store'
import { useTabsStore } from '../../stores/tabs-store'
import { screenFrameId, useScreenStore } from '../../stores/screen-store'
import { openTabIn } from '../../stores/show-tab'
import { servePopups } from './popup-calls'
import { useTerminalsStore } from '../../stores/terminals-store'
import { buildAllProjects, useWorkspaceStore } from '../../stores/workspace-store'
import { nameScopeOf } from '../../stores/name-scope'
import { isDocTabOf } from '@shared/doc-version'
import { reposInScope, type GitSnapshot } from '@shared/git-state'
import { loadGitState } from '../git/git-state-store'
import { GIT_PANEL } from '../git/panel/GitPanel'
import { useGitPanelStore } from '../git/panel/git-panel-store'
import { giveKeyboard } from './page-keyboard'
import { serveGit } from './git-calls'
import { afterQueuedNotices, useNoticesStore } from '../../stores/notices-store'
import { showPictures } from '../editor/picture/picture-popup-store'
import { updateAppTab } from './app-tab-marks'
import { openAppRoute, type BringTab } from './open-app'
import { useOverlayStore } from './overlay-store'
import { openAttachedTab } from '../terminal/open-attached'
import { linkPlace, openBrowserTab, openLinkAt } from '../browser/web-links'
import { loadIcons } from './project-icons'
import { buildProjectList } from './project-list'
import { openAgentPageTab } from '../agent-pages/agent-page-tabs'
import { serveHandOver } from '../agent-pages/hand-over'
import { serveAgentTabs } from '../agents/agent-tab-calls'
import { useAppPanelRoutes } from '../side-panels/app-panel-routes'
import { iconAction } from '../side-panels/app-placement'
import { appStripKey } from '../side-panels/strip-model'
import { groupRowShownFor, setGroupRowCount } from '../projects-panel/group-rows'
import { workspaceRowHidden, setWorkspaceRowCount } from '../projects-panel/workspace-rows'
import { revealGroupRow } from '../projects-panel/useRevealActiveProject'
import { newProject, startRepository } from '../projects-panel/new-project'

/** Resolves once the workspace's config (groups, projects) is in the store. With no workspace open
 *  (the folder picker) it waits for one; main's delegate timeout bounds a socket client's wait. */
function workspaceLoaded(): Promise<void> {
  if (useWorkspaceStore.getState().hydrated) return Promise.resolve()
  return new Promise((resolve) => {
    const off = useWorkspaceStore.subscribe((s) => {
      if (!s.hydrated) return
      off()
      resolve()
    })
  })
}

/** Resolves once the workspace's settings are in the store. */
function settingsLoaded(): Promise<void> {
  if (useAppSettingsStore.getState().hydrated) return Promise.resolve()
  return new Promise((resolve) => {
    const off = useAppSettingsStore.subscribe((s) => {
      if (!s.hydrated) return
      off()
      resolve()
    })
  })
}

function notFound(message: string): AppCallOutcome {
  return { ok: false, error: { code: 'not-found', message } }
}

/** The app cannot open. The user reads this when a notice or a link of the app is clicked. */
function appAway(appId: string): AppCallOutcome {
  const app = useAppsStore.getState().apps.find((a) => a.id === appId)
  return notFound(app?.disabled ? `${app.name} is disabled. Enable it in Settings ▸ Apps.` : `App "${appId}" is not available`)
}

/** The frame a delegated call came from. */
export interface CallerFrame {
  /** Whether it is shown now: an active tab, the shown panel. */
  isShown: () => boolean
  /** Its `<iframe>` element in Pomade's document. */
  element: HTMLElement
  /** T-268 — a tab frame's tab (wherever it is now); absent for a panel or an overlay. */
  tabId?: Id
  /** T-401 — a screen frame's id (`screen-store.ts`); absent for every other frame. */
  screenId?: string
  /** T-269 — the frame says it renders `route` now (`tabs.setRoute`): no `route.changed` for it. */
  atRoute?: (route: string) => void
}

/** An app tab by id, in whichever project's strip it is now. */
function findTab(tabId: Id): { projectId: Id; tab: AppTab } | null {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t): t is AppTab => t.id === tabId && t.kind === 'app')
    if (tab) return { projectId, tab }
  }
  return null
}

/** The project a call targets, or null when the id names none. */
function targetProject(projectId: string | undefined, home: ProjectRef): Id | null {
  const id = projectId ?? home.id
  if (id === WORKSPACE_PROJECT_ID) return id
  return useWorkspaceStore.getState().projects.some((p) => p.id === id) ? id : null
}

/** Load `projectId`'s tabs, so a tab opened now is never replaced by hydration, and show the project
 *  — also over an app's screen — unless `stayPut`: the project or screen in front stays in front. A call
 *  that opens a tab there goes through `openTabIn` (`show-tab.ts`). */
async function showProject(projectId: Id, stayPut = false): Promise<void> {
  await useTabsStore.getState().hydrateProject(projectId)
  if (!stayPut) useWorkspaceStore.getState().setActiveProject(projectId)
}

/** The project whose Files panel shows `path`: `projectId` when `path` lies in its folder, else the
 *  Workspace project (rooted at the workspace, so it shows every path). */
function revealProject(projectId: Id, path: string): Id {
  const root = buildAllProjects(useWorkspaceStore.getState().projects).find((p) => p.id === projectId)?.rootPath ?? ''
  return root === '' || path === root || path.startsWith(`${root}/`) ? projectId : WORKSPACE_PROJECT_ID
}

/** The project whose Git panel shows repo `root`: `projectId` when the repo is in its scope (at or
 *  below its folder, or the repo holding it — what its panel lists), else the Workspace project. */
function gitRevealProject(projectId: Id, root: string, snapshot: GitSnapshot): Id {
  if (projectId === WORKSPACE_PROJECT_ID) return projectId
  const folder = buildAllProjects(useWorkspaceStore.getState().projects).find((p) => p.id === projectId)?.rootPath ?? ''
  return reposInScope(snapshot, folder).some((r) => r.root === root) ? projectId : WORKSPACE_PROJECT_ID
}

function invalid(message: string): AppCallOutcome {
  return { ok: false, error: { code: 'invalid-params', message } }
}

/** A real project for settings / agent-list calls: the Workspace project has none of its own. */
function realProject(projectId: string, what: string): Project | AppCallOutcome {
  if (projectId === WORKSPACE_PROJECT_ID) return invalid(`The Workspace project has no ${what}`)
  return useWorkspaceStore.getState().projects.find((p) => p.id === projectId) ?? notFound(`No project ${JSON.stringify(projectId)}`)
}

function isOutcome(v: Project | AppCallOutcome): v is AppCallOutcome {
  return 'ok' in v
}

/** `appSettings` with `appId`'s entry replaced by `settings` — dropped when empty, and the whole
 *  map dropped when nothing is left. */
function withAppSettings(
  all: Project['appSettings'],
  appId: string,
  settings: Record<string, JsonValue>
): Project['appSettings'] {
  const next = { ...all }
  if (Object.keys(settings).length > 0) next[appId] = settings
  else delete next[appId]
  return Object.keys(next).length > 0 ? next : undefined
}

/** Open or focus `app`'s own tab as `tabs.openApp` with `params` does, in `projectId` (checked).
 *  `callerTabId`: the tab whose frame asks. */
async function openTabPage(app: HostedApp, params: OpenAppParams, projectId: Id, bring: BringTab, callerTabId?: Id): Promise<void> {
  // The tab first, its project after it: the tab active there before never comes in front on the way.
  await showProject(projectId, true)
  const { route, key, title, kind } = params
  openAppRoute(
    app,
    route ?? '',
    projectId,
    key === undefined
      ? undefined
      : { key, ...(title !== undefined ? { title } : {}), ...(kind !== undefined ? { kind } : {}) },
    bring,
    callerTabId
  )
}

/** Bring `app`'s screen in front as `screen.open` with `params` does. */
function openScreenPage(app: HostedApp, { screen, key, route }: CheckedOpenScreenParams): void {
  useScreenStore.getState().open(app.id, screen, key, route)
}

/** Open a page of `app`, checked: what the app's own `tabs.openApp` or `screen.open` opens. A tab that names
 *  no project opens in `home`. */
async function openPage(app: HostedApp, page: CheckedAppPage, home: ProjectRef, bring: BringTab, callerTabId?: Id): Promise<AppCallOutcome> {
  if ('screen' in page) {
    openScreenPage(app, page.screen)
    return { ok: true, value: {} }
  }
  const { projectId: named } = page.tab
  await workspaceLoaded()
  const projectId = targetProject(named, home)
  if (projectId === null) return notFound(`No project ${JSON.stringify(named)}`)
  await openTabPage(app, page.tab, projectId, bring, callerTabId)
  return { ok: true, value: {} }
}

/** T-414 — the user opens a page an app named beforehand (a view's "Open in project", a notice): checked
 *  against the app's manifest now, and always brought in front. */
export async function openAppPage(appId: string, page: AppPage, home: ProjectRef): Promise<AppCallOutcome> {
  const app = useAppsStore.getState().apps.find((a) => a.id === appId && !a.unavailable)
  if (!app) return appAway(appId)
  const checked = checkAppPageOf(page, app)
  return checked.ok ? openPage(app, checked.value, home, 'front') : { ok: false, error: checked.error }
}

export async function serveDelegated(
  call: AppDelegatedCall,
  /** Where a call that names no project acts: the calling surface's project (see the header). */
  home: ProjectRef,
  frameId: string,
  /** The project a notice posted without a project belongs to: a tab frame's tab's project, a command's
   *  terminal tab's; default `home`. */
  postingProject?: Id,
  /** The calling frame; a socket client has none and never asks for what needs one. */
  caller?: CallerFrame
): Promise<AppCallOutcome> {
  // A tab frame's call that names no project opens its tab in the frame's own project and leaves the
  // project in front where it is: a hidden tab's background work never moves the user.
  const named = 'projectId' in call.params ? call.params.projectId : undefined
  const stayPut = named === undefined && caller?.tabId !== undefined
  switch (call.method) {
    case 'git.getState':
    case 'git.watch':
    case 'git.unwatch':
      return serveGit(call, frameId)
    case 'files.pickFolder': {
      const rootId = call.params.root ?? WORKSPACE_PROJECT_ID
      const root =
        rootId === WORKSPACE_PROJECT_ID ? '' : useWorkspaceStore.getState().projects.find((p) => p.id === rootId)?.rootPath
      if (root === undefined) return notFound(`No project ${JSON.stringify(rootId)}`)
      return window.pomade.apps.pickFolder(frameId, root, call.params.initial)
    }
    case 'files.findByName': {
      await workspaceLoaded()
      const target = targetProject(call.params.projectId, home)
      if (target === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const projects = useWorkspaceStore.getState().projects
      const within: string[] = []
      for (const id of call.params.within ?? []) {
        const root = id === WORKSPACE_PROJECT_ID ? '' : projects.find((p) => p.id === id)?.rootPath
        if (root === undefined) return notFound(`No project ${JSON.stringify(id)}`)
        within.push(root)
      }
      const results = await window.pomade.fs.findWords(
        call.params.words,
        nameScopeOf(target),
        call.params.within ? within : undefined
      )
      return { ok: true, value: { results } }
    }
    case 'project.list': {
      await workspaceLoaded()
      const ws = useWorkspaceStore.getState()
      const iconOf = await loadIcons([...ws.groups, ...ws.projects])
      return { ok: true, value: buildProjectList(ws.groups, ws.projects, ws.ungroupedOrder, iconOf) }
    }
    case 'project.getSettings': {
      const project = realProject(call.params.projectId, 'project settings')
      if (isOutcome(project)) return project
      return { ok: true, value: { settings: structuredClone(project.appSettings?.[call.appId] ?? {}) } }
    }
    case 'project.setSettings': {
      const project = realProject(call.params.projectId, 'project settings')
      if (isOutcome(project)) return project
      const merged = mergeProjectSettings(project.appSettings?.[call.appId] ?? {}, call.params.settings)
      const tooBig = settingsSizeProblem(merged)
      if (tooBig) return invalid(tooBig)
      useWorkspaceStore
        .getState()
        .updateProject(project.id, { appSettings: withAppSettings(project.appSettings, call.appId, merged) })
      return { ok: true, value: { settings: structuredClone(merged) } }
    }
    case 'project.getAgents': {
      if (call.params.projectId === WORKSPACE_PROJECT_ID) return { ok: true, value: { visibleAgents: ['*'] } }
      const project = realProject(call.params.projectId, 'agent list')
      if (isOutcome(project)) return project
      return { ok: true, value: { visibleAgents: [...project.visibleAgents] } }
    }
    case 'project.setAgents': {
      const project = realProject(call.params.projectId, 'agent list')
      if (isOutcome(project)) return project
      useWorkspaceStore.getState().updateProject(project.id, { visibleAgents: [...call.params.visibleAgents] })
      return { ok: true, value: {} }
    }
    case 'project.create': {
      await workspaceLoaded()
      const { name, groupId, folder } = call.params
      const ws = useWorkspaceStore.getState()
      const refusal = projectCreateRefusal(call.params, {
        projects: ws.projects.map((p) => ({ name: p.name, root: p.rootPath })),
        hasGroup: (id) => ws.groups.some((g) => g.id === id)
      })
      if (refusal) return { ok: false, error: refusal }
      if (folder.kind === 'new') await window.pomade.fs.createDir(folder.path)
      const project = newProject({ name, groupId: groupId ?? undefined, rootPath: folder.path }, useWorkspaceStore.getState().projects)
      useWorkspaceStore.getState().addProject(project)
      const failure = folder.git ? await startRepository(folder.path, name) : null
      const ref: ProjectRef = { id: project.id, kind: 'project', name: project.name, root: project.rootPath }
      return { ok: true, value: failure ? { project: ref, gitProblem: failure.message } : { project: ref } }
    }
    case 'project.activate': {
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      await showProject(projectId)
      return { ok: true, value: {} }
    }
    case 'files.reveal': {
      const target = targetProject(call.params.projectId, home)
      if (target === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const projectId = revealProject(target, call.params.path)
      await showProject(projectId)
      // The project's chosen panel loads first, so it cannot overwrite Files after the reveal selects it.
      await useSidePanelStore.getState().hydrateProject(projectId)
      const settings = useAppSettingsStore.getState()
      if (settings.layout.fileTreeCollapsed) await settings.setFileTreeCollapsed(false)
      // The side panel brings Files forward and the file tree expands to the path, for this request.
      useRevealStore.getState().reveal(call.params.path, projectId, { expand: true })
      return { ok: true, value: {} }
    }
    case 'git.reveal': {
      const target = targetProject(call.params.projectId, home)
      if (target === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const snapshot = await loadGitState()
      if (!snapshot.repos.some((r) => r.root === call.root)) return notFound(`No repository at ${JSON.stringify(call.params.path)}`)
      const projectId = gitRevealProject(target, call.root, snapshot)
      await showProject(projectId)
      // The project's chosen panel loads first, so it cannot overwrite Git after it is selected.
      await useSidePanelStore.getState().hydrateProject(projectId)
      const settings = useAppSettingsStore.getState()
      if (settings.layout.fileTreeCollapsed) await settings.setFileTreeCollapsed(false)
      useSidePanelStore.getState().select(projectId, GIT_PANEL)
      useGitPanelStore.getState().revealRepo(projectId, call.root)
      return { ok: true, value: {} }
    }
    case 'tabs.openFile': {
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      let wasOpen = false
      const tabId = await openTabIn(projectId, stayPut, () => {
        const tabs = useTabsStore.getState()
        wasOpen = (tabs.tabsByProject[projectId] ?? []).some((t) => isDocTabOf(t, call.params.path))
        return tabs.openDocByPath(projectId, call.params.path)
      })
      // The tab in front takes the keyboard: a fresh one with its caret at the document's start, an
      // open one where its caret is — after the open overlay closes, if one is open.
      if (useWorkspaceStore.getState().activeProjectId === projectId) {
        const focus = (): void => useJumpStore.getState().focusTab(tabId, wasOpen ? 'focus' : 'start')
        if (useOverlayStore.getState().open) useOverlayStore.getState().focusOnClose(focus)
        else focus()
      }
      return { ok: true, value: {} }
    }
    case 'tabs.openTerminal': {
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const { cwd, command, title } = call.params
      await openTabIn(projectId, stayPut, () =>
        useTerminalsStore.getState().newCommandTerminal(projectId, {
          cwd,
          startedByApp: call.appId,
          ...(command !== undefined ? { command } : {}),
          ...(title !== undefined ? { title } : {})
        })
      )
      return { ok: true, value: {} }
    }
    case 'tabs.openAttached': {
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      await openTabIn(projectId, stayPut, () => openAttachedTab(projectId, call.params.session, call.params.title))
      return { ok: true, value: {} }
    }
    case 'tabs.openLink': {
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const place = linkPlace(call.params.url)
      if (place === 'pomade') await openTabIn(projectId, stayPut, () => openBrowserTab(projectId, { url: call.params.url }))
      else await openLinkAt(call.params.url, place)
      return { ok: true, value: {} }
    }
    case 'tabs.openApp': {
      await workspaceLoaded()
      const projectId = targetProject(call.params.projectId, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(call.params.projectId)}`)
      const app = useAppsStore.getState().apps.find((a) => a.id === call.appId && !a.unavailable)
      if (!app) return appAway(call.appId)
      await openTabPage(app, call.params, projectId, call.params.background ? 'background' : stayPut ? 'in-project' : 'front', caller?.tabId)
      return { ok: true, value: {} }
    }
    case 'tabs.update': {
      const { projectId: _named, ...change } = call.params
      await workspaceLoaded()
      const projectId = targetProject(named, home)
      if (projectId === null) return notFound(`No project ${JSON.stringify(named)}`)
      await showProject(projectId, true)
      if (updateAppTab(projectId, call.appId, change)) return { ok: true, value: {} }
      return notFound(`No open tab with key ${JSON.stringify(change.key)} in project ${JSON.stringify(projectId)}`)
    }
    case 'tabs.setRoute': {
      const own = caller?.tabId === undefined ? null : findTab(caller.tabId)
      if (!own) return invalid('tabs.setRoute is only for a tab frame')
      const { projectId, tab } = own
      const { route } = call.params
      // The frame first, so the tab's new route reaches it as where it already is.
      caller?.atRoute?.(route)
      if (tab.route !== route) useTabsStore.getState().updateTab(projectId, tab.id, { route })
      return { ok: true, value: {} }
    }
    case 'tabs.setTitle': {
      const own = caller?.tabId === undefined ? null : findTab(caller.tabId)
      if (!own) return invalid('tabs.setTitle is only for a tab frame')
      const { projectId, tab } = own
      if (!tab.renamed && !(tab.title === call.params.title && tab.appTitled === true)) {
        useTabsStore.getState().updateTab(projectId, tab.id, { title: call.params.title, appTitled: true })
      }
      return { ok: true, value: {} }
    }
    case 'tabs.close': {
      const own = caller?.tabId === undefined ? null : findTab(caller.tabId)
      if (!own) return invalid('tabs.close is only for a tab frame')
      // After the answer is posted: closing takes this very frame away.
      const { projectId, tab } = own
      setTimeout(() => useTabsStore.getState().requestClose(projectId, tab.id), 0)
      return { ok: true, value: {} }
    }
    case 'overlay.open': {
      // A background frame never pops UI over the user.
      if (!caller?.isShown()) return invalid('overlay.open needs a visible frame: an active tab or the shown panel')
      const app = useAppsStore.getState().apps.find((a) => a.id === call.appId && !a.unavailable)
      if (!app) return notFound(`App "${call.appId}" is not available`)
      const { height, anchor } = call.params
      useOverlayStore.getState().show(app.id, call.params.route ?? '', {
        ...(height !== undefined ? { height } : {}),
        ...(anchor !== undefined ? { anchor } : {}),
        opener: caller.element
      })
      return { ok: true, value: {} }
    }
    case 'panel.show': {
      const app = useAppsStore.getState().apps.find((a) => a.id === call.appId && !a.unavailable)
      if (!app) return notFound(`App "${call.appId}" is not available`)
      // An icon the user set to open a tab has no panel to show.
      const icon = app.strip.find((s) => s.id === call.params.icon)
      if (icon && iconAction(icon.action, useAppSettingsStore.getState().appPlacement[app.id]?.opens) === 'tab') {
        return notFound(`The user set ${app.name} to open in a tab: it has no side panel`)
      }
      const projectId = useWorkspaceStore.getState().activeProjectId
      // The project's chosen panel loads first, so it cannot overwrite this selection.
      await useSidePanelStore.getState().hydrateProject(projectId)
      const key = appStripKey(app.id, call.params.icon)
      // The route first: a panel frame this call mounts opens at it; a mounted one gets `route.changed`.
      if (call.params.route !== undefined) useAppPanelRoutes.getState().setRoute(key, call.params.route)
      useSidePanelStore.getState().select(projectId, key)
      const settings = useAppSettingsStore.getState()
      if (settings.layout.fileTreeCollapsed) await settings.setFileTreeCollapsed(false)
      // The side panel is one of the project's columns: it comes in front of an app's screen.
      useWorkspaceStore.getState().setActiveProject(projectId)
      return { ok: true, value: {} }
    }
    case 'screen.open': {
      // A background frame never takes the window from the user.
      if (!caller?.isShown()) {
        return invalid('screen.open needs a visible frame: an active tab, the shown panel, the overlay or the screen in front')
      }
      const app = useAppsStore.getState().apps.find((a) => a.id === call.appId && !a.unavailable)
      if (!app) return notFound(`App "${call.appId}" is not available`)
      openScreenPage(app, call.params)
      // The app takes the user to a group: its row there shows where they are.
      const { screen, key } = call.params
      if (key !== undefined && groupRowShownFor(app, screen, key)) revealGroupRow(key, screenFrameId(app.id, screen, key))
      return { ok: true, value: {} }
    }
    case 'apps.open': {
      // A background frame never takes the window from the user, nor puts another app's tab in front.
      if (!caller?.isShown()) {
        return invalid('apps.open needs a visible frame: an active tab, the shown panel, the overlay or the screen in front')
      }
      const { app: appId, page } = call.params
      const app = useAppsStore.getState().apps.find((a) => a.id === appId)
      if (!app) return { ok: false, error: brokerErrors.notInstalled(appId) }
      if (app.unavailable) return { ok: false, error: brokerErrors.unavailable(appId, app.unavailable) }
      return openPage(app, page, home, 'tab' in page && page.tab.projectId === undefined && caller.tabId !== undefined ? 'in-project' : 'front', caller.tabId)
    }
    case 'browsers.take':
    case 'browsers.useSignIn': {
      // A hidden frame never puts a page in front of the user, nor hands it to them.
      if (!caller?.isShown()) {
        return invalid(`${call.method} needs a visible frame: an active tab, the shown panel, the overlay or the screen in front`)
      }
      return serveHandOver(call, caller.screenId)
    }
    case 'tabs.openBrowser': {
      await workspaceLoaded()
      // Its project may be gone since the agent named it.
      const projectId = targetProject(call.page.projectId, home) ?? WORKSPACE_PROJECT_ID
      const { key, background } = call.params
      await openAgentPageTab({ appId: call.appId, key, title: call.page.title, projectId }, background === true ? 'background' : 'front')
      return { ok: true, value: {} }
    }
    case 'groupRow.setCount': {
      await workspaceLoaded()
      return setGroupRowCount(call.appId, call.params.groupId, call.params.count)
    }
    case 'workspaceRow.setCount':
      setWorkspaceRowCount(call.appId, call.params.count)
      return { ok: true, value: {} }
    case 'workspaceRow.get':
      await settingsLoaded()
      return { ok: true, value: { hidden: workspaceRowHidden(useAppSettingsStore.getState().appPlacement, call.appId) } }
    case 'popups.get':
    case 'popups.open':
    case 'popups.close':
    case 'popups.arrange':
    case 'popups.forget': {
      const id = caller?.screenId
      if (id === undefined) return invalid(`${call.method} is only for a screen frame`)
      return servePopups(id, call)
    }
    case 'screen.close': {
      const id = caller?.screenId
      if (id === undefined) return invalid('screen.close is only for a screen frame')
      // After the answer is posted: closing takes this very frame away.
      setTimeout(() => useScreenStore.getState().close(id), 0)
      return { ok: true, value: {} }
    }
    case 'pictures.show': {
      // A background frame never pops UI over the user.
      if (!caller?.isShown()) return invalid('pictures.show needs a visible frame: an active tab or the shown panel')
      const { element } = caller
      showPictures(
        call.params.paths.map((path) => ({ path })),
        { start: call.params.start, returnFocus: () => giveKeyboard(element) }
      )
      return { ok: true, value: {} }
    }
    case 'overlay.resize':
      useOverlayStore.getState().resize(call.params.height)
      return { ok: true, value: {} }
    case 'overlay.close':
      return { ok: true, value: {} }
    case 'agentTabs.list':
    case 'agentTabs.setTitle':
    case 'agentTabs.focus':
    case 'agentTabs.launch':
    case 'agentTabs.resume':
    case 'agentTabs.sendText':
    case 'agentTabs.close':
    case 'agentTabs.interrupt':
      return serveAgentTabs(call, home, stayPut)
    case 'notices.post': {
      // E-032 — main checked the notice and its action's capability; it joins the list and shows.
      const post = (): void => {
        useNoticesStore.getState().post({ source: call.appId, ...call.params, postingProject: postingProject ?? home.id })
      }
      // T-383 — a key may name a notice still in the queue: what was posted first is shown first.
      if (call.params.key === undefined) post()
      else await afterQueuedNotices(post)
      return { ok: true, value: {} }
    }
    case 'notices.withdraw':
      await afterQueuedNotices(() => useNoticesStore.getState().withdraw(call.appId, call.params.key))
      return { ok: true, value: {} }
  }
}
