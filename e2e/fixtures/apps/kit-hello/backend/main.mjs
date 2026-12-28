import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "node:net";
import { spawn } from "node:child_process";
const HOST_API_VERSION = 0;
const CHANNEL = "pomade";
const CLIENT_ROLES = ["backend", "command"];
const CLIENT_KINDS = ["frame", ...CLIENT_ROLES, "pomade"];
const THEMES = ["light", "dark"];
function isTheme(v) {
  return THEMES.includes(v);
}
const ERROR_CODES = [
  "not-ready",
  "unknown-method",
  "capability-denied",
  "invalid-params",
  "outside-workspace",
  "not-found",
  "io-error",
  "already-exists",
  "unreadable-frontmatter",
  "unsupported-key",
  "changed-on-disk",
  "app-absent",
  "app-not-responding",
  "app-error"
];
const STATE_VALUE_MAX_DEPTH = 64;
function isPlainObject(v) {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
function nonJsonAt(v, path, depth, seen) {
  if (v === null || typeof v === "boolean" || typeof v === "string") return null;
  if (typeof v === "number") return Number.isFinite(v) ? null : path;
  if (typeof v !== "object") return path;
  if (depth >= STATE_VALUE_MAX_DEPTH || seen.has(v)) return path;
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const bad = nonJsonAt(v[i], `${path}[${i}]`, depth + 1, seen);
        if (bad !== null) return bad;
      }
      return null;
    }
    if (!isPlainObject(v)) return path;
    for (const [k, item] of Object.entries(v)) {
      const bad = nonJsonAt(item, `${path}.${k}`, depth + 1, seen);
      if (bad !== null) return bad;
    }
    return null;
  } finally {
    seen.delete(v);
  }
}
function isJsonValue(v) {
  return nonJsonAt(v, "", 0, /* @__PURE__ */ new Set()) === null;
}
function normalizeWorkspacePath(path) {
  if (path.startsWith("/")) return { ok: false };
  const out = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return { ok: false };
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return { ok: true, path: out.join("/") };
}
const POMADE_FOLDER = ".pomade";
function isPomadeFolderPath(path) {
  const first = path.split("/", 1)[0] ?? "";
  return first.toLowerCase() === POMADE_FOLDER;
}
function pomadeFolderMessage(path) {
  return `${JSON.stringify(path)} is inside the workspace's ${POMADE_FOLDER} folder, which apps cannot use`;
}
const GIT_FILE_STATUSES = ["modified", "new", "conflict", "renamed", "deleted"];
function isObj$3(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isCount(v) {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}
function isNullableString(v) {
  return v === null || typeof v === "string";
}
function isGitFileChange(v) {
  return isObj$3(v) && typeof v.path === "string" && GIT_FILE_STATUSES.includes(v.status) && (v.from === void 0 || v.status === "renamed" && typeof v.from === "string") && (v.dir === void 0 || v.dir === true);
}
function isGitRepoState(v) {
  return isObj$3(v) && typeof v.name === "string" && typeof v.root === "string" && typeof v.absPath === "string" && isNullableString(v.remoteUrl) && isNullableString(v.branch) && isNullableString(v.upstream) && isCount(v.ahead) && isCount(v.behind) && typeof v.hasCommits === "boolean" && Array.isArray(v.changes) && v.changes.every(isGitFileChange) && (v.error === void 0 || typeof v.error === "string");
}
const APP_TAB_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function checkTabTitle(title) {
  return typeof title === "string" && title.trim() !== "" ? null : '"title" must be a non-empty string';
}
function checkOpenAppShape(params) {
  const p = params === void 0 || params === null ? {} : params;
  if (typeof p !== "object" || Array.isArray(p)) return { ok: false, message: "params must be an object" };
  const o = p;
  if (o.route !== void 0 && typeof o.route !== "string") return { ok: false, message: '"route" must be a string' };
  if (o.projectId !== void 0 && typeof o.projectId !== "string") return { ok: false, message: '"projectId" must be a project id' };
  if (o.key !== void 0 && (typeof o.key !== "string" || !APP_TAB_KEY_RE.test(o.key))) {
    return { ok: false, message: `"key" must match ${APP_TAB_KEY_RE.source}` };
  }
  if (o.title !== void 0) {
    const bad = checkTabTitle(o.title);
    if (bad) return { ok: false, message: bad };
    if (o.key === void 0) return { ok: false, message: '"title" needs "key": only a keyed tab takes an app title' };
  }
  if (o.kind !== void 0) {
    if (typeof o.kind !== "string") return { ok: false, message: '"kind" must be a tab kind id' };
    if (o.key === void 0) return { ok: false, message: '"kind" needs "key": only a keyed tab has a kind' };
  }
  if (o.background !== void 0 && typeof o.background !== "boolean") return { ok: false, message: '"background" must be true or false' };
  return {
    ok: true,
    value: {
      route: o.route ?? "",
      ...o.projectId !== void 0 ? { projectId: o.projectId } : {},
      ...o.key !== void 0 ? { key: o.key } : {},
      ...o.title !== void 0 ? { title: o.title.trim() } : {},
      ...o.kind !== void 0 ? { kind: o.kind } : {},
      ...o.background === true ? { background: true } : {}
    }
  };
}
const AGENT_TAB_STATES = ["working", "needs-you", "idle", "exited"];
const AGENT_TAB_TITLE_SOURCES = ["default", "user", "app"];
const AGENT_TAB_CHANGES = ["opened", "closed", "session", "title", "state", "project", "seen"];
const AGENT_TAB_SESSION_CAUSES = ["first", "clear", "fork", "resume", "unknown"];
function isObj$2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
function isAgentTabInfo(v) {
  return isObj$2(v) && typeof v.tabId === "string" && typeof v.projectId === "string" && (v.groupId === void 0 || typeof v.groupId === "string") && typeof v.agentId === "string" && (v.cwd === null || typeof v.cwd === "string") && (v.launchedAt === null || typeof v.launchedAt === "string" && ISO_RE.test(v.launchedAt)) && (v.sessionId === null || typeof v.sessionId === "string") && typeof v.title === "string" && AGENT_TAB_TITLE_SOURCES.includes(v.titleSource) && typeof v.unnamed === "boolean" && AGENT_TAB_STATES.includes(v.state) && (v.seen === void 0 || typeof v.seen === "boolean");
}
function pickAgentTabInfo(v) {
  return {
    tabId: v.tabId,
    projectId: v.projectId,
    ...v.groupId !== void 0 ? { groupId: v.groupId } : {},
    agentId: v.agentId,
    cwd: v.cwd,
    launchedAt: v.launchedAt,
    sessionId: v.sessionId,
    title: v.title,
    titleSource: v.titleSource,
    unnamed: v.unnamed,
    state: v.state,
    ...v.seen !== void 0 ? { seen: v.seen } : {}
  };
}
function isAgentTabSessionChange(v) {
  return isObj$2(v) && AGENT_TAB_SESSION_CAUSES.includes(v.cause) && (v.previousSessionId === null || typeof v.previousSessionId === "string");
}
function isAgentTabChanged(v) {
  return isObj$2(v) && isAgentTabInfo(v.tab) && Array.isArray(v.changes) && v.changes.length > 0 && v.changes.every((c) => AGENT_TAB_CHANGES.includes(c)) && (v.session === void 0 || v.changes.includes("session") && isAgentTabSessionChange(v.session));
}
function isAgentTabPromptDropped(v) {
  return isObj$2(v) && typeof v.tabId === "string" && typeof v.projectId === "string" && typeof v.agentId === "string";
}
function pickAgentTabChanged(v) {
  return {
    tab: pickAgentTabInfo(v.tab),
    changes: [...v.changes],
    ...v.session !== void 0 ? { session: { cause: v.session.cause, previousSessionId: v.session.previousSessionId } } : {}
  };
}
function isObj$1(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const BROWSER_CONTROLS = ["waiting", "taking", "user"];
const BROWSER_STOPS = ["user", "agent", "app", "idle", "gone"];
const isText = (v) => typeof v === "string";
const isKey = (v) => isText(v) && APP_TAB_KEY_RE.test(v);
function pickHandle(v) {
  return isObj$1(v) && isText(v.session) && v.session !== "" && typeof v.generation === "number" && Number.isInteger(v.generation) ? { session: v.session, generation: v.generation } : null;
}
function parseBrowserFact(v) {
  if (!isObj$1(v) || !isKey(v.key) || !isText(v.site) || !isText(v.url)) return null;
  const handle = pickHandle(v.handle);
  if (handle === null) return null;
  const base = { key: v.key, handle, site: v.site, url: v.url };
  if (v.state === "stopped") {
    const stopped = BROWSER_STOPS.find((s) => s === v.stopped);
    if (stopped === void 0 || !isText(v.at)) return null;
    return { state: "stopped", ...base, stopped, at: v.at, ...v.quit === true ? { quit: true } : {} };
  }
  if (v.state !== "open" || !isText(v.title) || typeof v.watched !== "boolean") return null;
  const fact = { state: "open", ...base, title: v.title, watched: v.watched };
  if (v.pages !== void 0) {
    if (!Array.isArray(v.pages) || !v.pages.every((p) => isObj$1(p) && isText(p.site) && isText(p.title)) || typeof v.page !== "number") return null;
    fact.pages = v.pages.map(({ site, title }) => ({ site, title }));
    fact.page = v.page;
  }
  if (isText(v.did)) fact.did = v.did;
  if (v.control !== void 0) {
    const control = BROWSER_CONTROLS.find((c) => c === v.control);
    if (control === void 0) return null;
    fact.control = control;
  }
  if (v.request !== void 0) {
    if (!isObj$1(v.request) || !isText(v.request.reason) || !isText(v.request.after)) return null;
    fact.request = { reason: v.request.reason, after: v.request.after, ...v.request.signIn === true ? { signIn: true } : {} };
  }
  if (v.offer !== void 0) {
    if (!isObj$1(v.offer) || !isText(v.offer.site)) return null;
    fact.offer = { site: v.offer.site, ...v.offer.failed === true ? { failed: true } : {} };
  }
  return fact;
}
function parseBrowserChanged(v) {
  if (!isObj$1(v) || !isKey(v.key)) return null;
  if (v.browser === null) return { key: v.key, browser: null };
  const browser = parseBrowserFact(v.browser);
  return browser !== null && browser.key === v.key ? { key: v.key, browser } : null;
}
const wakeBase = (v) => isObj$1(v) && isText(v.id) && v.id !== "" && isKey(v.key) ? v : null;
function parseBrowserReturned(v) {
  const o = wakeBase(v);
  const handle = pickHandle(o?.handle);
  if (o === null || handle === null || !isText(o.site)) return null;
  return {
    id: o.id,
    key: o.key,
    handle,
    site: o.site,
    ...isText(o.after) ? { after: o.after } : {},
    ...o.saved === true ? { saved: true } : {},
    ...isText(o.kept) ? { kept: o.kept } : {},
    ...o.cancelled === true ? { cancelled: true } : {}
  };
}
function parseBrowserSlotFree(v) {
  const o = wakeBase(v);
  return o === null ? null : { id: o.id, key: o.key };
}
function parseBrowserUnanswered(v) {
  const o = wakeBase(v);
  const handle = pickHandle(o?.handle);
  if (o === null || handle === null || !isText(o.site) || !isText(o.url)) return null;
  return { id: o.id, key: o.key, handle, site: o.site, url: o.url };
}
const SOCKET_PATH_MAX_BYTES = 103;
const SOCKET_MESSAGE_MAX_BYTES = 16 * 1024 * 1024;
const POMADE_ENV = {
  /** The socket's absolute path. */
  socket: "POMADE_SOCKET",
  /** The folder holding Pomade's command folder (`bin/`), workspace pointer and host record. */
  home: "POMADE_HOME",
  /** The calling app's id. */
  appId: "POMADE_APP_ID",
  /** The file holding the app's key. */
  keyFile: "POMADE_APP_KEY_FILE",
  /** `backend` or `command` (`ClientRole`). */
  role: "POMADE_CLIENT",
  /** Backends only: where the app's keeper binds its socket (`keeperSocketPath`, pomade:E-034). */
  keeperSocket: "POMADE_KEEPER_SOCKET",
  /** Pomade's terminals only: the id of the tab the terminal runs in (pomade:E-033). */
  tabId: "POMADE_TAB_ID",
  /** Pomade's terminals only: the id of the project the tab was opened in (`__workspace__` for the Workspace project). */
  projectId: "POMADE_PROJECT_ID"
};
const COMMAND_TAB_ID_MAX_LENGTH = 200;
function tabIdPart(value) {
  return typeof value === "string" && value !== "" && value.length <= COMMAND_TAB_ID_MAX_LENGTH ? value : void 0;
}
function commandTabOf(value) {
  if (typeof value !== "object" || value === null) return void 0;
  const o = value;
  const tabId = tabIdPart(o.tabId);
  if (tabId === void 0) return void 0;
  const projectId = tabIdPart(o.projectId);
  return projectId === void 0 ? { tabId } : { tabId, projectId };
}
function commandTabFromEnv(env) {
  if ((env[POMADE_ENV.role] ?? "command") !== "command") return void 0;
  return commandTabOf({ tabId: env[POMADE_ENV.tabId], projectId: env[POMADE_ENV.projectId] });
}
const HOME_FILES = {
  /** `HostRecord` as JSON. */
  host: "host.json"
};
function socketPathProblem(path) {
  const bytes = new TextEncoder().encode(path).length;
  return bytes > SOCKET_PATH_MAX_BYTES ? `the socket path is ${bytes} bytes; macOS allows at most ${SOCKET_PATH_MAX_BYTES}: ${path}` : null;
}
function encodeLine(message) {
  return `${JSON.stringify(message)}
`;
}
function createLineDecoder(maxBytes = SOCKET_MESSAGE_MAX_BYTES) {
  let buffer = "";
  return {
    push(chunk) {
      const out = [];
      let start = 0;
      let nl = chunk.indexOf("\n");
      while (nl !== -1) {
        const line = buffer + chunk.slice(start, nl);
        buffer = "";
        if (line.trim() !== "") {
          try {
            out.push(JSON.parse(line));
          } catch {
          }
        }
        start = nl + 1;
        nl = chunk.indexOf("\n", start);
      }
      buffer += chunk.slice(start);
      if (buffer.length > maxBytes) throw new Error(`message longer than ${maxBytes} bytes`);
      return out;
    }
  };
}
function parseHostRecord(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw;
  const launch = r.launch;
  if (typeof r.socket !== "string" || typeof launch !== "object" || launch === null) return null;
  const { argv, env } = launch;
  if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string")) return null;
  if (typeof env !== "object" || env === null || !Object.values(env).every((v) => typeof v === "string")) return null;
  return { socket: r.socket, launch: { argv: [...argv], env: { ...env } } };
}
const SCREEN_KEY_RE = /^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,127}$/;
function checkOpenScreenShape(params) {
  const p = params === void 0 || params === null ? {} : params;
  if (typeof p !== "object" || Array.isArray(p)) return { ok: false, message: "params must be an object" };
  const o = p;
  if (o.screen !== void 0 && typeof o.screen !== "string") return { ok: false, message: '"screen" must be a screen id' };
  if (o.key !== void 0 && (typeof o.key !== "string" || !SCREEN_KEY_RE.test(o.key))) {
    return { ok: false, message: `"key" must match ${SCREEN_KEY_RE.source}` };
  }
  if (o.route !== void 0 && typeof o.route !== "string") return { ok: false, message: '"route" must be a string' };
  return {
    ok: true,
    value: {
      ...o.screen !== void 0 ? { screen: o.screen } : {},
      ...o.key !== void 0 ? { key: o.key } : {},
      ...o.route !== void 0 ? { route: o.route } : {}
    }
  };
}
const APP_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;
const PLATFORM_EVENTS = [
  "pomade.ready",
  "project.created",
  "project.renamed",
  "project.removed",
  "project.opened",
  "project.changed",
  "project.updated",
  "theme.changed",
  "agentTab.exited",
  "agentTab.changed",
  "agentTab.promptDropped",
  "attachedTab.action",
  "power.sleep",
  "power.wake",
  "app.backend",
  "browsers.changed",
  "browsers.returned",
  "browsers.slotFree",
  "browsers.unanswered"
];
const AGENT_EXIT_REASONS = ["exit", "crash", "tab-closed", "quit"];
const PROJECT_CHANGES = ["group", "agents", "settings", "icon"];
const EVENT_NAME_RE = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/;
const EVENT_NAME_MAX_LENGTH = 64;
function isPlatformEventName(name) {
  return typeof name === "string" && PLATFORM_EVENTS.includes(name);
}
function isAppEventName(name) {
  return typeof name === "string" && name.length <= EVENT_NAME_MAX_LENGTH && EVENT_NAME_RE.test(name);
}
function parseBusEventName(name) {
  if (isPlatformEventName(name)) return { kind: "platform", name };
  if (typeof name !== "string") return null;
  const colon = name.indexOf(":");
  if (colon === -1) return null;
  const appId2 = name.slice(0, colon);
  const event = name.slice(colon + 1);
  return APP_ID_RE.test(appId2) && isAppEventName(event) ? { kind: "app", appId: appId2, event } : null;
}
const isAppId = (v) => typeof v === "string" && APP_ID_RE.test(v);
const ATTACH_PROTOCOL = 1;
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function isSessionId(v) {
  return typeof v === "string" && SESSION_ID_PATTERN.test(v);
}
function checkSessionRef(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, message: '"session" must be an object { app, session }' };
  }
  const r = raw;
  if (!isAppId(r.app)) return { ok: false, message: '"session.app" must be an app id' };
  if (!isSessionId(r.session)) return { ok: false, message: `"session.session" must match ${SESSION_ID_PATTERN}` };
  return { ok: true, value: { app: r.app, session: r.session } };
}
const EXIT_REASONS = [
  "exited",
  "crashed",
  "stopped",
  "stopped-by-you",
  "time-limit",
  "lost-in-keeper-crash"
];
const obj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function checkTerminalTheme(raw) {
  if (!obj(raw) || !isTheme(raw.base)) return { ok: false, message: '"theme.base" must be "light" or "dark"' };
  const { base, colours } = raw;
  if (!Array.isArray(colours) || colours.length !== 3 || !colours.every((c) => typeof c === "string" && /^#[\da-f]{6}$/i.test(c))) {
    return { ok: false, message: '"theme.colours" must be the text, background and cursor colour, "#rrggbb" each' };
  }
  const [text, background, cursor] = colours;
  return { ok: true, value: { base, colours: [text, background, cursor] } };
}
function isExit(v) {
  return obj(v) && (v.code === null || typeof v.code === "number") && (v.signal === null || typeof v.signal === "string") && EXIT_REASONS.includes(v.reason) && typeof v.at === "number";
}
function isInfo(v) {
  return obj(v) && isSessionId(v.id) && typeof v.title === "string" && typeof v.command === "string" && typeof v.cwd === "string" && (v.pid === null || typeof v.pid === "number") && typeof v.startedAt === "number" && typeof v.cols === "number" && typeof v.rows === "number" && (v.state === "running" || v.state === "exited") && (v.exit === null || isExit(v.exit)) && typeof v.clients === "number" && Array.isArray(v.actions) && (v.status === void 0 || v.status === null || typeof v.status === "string");
}
function parseKeeperMessage(raw) {
  if (!obj(raw) || typeof raw.type !== "string") return null;
  const s = isSessionId(raw.session);
  switch (raw.type) {
    case "welcome":
      return typeof raw.protocol === "number" && typeof raw.app === "string" && obj(raw.keeper) && typeof raw.keeper.version === "string" && typeof raw.keeper.pid === "number" ? raw : null;
    case "reject":
      return typeof raw.protocol === "number" && (raw.code === "unauthorized" || raw.code === "version-mismatch") && typeof raw.message === "string" ? raw : null;
    case "result":
      return typeof raw.rid === "string" ? raw : null;
    case "error":
      return typeof raw.code === "string" && typeof raw.message === "string" ? raw : null;
    case "snapshot":
      return s && isInfo(raw.info) && typeof raw.data === "string" && typeof raw.seq === "number" && typeof raw.resync === "boolean" ? raw : null;
    case "delta":
      return s && isInfo(raw.info) && typeof raw.data === "string" && typeof raw.seq === "number" ? raw : null;
    case "output":
      return s && typeof raw.data === "string" && typeof raw.seq === "number" ? raw : null;
    case "resized":
      return s && typeof raw.cols === "number" && typeof raw.rows === "number" ? raw : null;
    case "exit":
      return s && isExit(raw.exit) ? raw : null;
    case "info":
      return s && isInfo(raw.info) ? raw : null;
    case "keeper-restarting":
      return typeof raw.reconnectAfterMs === "number" ? raw : null;
    default:
      return null;
  }
}
const APP_BACKEND_STATES = ["started", "stopped"];
function isAppBackendPayload(v) {
  return isObj$1(v) && typeof v.app === "string" && APP_ID_RE.test(v.app) && APP_BACKEND_STATES.includes(v.state);
}
function checkAppPage(page) {
  if (typeof page !== "object" || page === null || Array.isArray(page)) return { ok: false, message: "a page must be an object" };
  const { tab, screen } = page;
  if (tab === void 0 === (screen === void 0)) {
    return { ok: false, message: 'a page must have exactly one of "tab" and "screen"' };
  }
  if (tab !== void 0) {
    const r2 = tab === null ? NOT_AN_OBJECT : checkOpenAppShape(tab);
    if (!r2.ok) return { ok: false, message: `"tab": ${r2.message}` };
    const { background: _background, ...opened } = r2.value;
    return { ok: true, value: { tab: opened } };
  }
  const r = screen === null ? NOT_AN_OBJECT : checkOpenScreenShape(screen);
  return r.ok ? { ok: true, value: { screen: r.value } } : { ok: false, message: `"screen": ${r.message}` };
}
const NOT_AN_OBJECT = { ok: false, message: "params must be an object" };
const POPUP_CARD_KEY_RE = APP_TAB_KEY_RE;
const POPUP_LABEL_MAX = 24;
const no = (code, message) => ({ ok: false, error: { code, message } });
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function checkPopupItem(v, name) {
  if (!isObject(v)) return no("invalid-params", `"${name}" must be an object`);
  if (v.kind === "terminal") {
    if (typeof v.tabId !== "string" || v.tabId === "") return no("invalid-params", `"${name}.tabId" must be a tab id`);
    return { ok: true, value: { kind: "terminal", tabId: v.tabId } };
  }
  if (v.kind === "file") {
    if (typeof v.path !== "string") return no("invalid-params", `"${name}.path" must be a workspace-relative path`);
    const n = normalizeWorkspacePath(v.path);
    if (!n.ok) return no("outside-workspace", `${JSON.stringify(v.path)} is outside the workspace`);
    if (n.path === "") return no("io-error", `"${name}.path" names the workspace folder, not a file`);
    if (isPomadeFolderPath(n.path)) return no("capability-denied", pomadeFolderMessage(n.path));
    return { ok: true, value: { kind: "file", path: n.path } };
  }
  if (v.kind === "view") {
    if (typeof v.key !== "string" || !POPUP_CARD_KEY_RE.test(v.key)) {
      return no("invalid-params", `"${name}.key" must match ${POPUP_CARD_KEY_RE.source}`);
    }
    if (typeof v.title !== "string" || v.title.trim() === "") return no("invalid-params", `"${name}.title" must be a non-empty string`);
    const value = { kind: "view", key: v.key, title: v.title.trim() };
    if (v.label !== void 0) {
      const label = typeof v.label === "string" ? v.label.trim() : "";
      if (label === "" || label.length > POPUP_LABEL_MAX) {
        return no("invalid-params", `"${name}.label" must be a non-empty string of at most ${POPUP_LABEL_MAX} characters`);
      }
      value.label = label;
    }
    if (v.page !== void 0) {
      const page = checkAppPage(v.page);
      if (!page.ok) return no("invalid-params", `"${name}.page": ${page.message}`);
      value.page = page.value;
    }
    return { ok: true, value };
  }
  if (v.kind === "browser") {
    if (typeof v.key !== "string" || !POPUP_CARD_KEY_RE.test(v.key)) {
      return no("invalid-params", `"${name}.key" must match ${POPUP_CARD_KEY_RE.source}`);
    }
    return { ok: true, value: { kind: "browser", key: v.key } };
  }
  return no("invalid-params", `"${name}.kind" must be "terminal", "file", "view" or "browser"`);
}
function checkPopupMain(v, name) {
  if (isObject(v) && v.kind === "card") {
    if (typeof v.key !== "string" || !POPUP_CARD_KEY_RE.test(v.key)) {
      return no("invalid-params", `"${name}.key" must match ${POPUP_CARD_KEY_RE.source}`);
    }
    return { ok: true, value: { kind: "card", key: v.key } };
  }
  if (isObject(v) && v.kind !== "terminal" && v.kind !== "file" && v.kind !== "view" && v.kind !== "browser") {
    return no("invalid-params", `"${name}.kind" must be "card", "terminal", "file", "view" or "browser"`);
  }
  return checkPopupItem(v, name);
}
function isRect(v) {
  return isObject(v) && ["left", "top", "width", "height"].every((k) => typeof v[k] === "number" && Number.isFinite(v[k]));
}
function copyRect({ left, top, width, height }) {
  return { left, top, width, height };
}
function parseViews(v) {
  if (v === void 0) return [];
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const entry of v) {
    if (!isObject(entry) || typeof entry.key !== "string" || !isRect(entry.rect)) return null;
    out.push({ key: entry.key, rect: copyRect(entry.rect) });
  }
  return out;
}
function parsePopupsState(v) {
  if (!isObject(v)) return null;
  const main = v.main === null ? null : checkPopupMain(v.main, "main");
  if (main !== null && !main.ok) return null;
  if (!Array.isArray(v.beside)) return null;
  const beside = [];
  for (const b of v.beside) {
    const c = checkPopupItem(b, "beside");
    if (!c.ok) return null;
    beside.push(c.value);
  }
  if (typeof v.open !== "number" || !Number.isInteger(v.open) || v.open < -1 || v.open >= beside.length) return null;
  if (typeof v.swapped !== "boolean") return null;
  if (v.expanded !== null && v.expanded !== "main" && v.expanded !== "beside") return null;
  if (v.card !== null && !isRect(v.card)) return null;
  const views = parseViews(v.views);
  if (views === null) return null;
  return {
    main: main === null ? null : main.value,
    beside,
    open: v.open,
    swapped: v.swapped,
    expanded: v.expanded,
    card: v.card === null ? null : copyRect(v.card),
    views
  };
}
const TOKEN_NAME = /^--[A-Za-z][\w-]*$/;
function pickThemeInfo(v, theme2) {
  if (typeof v !== "object" || v === null) return void 0;
  const { id, name, base, tokens } = v;
  if (typeof id !== "string" || id === "" || typeof name !== "string" || !isTheme(base) || base !== theme2) return void 0;
  if (typeof tokens !== "object" || tokens === null || Array.isArray(tokens)) return void 0;
  const entries = Object.entries(tokens);
  if (entries.length === 0 || !entries.every(([key, value]) => TOKEN_NAME.test(key) && typeof value === "string" && value !== "")) return void 0;
  return { id, name, base, tokens: Object.fromEntries(entries) };
}
function isObj(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function withThemeInfo(v, theme2) {
  const themeInfo = pickThemeInfo(v, theme2);
  return themeInfo ? { themeInfo } : {};
}
function isPomadeMessage(v) {
  return isObj(v) && v.channel === CHANNEL && typeof v.type === "string";
}
function isErrorCode(v) {
  return typeof v === "string" && ERROR_CODES.includes(v);
}
function isSurface(v) {
  return v === "tab" || v === "panel" || v === "overlay" || v === "screen" || v === "backend" || v === "command";
}
function isProjectRef(v) {
  return isObj(v) && typeof v.id === "string" && (v.kind === "project" || v.kind === "workspace") && typeof v.name === "string" && typeof v.root === "string";
}
function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}
function isProjectIcon(v) {
  if (!isObj(v)) return false;
  if (v.kind === "emoji") return typeof v.text === "string" && v.text !== "";
  return v.kind === "picture" && typeof v.url === "string" && v.url !== "" && typeof v.tint === "boolean";
}
function pickProjectIcon(icon) {
  if (icon === null) return null;
  return icon.kind === "emoji" ? { kind: "emoji", text: icon.text } : { kind: "picture", url: icon.url, tint: icon.tint };
}
function isProjectInfo(v) {
  if (!isProjectRef(v) || v.kind !== "project") return false;
  const o = v;
  return (o.groupId === null || typeof o.groupId === "string") && isStringArray(o.groupPath) && (o.icon === void 0 || o.icon === null || isProjectIcon(o.icon));
}
function isProjectUpdated(v) {
  return isObj(v) && isProjectInfo(v.project) && Array.isArray(v.changes) && v.changes.length > 0 && new Set(v.changes).size === v.changes.length && v.changes.every((c) => PROJECT_CHANGES.includes(c));
}
function isFileChange(v) {
  if (!isObj(v) || typeof v.path !== "string") return false;
  if (v.kind === "rename") return typeof v.oldPath === "string";
  return (v.kind === "create" || v.kind === "change" || v.kind === "delete") && v.oldPath === void 0;
}
function withClientKind(v) {
  const client = CLIENT_KINDS.find((kind) => kind === v);
  return client === void 0 ? {} : { client };
}
function parseHostMessage(v) {
  if (!isPomadeMessage(v)) return null;
  const m = v;
  switch (m.type) {
    case "welcome":
      return typeof m.hostApi === "number" && typeof m.pomadeVersion === "string" && typeof m.appId === "string" && isSurface(m.surface) && (m.icon === void 0 || typeof m.icon === "string") && typeof m.route === "string" && (m.key === void 0 || typeof m.key === "string") && (m.kind === void 0 || typeof m.kind === "string") && (m.screen === void 0 || typeof m.screen === "string") && isProjectRef(m.project) && (m.theme === void 0 || isTheme(m.theme)) ? {
        channel: CHANNEL,
        type: "welcome",
        hostApi: m.hostApi,
        pomadeVersion: m.pomadeVersion,
        appId: m.appId,
        surface: m.surface,
        ...typeof m.icon === "string" ? { icon: m.icon } : {},
        route: m.route,
        ...typeof m.key === "string" ? { key: m.key } : {},
        ...typeof m.kind === "string" ? { kind: m.kind } : {},
        ...typeof m.screen === "string" ? { screen: m.screen } : {},
        project: m.project,
        // A Pomade that names no theme has only its light one.
        theme: m.theme ?? "light",
        ...withThemeInfo(m.themeInfo, m.theme ?? "light")
      } : null;
    case "request":
      return typeof m.id === "string" && typeof m.from === "string" && typeof m.method === "string" && isJsonValue(m.params) ? {
        channel: CHANNEL,
        type: "request",
        id: m.id,
        from: m.from,
        // A kind this kit does not know (a newer Pomade's) is left out, as one that is not said.
        ...withClientKind(m.client),
        method: m.method,
        params: m.params
      } : null;
    case "reject":
      return (m.reason === "needs-newer-pomade" || m.reason === "app-too-old" || m.reason === "unauthorized") && typeof m.hostApi === "number" ? { channel: CHANNEL, type: "reject", reason: m.reason, hostApi: m.hostApi } : null;
    case "result": {
      if (typeof m.id !== "string") return null;
      if (m.ok === true) return { channel: CHANNEL, type: "result", id: m.id, ok: true, value: m.value };
      if (m.ok === false && isObj(m.error) && isErrorCode(m.error.code) && typeof m.error.message === "string") {
        return {
          channel: CHANNEL,
          type: "result",
          id: m.id,
          ok: false,
          error: { code: m.error.code, message: m.error.message }
        };
      }
      return null;
    }
    case "event":
      if (m.name === "project.changed" && isProjectRef(m.payload)) {
        return { channel: CHANNEL, type: "event", name: "project.changed", payload: m.payload };
      }
      if (m.name === "files.changed" && isObj(m.payload) && typeof m.payload.watchId === "string" && Array.isArray(m.payload.changes) && m.payload.changes.every(isFileChange)) {
        return {
          channel: CHANNEL,
          type: "event",
          name: "files.changed",
          payload: { watchId: m.payload.watchId, changes: m.payload.changes }
        };
      }
      if (m.name === "state.changed" && isObj(m.payload) && typeof m.payload.key === "string" && isJsonValue(m.payload.value)) {
        return { channel: CHANNEL, type: "event", name: "state.changed", payload: { key: m.payload.key, value: m.payload.value } };
      }
      if (m.name === "route.changed" && isObj(m.payload) && typeof m.payload.route === "string") {
        return { channel: CHANNEL, type: "event", name: "route.changed", payload: { route: m.payload.route } };
      }
      if (m.name === "visibility.changed" && isObj(m.payload) && typeof m.payload.visible === "boolean") {
        return { channel: CHANNEL, type: "event", name: "visibility.changed", payload: { visible: m.payload.visible } };
      }
      if (m.name === "popups.changed") {
        const payload = parsePopupsState(m.payload);
        return payload ? { channel: CHANNEL, type: "event", name: "popups.changed", payload } : null;
      }
      if (m.name === "git.changed" && isObj(m.payload) && typeof m.payload.watchId === "string" && Array.isArray(m.payload.repos) && m.payload.repos.every(isGitRepoState)) {
        return { channel: CHANNEL, type: "event", name: "git.changed", payload: { watchId: m.payload.watchId, repos: m.payload.repos } };
      }
      return parseBusEvent(m.name, m.payload);
    default:
      return null;
  }
}
function isAgentTabExited(v) {
  return isObj(v) && typeof v.tabId === "string" && typeof v.projectId === "string" && typeof v.agentId === "string" && (v.sessionId === null || typeof v.sessionId === "string") && AGENT_EXIT_REASONS.includes(v.reason);
}
function parseBusEvent(name, payload) {
  if (name === "events.subscribersChanged") {
    return isObj(payload) && typeof payload.name === "string" && typeof payload.subscribed === "boolean" ? { channel: CHANNEL, type: "event", name, payload: { name: payload.name, subscribed: payload.subscribed } } : null;
  }
  const bus = parseBusEventName(name);
  if (!bus) return null;
  if (bus.kind === "app") {
    return isJsonValue(payload) ? { channel: CHANNEL, type: "event", name: `${bus.appId}:${bus.event}`, payload } : null;
  }
  switch (bus.name) {
    case "pomade.ready":
      return isObj(payload) && typeof payload.startId === "string" ? { channel: CHANNEL, type: "event", name: bus.name, payload: { startId: payload.startId } } : null;
    case "project.created":
    case "project.removed":
    case "project.opened":
      return isProjectRef(payload) ? { channel: CHANNEL, type: "event", name: bus.name, payload } : null;
    case "project.changed":
      return isProjectRef(payload) ? { channel: CHANNEL, type: "event", name: bus.name, payload } : null;
    case "theme.changed":
      return isObj(payload) && isTheme(payload.theme) ? { channel: CHANNEL, type: "event", name: bus.name, payload: { theme: payload.theme, ...withThemeInfo(payload.themeInfo, payload.theme) } } : null;
    case "project.renamed":
      return isObj(payload) && isProjectRef(payload.project) && isProjectRef(payload.previous) ? { channel: CHANNEL, type: "event", name: bus.name, payload: { project: payload.project, previous: payload.previous } } : null;
    case "project.updated": {
      if (!isProjectUpdated(payload)) return null;
      const { id, kind, name: name2, root, groupId, groupPath, icon } = payload.project;
      return {
        channel: CHANNEL,
        type: "event",
        name: bus.name,
        payload: {
          project: { id, kind, name: name2, root, groupId, groupPath: [...groupPath], ...icon !== void 0 ? { icon: pickProjectIcon(icon) } : {} },
          changes: [...payload.changes]
        }
      };
    }
    case "agentTab.exited":
      return isAgentTabExited(payload) ? {
        channel: CHANNEL,
        type: "event",
        name: bus.name,
        payload: {
          tabId: payload.tabId,
          projectId: payload.projectId,
          agentId: payload.agentId,
          sessionId: payload.sessionId,
          reason: payload.reason
        }
      } : null;
    case "agentTab.changed":
      return isAgentTabChanged(payload) ? { channel: CHANNEL, type: "event", name: bus.name, payload: pickAgentTabChanged(payload) } : null;
    case "agentTab.promptDropped":
      return isAgentTabPromptDropped(payload) ? {
        channel: CHANNEL,
        type: "event",
        name: bus.name,
        payload: { tabId: payload.tabId, projectId: payload.projectId, agentId: payload.agentId }
      } : null;
    case "power.sleep":
    case "power.wake":
      return isObj(payload) ? { channel: CHANNEL, type: "event", name: bus.name, payload: {} } : null;
    case "app.backend":
      return isAppBackendPayload(payload) ? { channel: CHANNEL, type: "event", name: bus.name, payload: { app: payload.app, state: payload.state } } : null;
    case "browsers.changed": {
      const p = parseBrowserChanged(payload);
      return p && { channel: CHANNEL, type: "event", name: bus.name, payload: p };
    }
    case "browsers.returned": {
      const p = parseBrowserReturned(payload);
      return p && { channel: CHANNEL, type: "event", name: bus.name, payload: p };
    }
    case "browsers.slotFree": {
      const p = parseBrowserSlotFree(payload);
      return p && { channel: CHANNEL, type: "event", name: bus.name, payload: p };
    }
    case "browsers.unanswered": {
      const p = parseBrowserUnanswered(payload);
      return p && { channel: CHANNEL, type: "event", name: bus.name, payload: p };
    }
    case "attachedTab.action": {
      if (!isObj(payload) || typeof payload.action !== "string" || typeof payload.projectId !== "string") return null;
      const ref = checkSessionRef(payload.session);
      return ref.ok ? { channel: CHANNEL, type: "event", name: bus.name, payload: { session: ref.value, action: payload.action, projectId: payload.projectId } } : null;
    }
  }
}
function rememberFocus() {
  if (typeof document === "undefined" || typeof window === "undefined") return () => void 0;
  const before = document.activeElement;
  if (!(before instanceof HTMLElement) || before === document.body) return () => void 0;
  return () => {
    window.addEventListener(
      "focus",
      () => {
        const now = document.activeElement;
        if (before.isConnected && (now === null || now === document.body)) before.focus({ preventScroll: true });
      },
      { once: true }
    );
  };
}
class HostError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "HostError";
    this.code = code;
  }
}
function withViews(state) {
  return { ...state, views: state.views ?? [] };
}
function createClient(transport, welcome, onClose) {
  let nextId = 1;
  let closed = false;
  const pending = /* @__PURE__ */ new Map();
  const watches = /* @__PURE__ */ new Map();
  const projectListeners = /* @__PURE__ */ new Set();
  const stateListeners = /* @__PURE__ */ new Set();
  const routeListeners = /* @__PURE__ */ new Set();
  const visibilityListeners = /* @__PURE__ */ new Set();
  const popupListeners = /* @__PURE__ */ new Set();
  let unheardRoute = null;
  const themeListeners = /* @__PURE__ */ new Set();
  let theme2 = welcome.theme;
  let themeInfo = welcome.themeInfo ?? null;
  const gitWatches = /* @__PURE__ */ new Map();
  const busHandlers = /* @__PURE__ */ new Map();
  const busSubscriptions = /* @__PURE__ */ new Map();
  const subscriberListeners = /* @__PURE__ */ new Set();
  const closeListeners = /* @__PURE__ */ new Set();
  let apiHandlers = null;
  function respond(id, outcome) {
    if (closed) return;
    transport.send(
      outcome.ok ? { channel: CHANNEL, type: "response", id, ok: true, value: outcome.value } : { channel: CHANNEL, type: "response", id, ok: false, error: { code: outcome.code, message: outcome.message } }
    );
  }
  async function serveRequest(msg) {
    const handler = apiHandlers && Object.hasOwn(apiHandlers, msg.method) ? apiHandlers[msg.method] : void 0;
    if (!handler) {
      respond(msg.id, { ok: false, code: "unknown-method", message: `No handler for ${JSON.stringify(msg.method)}` });
      return;
    }
    try {
      respond(msg.id, { ok: true, value: await handler(msg.params, { from: msg.from, ...msg.client !== void 0 ? { client: msg.client } : {} }) });
    } catch (err) {
      if (err instanceof HostError) respond(msg.id, { ok: false, code: err.code, message: err.message });
      else respond(msg.id, { ok: false, code: "app-error", message: err instanceof Error ? err.message : String(err) });
    }
  }
  const unlisten = transport.listen((data) => {
    const msg = parseHostMessage(data);
    if (!msg) return;
    if (msg.type === "result") {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.value);
      else p.reject(new HostError(msg.error.code, msg.error.message));
    } else if (msg.type === "event") {
      for (const handler of [...busHandlers.get(msg.name) ?? []]) handler(msg.payload);
      switch (msg.name) {
        case "project.changed":
          for (const cb of [...projectListeners]) cb(msg.payload);
          break;
        case "files.changed":
          watches.get(msg.payload.watchId)?.(msg.payload.changes);
          break;
        case "state.changed":
          for (const cb of [...stateListeners]) cb(msg.payload.key, msg.payload.value);
          break;
        case "route.changed":
          if (routeListeners.size === 0) unheardRoute = msg.payload.route;
          for (const cb of [...routeListeners]) cb(msg.payload.route);
          break;
        case "visibility.changed":
          for (const cb of [...visibilityListeners]) cb(msg.payload.visible);
          break;
        case "popups.changed":
          for (const cb of [...popupListeners]) cb(msg.payload);
          break;
        case "theme.changed":
          theme2 = msg.payload.theme;
          themeInfo = msg.payload.themeInfo ?? null;
          for (const cb of [...themeListeners]) cb(theme2, themeInfo);
          break;
        case "git.changed":
          gitWatches.get(msg.payload.watchId)?.(msg.payload.repos);
          break;
        case "events.subscribersChanged":
          for (const cb of [...subscriberListeners]) cb(msg.payload.name, msg.payload.subscribed);
          break;
      }
    } else if (msg.type === "request") {
      void serveRequest(msg);
    }
  });
  function call(method, params, onValue) {
    if (closed) return Promise.reject(new Error("pomade-kit: client is closed"));
    const id = String(nextId++);
    return new Promise((resolve2, reject) => {
      pending.set(id, {
        resolve: (v) => {
          onValue?.(v);
          resolve2(v);
        },
        reject
      });
      transport.send({ channel: CHANNEL, type: "call", id, method, params });
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    unlisten();
    unlistenEnd?.();
    onClose?.();
    watches.clear();
    gitWatches.clear();
    projectListeners.clear();
    busHandlers.clear();
    busSubscriptions.clear();
    subscriberListeners.clear();
    stateListeners.clear();
    routeListeners.clear();
    visibilityListeners.clear();
    popupListeners.clear();
    themeListeners.clear();
    const error = new Error("pomade-kit: client is closed");
    for (const p of pending.values()) p.reject(error);
    pending.clear();
    const listeners = [...closeListeners];
    closeListeners.clear();
    for (const cb of listeners) cb();
  }
  const unlistenEnd = transport.onEnd?.(dispose);
  return {
    welcome,
    info: () => call("host.info", {}),
    project: {
      getActive: () => call("project.getActive", {}),
      onChange(callback) {
        projectListeners.add(callback);
        return () => projectListeners.delete(callback);
      },
      list: () => call("project.list", {}),
      getSettings: (params) => call("project.getSettings", params),
      setSettings: (params) => call("project.setSettings", params),
      getAgents: (params) => call("project.getAgents", params),
      async setAgents(params) {
        await call("project.setAgents", params);
      },
      getScopeFolders: (params) => call("project.getScopeFolders", params),
      addScopeFolder: (params) => call("project.addScopeFolder", params),
      async removeScopeFolder(params) {
        await call("project.removeScopeFolder", params);
      },
      async activate(projectId) {
        await call("project.activate", { projectId });
      },
      create: (params) => call("project.create", params)
    },
    files: {
      readFolder: (params) => call("files.readFolder", params),
      async watch(params, onChanges) {
        const { watchId } = await call("files.watch", params, (v) => watches.set(v.watchId, onChanges));
        let unwatched = null;
        return {
          watchId,
          close() {
            unwatched ??= (async () => {
              watches.delete(watchId);
              if (!closed) await call("files.unwatch", { watchId });
            })();
            return unwatched;
          }
        };
      },
      readFile: (params) => call("files.readFile", params),
      async create(params) {
        await call("files.create", params);
      },
      async write(params) {
        await call("files.write", params);
      },
      setBody: (params) => call("files.setBody", params),
      setField: (params) => call("files.setField", params),
      removeField: (params) => call("files.removeField", params),
      setKeyLines: (params) => call("files.setKeyLines", params),
      async move(params) {
        await call("files.move", params);
      },
      async delete(paths) {
        const { results } = await call("files.delete", { paths });
        return results;
      },
      async symlink(params) {
        await call("files.symlink", params);
      },
      async removeSymlink(params) {
        await call("files.removeSymlink", params);
      },
      async reveal(params) {
        await call("files.reveal", params);
      },
      pickFolder: (params = {}) => call("files.pickFolder", params),
      pickFile: (params = {}) => call("files.pickFile", params),
      async findByName(params) {
        const { results } = await call("files.findByName", params);
        return results;
      }
    },
    strip: {
      async setBadge(params) {
        await call("strip.setBadge", params);
      }
    },
    groupRow: {
      async setCount(params) {
        await call("groupRow.setCount", params);
      }
    },
    work: {
      async report(params) {
        await call("work.report", params);
      }
    },
    power: {
      async hold(params) {
        await call("power.hold", params);
      },
      async release() {
        await call("power.release", {});
      }
    },
    tabs: {
      async openFile(params) {
        await call("tabs.openFile", params);
      },
      async openAttached(params) {
        await call("tabs.openAttached", params);
      },
      async openLink(params) {
        await call("tabs.openLink", params);
      },
      async openTerminal(params) {
        await call("tabs.openTerminal", params);
      },
      async openApp(params = {}) {
        await call("tabs.openApp", params);
      },
      async openBrowser(params) {
        await call("tabs.openBrowser", params);
      },
      async setRoute(route) {
        unheardRoute = null;
        await call("tabs.setRoute", { route });
      },
      async setTitle(title) {
        await call("tabs.setTitle", { title });
      },
      async update(params) {
        await call("tabs.update", params);
      },
      async close() {
        await call("tabs.close", {});
      }
    },
    state: {
      async get(key) {
        const { value } = await call("state.get", { key });
        return value;
      },
      async set(key, value) {
        await call("state.set", { key, value });
      },
      onChange(callback) {
        stateListeners.add(callback);
        return () => stateListeners.delete(callback);
      }
    },
    overlay: {
      async open(params = {}) {
        const restore = rememberFocus();
        await call("overlay.open", params);
        restore();
      },
      async resize(params) {
        await call("overlay.resize", params);
      },
      async close() {
        await call("overlay.close", {});
      }
    },
    panel: {
      async show(params = {}) {
        await call("panel.show", params);
      }
    },
    screen: {
      async open(params = {}) {
        await call("screen.open", params);
      },
      async close() {
        await call("screen.close", {});
      }
    },
    popups: {
      get: async () => withViews(await call("popups.get", {})),
      open: async (params) => withViews(await call("popups.open", params)),
      close: async (params = {}) => withViews(await call("popups.close", params)),
      arrange: async (params) => withViews(await call("popups.arrange", params)),
      forget: async (params) => withViews(await call("popups.forget", params)),
      onChange(callback) {
        popupListeners.add(callback);
        return () => {
          popupListeners.delete(callback);
        };
      }
    },
    pictures: {
      async show(params) {
        const restore = rememberFocus();
        await call("pictures.show", params);
        restore();
      }
    },
    apps: {
      async call(app, method, params, options = {}) {
        const value = await call("apps.call", {
          app,
          method,
          ...params !== void 0 ? { params } : {},
          ...options.timeoutMs !== void 0 ? { timeoutMs: options.timeoutMs } : {}
        });
        return value;
      },
      async open(app, page) {
        await call("apps.open", { app, page });
      }
    },
    agents: {
      liveIn: (folder) => call("agents.liveIn", { folder })
    },
    agentTabs: {
      async list(params = {}) {
        return (await call("agentTabs.list", params)).tabs;
      },
      async setTitle(tabId, title) {
        await call("agentTabs.setTitle", { tabId, title });
      },
      async focus(tabId) {
        await call("agentTabs.focus", { tabId });
      },
      launch: (params) => call("agentTabs.launch", params),
      resume: (params) => call("agentTabs.resume", params),
      sendText: (params) => call("agentTabs.sendText", params),
      close: (tabId, options = {}) => call("agentTabs.close", { ...options, tabId }),
      interrupt: (tabId) => call("agentTabs.interrupt", { tabId })
    },
    browsers: {
      run: (params) => call("browsers.run", params),
      request: (params) => call("browsers.request", params),
      async turn(key, running) {
        await call("browsers.turn", { key, running });
      },
      async stop(key) {
        await call("browsers.stop", { key });
      },
      async close(key) {
        await call("browsers.close", { key });
      },
      async heard(ids) {
        await call("browsers.heard", { ids });
      },
      list: () => call("browsers.list", {}),
      async get(key) {
        return (await call("browsers.get", { key })).browser;
      },
      take: (key, handle) => call("browsers.take", { key, handle }),
      useSignIn: (params) => call("browsers.useSignIn", params)
    },
    api: {
      serve(handlers) {
        apiHandlers = { ...handlers };
        return call("api.serve", {});
      }
    },
    theme: {
      get: () => theme2,
      info: () => themeInfo,
      onChange(callback) {
        themeListeners.add(callback);
        return () => themeListeners.delete(callback);
      }
    },
    onRouteChange(callback) {
      routeListeners.add(callback);
      const unheard = unheardRoute;
      unheardRoute = null;
      if (unheard !== null && !closed) callback(unheard);
      return () => routeListeners.delete(callback);
    },
    onVisibilityChange(callback) {
      visibilityListeners.add(callback);
      return () => visibilityListeners.delete(callback);
    },
    git: {
      getState: (params = {}) => call("git.getState", params),
      async reveal(path, projectId) {
        await call("git.reveal", projectId === void 0 ? { path } : { path, projectId });
      },
      async watch(params, onChange) {
        const { watchId } = await call("git.watch", params, (v) => gitWatches.set(v.watchId, onChange));
        let unwatched = null;
        return {
          watchId,
          close() {
            unwatched ??= (async () => {
              gitWatches.delete(watchId);
              if (!closed) await call("git.unwatch", { watchId });
            })();
            return unwatched;
          }
        };
      }
    },
    events: {
      async publish(name, payload = null) {
        await call("events.publish", { name, payload });
      },
      async subscribe(name, handler) {
        const h = handler;
        let handlers = busHandlers.get(name);
        if (!handlers) {
          handlers = /* @__PURE__ */ new Set();
          busHandlers.set(name, handlers);
        }
        handlers.add(h);
        const own = handlers;
        let accepted = busSubscriptions.get(name);
        if (!accepted) {
          accepted = call("events.subscribe", { name });
          busSubscriptions.set(name, accepted);
        }
        const drop = () => {
          own.delete(h);
          if (own.size > 0 || busHandlers.get(name) !== own) return false;
          busHandlers.delete(name);
          busSubscriptions.delete(name);
          return true;
        };
        try {
          await accepted;
        } catch (err) {
          drop();
          throw err;
        }
        let closing = null;
        return {
          name,
          close() {
            closing ??= (async () => {
              if (drop() && !closed) await call("events.unsubscribe", { name });
            })();
            return closing;
          }
        };
      },
      async hasSubscribers(name) {
        const { subscribed } = await call("events.hasSubscribers", { name });
        return subscribed;
      },
      onSubscribersChange(callback) {
        subscriberListeners.add(callback);
        return () => subscriberListeners.delete(callback);
      }
    },
    notices: {
      async post(notice) {
        await call("notices.post", notice);
      },
      async withdraw(params) {
        await call("notices.withdraw", params);
      }
    },
    close: dispose,
    onClose(callback) {
      if (closed) {
        callback();
        return () => void 0;
      }
      closeListeners.add(callback);
      return () => closeListeners.delete(callback);
    }
  };
}
function pomadeHome(env = process.env, options = {}) {
  const value = env[POMADE_ENV.home];
  return value ? resolve(value) : join(homedir(), options.stable === false ? ".pomade-dev" : ".pomade");
}
function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
function readHostRecord(env = process.env) {
  const text = readText(join(pomadeHome(env), HOME_FILES.host));
  return text === null ? null : parseHostRecord(text);
}
const DEFAULT_TIMEOUT_MS = 5e3;
function socketTransport(socket) {
  const listeners = /* @__PURE__ */ new Set();
  const ends = /* @__PURE__ */ new Set();
  const decoder = createLineDecoder();
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    for (const cb of [...ends]) cb();
    ends.clear();
  };
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch {
      socket.destroy();
      return;
    }
    for (const m of messages) for (const listener of [...listeners]) listener(m);
  });
  socket.on("close", end);
  socket.on("error", () => socket.destroy());
  return {
    send(message) {
      if (!socket.destroyed) socket.write(encodeLine(message));
    },
    listen(onMessage) {
      listeners.add(onMessage);
      return () => listeners.delete(onMessage);
    },
    onEnd(onEnd) {
      if (ended) {
        onEnd();
        return () => void 0;
      }
      ends.add(onEnd);
      return () => ends.delete(onEnd);
    }
  };
}
function required(value, what, env) {
  if (value === void 0 || value === "") {
    throw new Error(`pomade-kit: no ${what} — set ${env} or pass it to connectSocket()`);
  }
  return value;
}
function resolveOptions(options) {
  const env = options.env ?? process.env;
  const appId2 = required(options.appId ?? env[POMADE_ENV.appId], "app id", POMADE_ENV.appId);
  let key = options.key;
  if (key === void 0) {
    const keyFile = required(options.keyFile ?? env[POMADE_ENV.keyFile], "key file", POMADE_ENV.keyFile);
    key = readFileSync(keyFile, "utf8").trim();
  }
  const roleValue = options.role ?? env[POMADE_ENV.role] ?? "command";
  if (!CLIENT_ROLES.includes(roleValue)) {
    throw new Error(`pomade-kit: ${POMADE_ENV.role} must be one of ${CLIENT_ROLES.join(", ")} (got ${JSON.stringify(roleValue)})`);
  }
  const socketPath2 = options.socketPath || env[POMADE_ENV.socket] || readHostRecord(env)?.socket || null;
  const role = roleValue;
  return { socketPath: socketPath2, appId: appId2, key, role, tab: role === "command" ? commandTabFromEnv({ ...env, [POMADE_ENV.role]: role }) : void 0 };
}
function connectSocket(options = {}) {
  const { socketPath: socketPath2, appId: appId2, key, role, tab } = resolveOptions(options);
  if (socketPath2 === null) return Promise.resolve({ status: "not-running", reason: "no Pomade socket is recorded" });
  return new Promise((resolve2) => {
    const socket = createConnection(socketPath2);
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (result.status !== "connected") socket.destroy();
      resolve2(result);
    };
    const deadline = setTimeout(
      () => settle({ status: "not-running", reason: "Pomade did not answer" }),
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    );
    socket.once("error", (err) => settle({ status: "not-running", reason: err.code ?? err.message }));
    socket.once("close", () => settle({ status: "not-running", reason: "the connection closed" }));
    socket.once("connect", () => {
      const transport = socketTransport(socket);
      const unlisten = transport.listen((data) => {
        const msg = parseHostMessage(data);
        if (msg?.type === "reject") {
          unlisten();
          settle({ status: "rejected", reason: msg.reason, hostApi: msg.hostApi });
        } else if (msg?.type === "welcome") {
          unlisten();
          const { hostApi, pomadeVersion, appId: id, surface, route, project, theme: theme2, themeInfo } = msg;
          const welcome = { hostApi, pomadeVersion, appId: id, surface, route, project, theme: theme2, ...themeInfo !== void 0 ? { themeInfo } : {} };
          settle({ status: "connected", host: createClient(transport, welcome, () => socket.end()) });
        }
      });
      const client = { appId: appId2, key, role, ...tab };
      transport.send({ channel: CHANNEL, type: "hello", hostApi: HOST_API_VERSION, client });
    });
  });
}
function stayConnected(options, handlers) {
  const min = options.minDelayMs ?? 250;
  const max = options.maxDelayMs ?? 5e3;
  let delay = min;
  let stopped = false;
  let current = null;
  let timer = null;
  const retry = (ms) => {
    if (stopped) return;
    timer = setTimeout(() => void attempt(), ms);
  };
  const attempt = async () => {
    timer = null;
    let result;
    try {
      result = await connectSocket(options);
    } catch {
      retry(max);
      return;
    }
    if (stopped) {
      if (result.status === "connected") result.host.close();
      return;
    }
    if (result.status === "connected") {
      delay = min;
      current = result.host;
      result.host.onClose(() => {
        current = null;
        if (stopped) return;
        handlers.onDisconnect?.();
        retry(min);
      });
      const host = result.host;
      const connected = handlers.onConnect(host);
      if (connected instanceof Promise) {
        void connected.catch((err) => {
          if (current === host) throw err;
        });
      }
      return;
    }
    if (result.status === "rejected") {
      handlers.onRejected?.(result.reason);
      retry(max);
      return;
    }
    retry(delay);
    delay = Math.min(delay * 2, max);
  };
  void attempt();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      current?.close();
    }
  };
}
function terminalThemeOf({ base, tokens }) {
  const theme2 = checkTerminalTheme({ base, colours: [tokens["--text"], tokens["--panel-raised"], tokens["--accent"]] });
  return theme2.ok ? theme2.value : null;
}
async function followTerminalTheme(host, tell) {
  const say = () => {
    const info = host.theme.info();
    const theme2 = info && terminalThemeOf(info);
    if (theme2) tell(theme2);
  };
  host.theme.onChange(say);
  say();
  await host.events.subscribe("theme.changed", () => void 0);
}
class KeeperError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "KeeperError";
  }
}
function clientOver(sock, decoder, keeper, early) {
  let seq = 0;
  const waiting = /* @__PURE__ */ new Map();
  const events = /* @__PURE__ */ new Set();
  const closes = /* @__PURE__ */ new Set();
  let closed = false;
  const dispatch = (raw) => {
    const m = parseKeeperMessage(raw);
    if (!m) return;
    if (m.type === "result") {
      waiting.get(m.rid)?.resolve(m.value);
      waiting.delete(m.rid);
      return;
    }
    if (m.type === "error" && m.rid !== void 0) {
      waiting.get(m.rid)?.reject(new KeeperError(m.code, m.message));
      waiting.delete(m.rid);
      return;
    }
    if (m.type === "welcome" || m.type === "reject") return;
    for (const cb of [...events]) cb(m);
  };
  sock.on("data", (chunk) => {
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch {
      sock.destroy();
      return;
    }
    for (const m of messages) dispatch(m);
  });
  const end = () => {
    if (closed) return;
    closed = true;
    for (const w of waiting.values()) w.reject(new KeeperError("closed", "the keeper connection closed"));
    waiting.clear();
    for (const cb of [...closes]) cb();
  };
  sock.on("close", end);
  sock.on("error", () => sock.destroy());
  const write = (m) => {
    if (!sock.destroyed) sock.write(encodeLine(m));
  };
  const request = (m) => {
    if (closed) return Promise.reject(new KeeperError("closed", "the keeper connection closed"));
    const rid = String(++seq);
    return new Promise((resolve2, reject) => {
      waiting.set(rid, { resolve: resolve2, reject });
      write({ ...m, rid });
    });
  };
  const client = {
    keeper,
    list: () => request({ type: "list" }),
    watch: () => request({ type: "watch" }),
    spawn: (spec) => request({ type: "spawn", spec }),
    attach: async (session, options = {}) => {
      await request({ type: "attach", session, ...options });
    },
    input: (session, data) => write({ type: "input", session, data }),
    paste: (session, text) => write({ type: "paste", session, text }),
    resize: (session, cols, rows) => write({ type: "resize", session, cols, rows }),
    detach: (session) => write({ type: "detach", session }),
    stop: async (session, options = {}) => {
      await request({ type: "stop", session, ...options });
    },
    update: (session, patch) => request({ type: "update", session, ...patch }),
    forget: async (session) => {
      await request({ type: "forget", session });
    },
    upgrade: async (entry, args) => {
      await request({ type: "upgrade", entry, ...args ? { args } : {} });
    },
    setTheme: async (theme2) => {
      const checked = checkTerminalTheme(theme2);
      if (!checked.ok) throw new KeeperError("bad-request", checked.message);
      try {
        await request({ type: "theme", theme: checked.value });
        return true;
      } catch (err) {
        if (err instanceof KeeperError && err.code === "bad-request") return false;
        throw err;
      }
    },
    onEvent(cb) {
      events.add(cb);
      return () => events.delete(cb);
    },
    onClose(cb) {
      if (closed) {
        cb();
        return () => void 0;
      }
      closes.add(cb);
      return () => closes.delete(cb);
    },
    close: () => sock.end()
  };
  if (early.length > 0) {
    setTimeout(() => {
      for (const m of early) dispatch(m);
    }, 0);
  }
  return client;
}
function connectKeeper(options) {
  const tooLong = socketPathProblem(options.socketPath);
  if (tooLong) return Promise.resolve({ status: "not-running", reason: tooLong });
  return new Promise((resolve2) => {
    const sock = createConnection(options.socketPath);
    const decoder = createLineDecoder();
    sock.setEncoding("utf8");
    let settled = false;
    const settle = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.off("data", onData);
      if (r.status !== "connected") sock.destroy();
      resolve2(r);
    };
    const timer = setTimeout(() => settle({ status: "not-running", reason: "the keeper did not answer" }), options.timeoutMs ?? 3e3);
    const onData = (chunk) => {
      let messages;
      try {
        messages = decoder.push(chunk);
      } catch {
        settle({ status: "not-running", reason: "the keeper sent garbage" });
        return;
      }
      for (const [i, raw] of messages.entries()) {
        const m = parseKeeperMessage(raw);
        if (m?.type === "reject") return settle({ status: "rejected", code: m.code, message: m.message });
        if (m?.type === "welcome") {
          return settle({ status: "connected", keeper: clientOver(sock, decoder, m.keeper, messages.slice(i + 1)) });
        }
      }
    };
    sock.on("data", onData);
    sock.once("error", (err) => settle({ status: "not-running", reason: err.code ?? err.message }));
    sock.once("close", () => settle({ status: "not-running", reason: "the connection closed" }));
    sock.once("connect", () => {
      const client = { app: options.app, role: options.role ?? "viewer" };
      if (options.key !== void 0) client.key = options.key;
      sock.write(encodeLine({ type: "hello", protocol: ATTACH_PROTOCOL, client }));
    });
  });
}
async function startKeeper(options) {
  const env = options.env ?? process.env;
  const socketPath2 = options.socketPath ?? env[POMADE_ENV.keeperSocket];
  if (!socketPath2) return { status: "failed", reason: `no socket — pass "socketPath" or set ${POMADE_ENV.keeperSocket}` };
  const tooLong = socketPathProblem(socketPath2);
  if (tooLong) return { status: "failed", reason: tooLong };
  const app = options.app ?? env[POMADE_ENV.appId] ?? "pomade";
  const probe = async () => {
    const r = await connectKeeper({ socketPath: socketPath2, app, timeoutMs: 1e3 });
    if (r.status !== "connected") return null;
    const pid2 = r.keeper.keeper.pid;
    r.keeper.close();
    return pid2;
  };
  const running = await probe();
  if (running !== null) return { status: "running", started: false, pid: running };
  const { openSync, closeSync } = await import("node:fs");
  let out = "ignore";
  if (options.logFile) {
    try {
      out = openSync(options.logFile, "a");
    } catch {
      out = "ignore";
    }
  }
  const childEnv = { ...env, [POMADE_ENV.keeperSocket]: socketPath2 };
  if (process.versions.electron) childEnv.ELECTRON_RUN_AS_NODE = "1";
  let pid;
  try {
    const child = spawn(process.execPath, [options.entry, ...options.args ?? []], { detached: true, stdio: ["ignore", out, out], env: childEnv });
    pid = child.pid;
    child.on("error", () => void 0);
    child.unref();
  } catch (err) {
    return { status: "failed", reason: `could not start the keeper: ${err.message}` };
  } finally {
    if (typeof out === "number") closeSync(out);
  }
  const deadline = Date.now() + (options.readyTimeoutMs ?? 1e4);
  while (Date.now() < deadline) {
    const answered = await probe();
    if (answered !== null) return { status: "running", started: true, pid: answered };
    await new Promise((r) => setTimeout(r, 50));
  }
  return { status: "failed", reason: `the keeper (pid ${pid ?? "?"}) did not answer in time` };
}
const here = dirname(fileURLToPath(import.meta.url));
const SESSION = "ticker";
const TICKER = `i=0; while :; do i=$((i+1)); printf 'tick %d  %s\\n' "$i" "$(date +%H:%M:%S)"; if read -t 1 line; then echo "you typed: $line"; fi; done`;
const socketPath = process.env.POMADE_KEEPER_SOCKET;
const appId = process.env.POMADE_APP_ID;
const GREETINGS = [
  { value: "hello", label: "Hello" },
  { value: "good-morning", label: "Good morning" }
];
let theme = null;
async function owner() {
  const key = readFileSync(process.env.POMADE_APP_KEY_FILE, "utf8").trim();
  const r = await connectKeeper({ socketPath, app: appId, role: "owner", key });
  if (r.status !== "connected") throw new Error(`keeper: ${r.status}`);
  if (theme) await r.keeper.setTheme(theme);
  return r.keeper;
}
async function tickerState() {
  if (!socketPath) return "no keeper";
  const r = await connectKeeper({ socketPath, app: appId, timeoutMs: 1e3 });
  if (r.status !== "connected") return "no keeper";
  try {
    return (await r.keeper.list()).find((x) => x.id === SESSION)?.state ?? "not started";
  } finally {
    r.keeper.close();
  }
}
async function ensureTicker({ restart = false } = {}) {
  const k = await owner();
  try {
    let s = (await k.list()).find((x) => x.id === SESSION);
    if (restart && s?.state === "running") {
      await k.stop(SESSION, { reason: "stopped" });
      for (let i = 0; i < 100 && s?.state === "running"; i++) {
        await new Promise((r) => setTimeout(r, 50));
        s = (await k.list()).find((x) => x.id === SESSION);
      }
    }
    if (!s || s.state === "exited") {
      await k.spawn({ id: SESSION, title: "Ticker", command: TICKER, cwd: homedir(), actions: [{ id: "restart", title: "Restart" }] });
    }
  } finally {
    k.close();
  }
}
async function keepUp() {
  const r = await startKeeper({ entry: join(here, "keeper.mjs") });
  if (r.status !== "running") {
    console.error(`hello backend: ${r.reason}`);
    return;
  }
  await ensureTicker().catch((err) => console.error(`hello backend: ${err.message}`));
}
await keepUp();
setInterval(() => void keepUp(), 5e3);
stayConnected(
  { role: "backend" },
  {
    async onConnect(host) {
      await host.api.serve({
        status: async () => ({ pid: process.pid, ticker: await tickerState() }),
        tickerStatus: async ({ status }) => {
          const k = await owner();
          try {
            await k.update(SESSION, { status: status ?? null });
            return {};
          } finally {
            k.close();
          }
        },
        greetings: async () => GREETINGS,
        // The answer's message is what Pomade shows; an error's message is shown as given.
        greet: async ({ projectId, detail }) => {
          const greeting = GREETINGS.find((g) => g.value === detail);
          if (!greeting) throw new Error("This greeting is gone. Choose another in Settings.");
          const { projects } = await host.project.list();
          const name = projects.find((p) => p.id === projectId)?.name ?? "Workspace";
          await host.events.publish("greeted", { from: "backend", greeting: detail });
          return { message: `${greeting.label}, ${name}` };
        }
      });
      await host.events.subscribe("attachedTab.action", (payload) => {
        if (payload.session.app === appId && payload.session.session === SESSION && payload.action === "restart") {
          void ensureTicker({ restart: true }).catch((err) => console.error(`hello backend: ${err.message}`));
        }
      });
      await followTerminalTheme(host, (now) => {
        theme = now;
        void owner().then((k) => k.close()).catch((err) => console.error(`hello backend: ${err.message}`));
      });
    }
  }
);
