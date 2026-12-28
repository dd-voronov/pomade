import { execFileSync, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, fstatSync, closeSync, rmSync, openSync, constants, accessSync, chmodSync, write, statSync, readdirSync, mkdirSync, renameSync, appendFileSync, unlinkSync, readFileSync, createWriteStream, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { userInfo, constants as constants$1 } from "node:os";
import { basename, dirname, join } from "node:path";
import { createRequire } from "node:module";
import tty from "node:tty";
const THEMES = ["light", "dark"];
function isTheme(v) {
  return THEMES.includes(v);
}
const SOCKET_PATH_MAX_BYTES = 103;
const SOCKET_MESSAGE_MAX_BYTES = 16 * 1024 * 1024;
const POMADE_ENV = {
  /** The calling app's id. */
  appId: "POMADE_APP_ID",
  /** The file holding the app's key. */
  keyFile: "POMADE_APP_KEY_FILE",
  /** `backend` or `command` (`ClientRole`). */
  role: "POMADE_CLIENT",
  /** The app's machine-local state folder (`<userData>/app-state/<id>/`, absolute); Pomade creates it. */
  appState: "POMADE_APP_STATE",
  /** Backends only: where the app's keeper binds its socket (`keeperSocketPath`, pomade:E-034). */
  keeperSocket: "POMADE_KEEPER_SOCKET"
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
const APP_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;
const isAppId = (v) => typeof v === "string" && APP_ID_RE.test(v);
const ATTACH_PROTOCOL = 1;
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function isSessionId(v) {
  return typeof v === "string" && SESSION_ID_PATTERN.test(v);
}
const SESSION_ACTION_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const SESSION_ACTIONS_MAX = 4;
const SESSION_STATUS_MAX_LENGTH = 40;
const MIN_COLS = 2;
const MIN_ROWS = 1;
const MAX_COLS = 1e3;
const MAX_ROWS = 500;
const OWNER_ONLY = ["spawn", "update", "forget", "upgrade", "watch", "theme"];
const obj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const intIn = (v, min, max) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
function checkActions(raw, field = "actions") {
  if (!Array.isArray(raw)) return { ok: false, message: `"${field}" must be an array` };
  if (raw.length > SESSION_ACTIONS_MAX) return { ok: false, message: `"${field}" holds at most ${SESSION_ACTIONS_MAX} actions` };
  const out = [];
  for (const [i, a] of raw.entries()) {
    if (!obj(a) || typeof a.id !== "string" || !SESSION_ACTION_ID_PATTERN.test(a.id)) {
      return { ok: false, message: `"${field}[${i}].id" must match ${SESSION_ACTION_ID_PATTERN}` };
    }
    if (typeof a.title !== "string" || a.title.trim() === "" || a.title.length > 40) {
      return { ok: false, message: `"${field}[${i}].title" must be 1–40 characters` };
    }
    if (out.some((o) => o.id === a.id)) return { ok: false, message: `"${field}[${i}].id" repeats "${a.id}"` };
    out.push({ id: a.id, title: a.title.trim() });
  }
  return { ok: true, value: out };
}
function checkTitle(v, field) {
  if (typeof v !== "string" || v.trim() === "" || v.length > 200) return { ok: false, message: `"${field}" must be 1–200 characters` };
  return { ok: true, value: v.trim() };
}
function checkStatus(v, field = "status") {
  if (typeof v !== "string" || /[\r\n]/.test(v) || v.trim() === "" || v.trim().length > SESSION_STATUS_MAX_LENGTH) {
    return { ok: false, message: `"${field}" must be one line of 1–${SESSION_STATUS_MAX_LENGTH} characters` };
  }
  return { ok: true, value: v.trim() };
}
function checkTerminalTheme(raw) {
  if (!obj(raw) || !isTheme(raw.base)) return { ok: false, message: '"theme.base" must be "light" or "dark"' };
  const { base, colours } = raw;
  if (!Array.isArray(colours) || colours.length !== 3 || !colours.every((c) => typeof c === "string" && /^#[\da-f]{6}$/i.test(c))) {
    return { ok: false, message: '"theme.colours" must be the text, background and cursor colour, "#rrggbb" each' };
  }
  const [text, background, cursor] = colours;
  return { ok: true, value: { base, colours: [text, background, cursor] } };
}
function checkSpawnSpec(raw) {
  if (!obj(raw)) return { ok: false, message: '"spec" must be an object' };
  const title = checkTitle(raw.title, "title");
  if (!title.ok) return title;
  const spec = { title: title.value, cwd: "" };
  if (raw.id !== void 0) {
    if (!isSessionId(raw.id)) return { ok: false, message: `"id" must match ${SESSION_ID_PATTERN}` };
    spec.id = raw.id;
  }
  const hasCommand = raw.command !== void 0;
  const hasArgv = raw.argv !== void 0;
  if (hasCommand === hasArgv) return { ok: false, message: 'exactly one of "command" and "argv" is required' };
  if (hasCommand) {
    if (typeof raw.command !== "string" || raw.command.trim() === "") return { ok: false, message: '"command" must be a non-empty string' };
    spec.command = raw.command;
  } else {
    const argv = raw.argv;
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === "string") || argv[0] === "") {
      return { ok: false, message: '"argv" must be a non-empty array of strings' };
    }
    spec.argv = [...argv];
  }
  if (typeof raw.cwd !== "string" || !raw.cwd.startsWith("/")) return { ok: false, message: '"cwd" must be an absolute path' };
  spec.cwd = raw.cwd;
  if (raw.env !== void 0) {
    if (!obj(raw.env) || !Object.values(raw.env).every((v) => typeof v === "string")) {
      return { ok: false, message: '"env" must map names to strings' };
    }
    spec.env = { ...raw.env };
  }
  if (raw.cols !== void 0) {
    if (!intIn(raw.cols, MIN_COLS, MAX_COLS)) return { ok: false, message: `"cols" must be an integer ${MIN_COLS}–${MAX_COLS}` };
    spec.cols = raw.cols;
  }
  if (raw.rows !== void 0) {
    if (!intIn(raw.rows, MIN_ROWS, MAX_ROWS)) return { ok: false, message: `"rows" must be an integer ${MIN_ROWS}–${MAX_ROWS}` };
    spec.rows = raw.rows;
  }
  if (raw.background !== void 0) {
    if (typeof raw.background !== "boolean") return { ok: false, message: '"background" must be a boolean' };
    spec.background = raw.background;
  }
  if (raw.log !== void 0) {
    if (typeof raw.log !== "string" || !raw.log.startsWith("/")) return { ok: false, message: '"log" must be an absolute path' };
    spec.log = raw.log;
  }
  if (raw.actions !== void 0) {
    const actions = checkActions(raw.actions);
    if (!actions.ok) return actions;
    spec.actions = actions.value;
  }
  if (raw.status !== void 0) {
    const status = checkStatus(raw.status);
    if (!status.ok) return status;
    spec.status = status.value;
  }
  return { ok: true, value: spec };
}
function parseKeeperRequest(raw) {
  if (!obj(raw) || typeof raw.type !== "string") return { ok: false, message: "not a keeper message" };
  const rid = typeof raw.rid === "string" && raw.rid !== "" && raw.rid.length <= 64 ? raw.rid : void 0;
  const bad = (message) => rid === void 0 ? { ok: false, message } : { ok: false, rid, message };
  const needRid = () => rid ?? null;
  const session = () => isSessionId(raw.session) ? raw.session : null;
  switch (raw.type) {
    case "hello": {
      const c = raw.client;
      if (!intIn(raw.protocol, 0, Number.MAX_SAFE_INTEGER)) return bad('"protocol" must be an integer');
      if (!obj(c) || !isAppId(c.app) || c.role !== "owner" && c.role !== "viewer") {
        return bad('"client" must be { app, role: "owner" | "viewer", key? }');
      }
      if (c.key !== void 0 && typeof c.key !== "string") return bad('"client.key" must be a string');
      const client = { app: c.app, role: c.role };
      if (typeof c.key === "string") client.key = c.key;
      return { ok: true, value: { type: "hello", protocol: raw.protocol, client } };
    }
    case "list":
    case "watch": {
      const r = needRid();
      return r === null ? bad('"rid" is required') : { ok: true, value: { type: raw.type, rid: r } };
    }
    case "spawn": {
      const r = needRid();
      if (r === null) return bad('"rid" is required');
      const spec = checkSpawnSpec(raw.spec);
      return spec.ok ? { ok: true, value: { type: "spawn", rid: r, spec: spec.value } } : bad(spec.message);
    }
    case "attach": {
      const r = needRid();
      const s = session();
      if (r === null) return bad('"rid" is required');
      if (s === null) return bad('"session" must be a session id');
      const m = { type: "attach", rid: r, session: s };
      if (raw.cols !== void 0 || raw.rows !== void 0) {
        if (!intIn(raw.cols, MIN_COLS, MAX_COLS) || !intIn(raw.rows, MIN_ROWS, MAX_ROWS)) return bad('"cols" and "rows" go together, in bounds');
        m.cols = raw.cols;
        m.rows = raw.rows;
      }
      if (raw.since !== void 0) {
        const since = raw.since;
        if (!obj(since) || !intIn(since.startedAt, 0, Number.MAX_SAFE_INTEGER) || !intIn(since.seq, 0, Number.MAX_SAFE_INTEGER)) {
          return bad('"since" must be { startedAt, seq }, non-negative integers');
        }
        m.since = { startedAt: since.startedAt, seq: since.seq };
      }
      if (raw.scrollback !== void 0) {
        if (!intIn(raw.scrollback, 0, 1e6)) return bad('"scrollback" must be a non-negative integer');
        m.scrollback = raw.scrollback;
      }
      return { ok: true, value: m };
    }
    case "input":
    case "paste":
    case "resize":
    case "detach": {
      const s = session();
      if (s === null) return bad('"session" must be a session id');
      if (raw.type === "detach") return { ok: true, value: { type: "detach", session: s } };
      if (raw.type === "input") {
        return typeof raw.data === "string" ? { ok: true, value: { type: "input", session: s, data: raw.data } } : bad('"data" must be a string');
      }
      if (raw.type === "paste") {
        return typeof raw.text === "string" ? { ok: true, value: { type: "paste", session: s, text: raw.text } } : bad('"text" must be a string');
      }
      if (!intIn(raw.cols, MIN_COLS, MAX_COLS) || !intIn(raw.rows, MIN_ROWS, MAX_ROWS)) return bad('"cols" / "rows" out of bounds');
      return { ok: true, value: { type: "resize", session: s, cols: raw.cols, rows: raw.rows } };
    }
    case "stop": {
      const r = needRid();
      const s = session();
      if (r === null) return bad('"rid" is required');
      if (s === null) return bad('"session" must be a session id');
      const m = { type: "stop", rid: r, session: s };
      if (raw.reason !== void 0) {
        if (raw.reason !== "stopped" && raw.reason !== "stopped-by-you" && raw.reason !== "time-limit") {
          return bad('"reason" must be "stopped", "stopped-by-you" or "time-limit"');
        }
        m.reason = raw.reason;
      }
      if (raw.graceMs !== void 0) {
        if (!intIn(raw.graceMs, 0, 6e5)) return bad('"graceMs" must be an integer 0–600000');
        m.graceMs = raw.graceMs;
      }
      return { ok: true, value: m };
    }
    case "update": {
      const r = needRid();
      const s = session();
      if (r === null) return bad('"rid" is required');
      if (s === null) return bad('"session" must be a session id');
      const m = { type: "update", rid: r, session: s };
      if (raw.title !== void 0) {
        const t = checkTitle(raw.title, "title");
        if (!t.ok) return bad(t.message);
        m.title = t.value;
      }
      if (raw.actions !== void 0) {
        const a = checkActions(raw.actions);
        if (!a.ok) return bad(a.message);
        m.actions = a.value;
      }
      if (raw.status !== void 0) {
        if (raw.status === null) m.status = null;
        else {
          const st = checkStatus(raw.status);
          if (!st.ok) return bad(st.message);
          m.status = st.value;
        }
      }
      return { ok: true, value: m };
    }
    case "forget": {
      const r = needRid();
      const s = session();
      if (r === null) return bad('"rid" is required');
      if (s === null) return bad('"session" must be a session id');
      return { ok: true, value: { type: "forget", rid: r, session: s } };
    }
    case "upgrade": {
      const r = needRid();
      if (r === null) return bad('"rid" is required');
      if (typeof raw.entry !== "string" || !raw.entry.startsWith("/")) return bad('"entry" must be an absolute path');
      if (raw.args !== void 0 && (!Array.isArray(raw.args) || !raw.args.every((a) => typeof a === "string"))) {
        return bad('"args" must be an array of strings');
      }
      const m = { type: "upgrade", rid: r, entry: raw.entry };
      if (raw.args !== void 0) m.args = [...raw.args];
      return { ok: true, value: m };
    }
    case "theme": {
      const r = needRid();
      if (r === null) return bad('"rid" is required');
      const theme = checkTerminalTheme(raw.theme);
      return theme.ok ? { ok: true, value: { type: "theme", rid: r, theme: theme.value } } : bad(theme.message);
    }
    default:
      return bad(`unknown message type ${JSON.stringify(raw.type)}`);
  }
}
const XTERM_ANSWER = /^\x1b(?:\]1[012];rgb:[\da-f/]+\x1b\\|\[\?2031;\d\$y)$/;
function answeredByThemeTalk(data) {
  return XTERM_ANSWER.test(data);
}
const SEQUENCE = /\x1b(?:\](\d+)(?:;([^\x07\x1b\x9c\x18\x1a]*))?(?:[\x07\x9c]|(?=\x1b))|\[([?!]?)([\d;]*)(\$?[@-~])|c)/g;
const UNFINISHED = /^\x1b(?:\](?:1(?:0|2|1[0-2]?)?(?:;[^\x07\x1b\x9c\x18\x1a]*)?)?|\[[?!]?[\d;]*\$?)?$/;
const UNFINISHED_MAX = 256;
const REPORT_MODE = "2031";
function parseColour(spec) {
  const low = spec.toLowerCase();
  const slashed = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/.exec(low);
  const hashed = /^#((?:[\da-f]{3}){1,4})$/.exec(low);
  let bytes;
  if (slashed) {
    const parts = slashed.slice(1);
    if (parts.some((p) => p.length !== parts[0].length)) return null;
    bytes = parts.map((p) => Math.round(parseInt(p, 16) / (16 ** p.length - 1) * 255));
  } else if (hashed) {
    const digits = hashed[1];
    const width = digits.length / 3;
    bytes = [0, 1, 2].map((i) => parseInt(digits.slice(i * width, (i + 1) * width).padEnd(2, "0").slice(0, 2), 16));
  } else return null;
  return bytes.map((b) => b.toString(16).padStart(2, "0").repeat(2)).join("/");
}
function isState(v) {
  if (typeof v !== "object" || v === null) return false;
  const { asked, set, rest } = v;
  return (asked === null || typeof asked === "number" && Number.isInteger(asked) && asked > 0) && Array.isArray(set) && set.length === 3 && set.every((c) => c === null || typeof c === "string" && /^[\da-f]{4}(?:\/[\da-f]{4}){2}$/.test(c)) && typeof rest === "string";
}
class TerminalThemeTalk {
  constructor(term, theme, from) {
    this.term = term;
    this.theme = theme;
    if (!isState(from)) return;
    if (from.asked !== null) this.asked = Promise.resolve(from.asked);
    this.set = [...from.set];
    this.rest = from.rest;
  }
  rest = "";
  /** Colours a program set, over the theme's. */
  set = [null, null, null];
  /** The group that asked to be told; undefined = nobody did. */
  asked;
  /** The question under way which group is in front: a program that switches the mode in a loop asks once. */
  lookup;
  /** What a program printed, chunk by chunk. */
  push(chunk) {
    const data = this.rest + chunk;
    this.rest = "";
    const last = data.lastIndexOf("\x1B");
    if (last < 0) return;
    for (const m of data.matchAll(SEQUENCE)) this.handle(m);
    const tail = data.slice(last);
    if (tail.length <= UNFINISHED_MAX && UNFINISHED.test(tail)) this.rest = tail;
  }
  handle([whole, osc, text, mark, params, final]) {
    if (whole === "\x1Bc" || mark === "!" && final === "p") this.asked = void 0;
    else if (osc !== void 0) this.colour(Number(osc), text ?? "");
    else if (mark === "?") {
      const modes = params.split(";");
      if (final === "n" && params === "996") this.report();
      else if (final === "$p" && params === REPORT_MODE) this.term.write(`\x1B[?${REPORT_MODE};${this.theme() ? this.asked ? 1 : 2 : 0}$y`);
      else if (final === "h" && modes.includes(REPORT_MODE)) this.subscribe();
      else if (final === "l" && modes.includes(REPORT_MODE)) this.asked = void 0;
    }
  }
  colour(osc, text) {
    if (osc >= 110 && osc <= 112) this.set[osc - 110] = null;
    if (osc < 10 || osc > 12) return;
    const theme = this.theme();
    text.split(";").forEach((spec, i) => {
      const at = osc - 10 + i;
      if (at > 2) return;
      if (spec === "?") {
        const colour = theme && (this.set[at] ?? parseColour(theme.colours[at]));
        if (colour) this.term.write(`\x1B]${10 + at};rgb:${colour}\x1B\\`);
      } else this.set[at] = parseColour(spec) ?? this.set[at];
    });
  }
  report() {
    const theme = this.theme();
    if (theme) this.term.write(`\x1B[?997;${theme.base === "dark" ? 1 : 2}n`);
  }
  subscribe() {
    if (!this.lookup) {
      const lookup = this.term.frontGroup();
      this.lookup = lookup;
      void lookup.then((group) => {
        this.lookup = void 0;
        if (group === null) this.forget(lookup);
      });
    }
    this.asked = this.lookup;
  }
  forget(asked) {
    if (this.asked === asked) this.asked = void 0;
  }
  /** The shell is at its prompt: a program that ended without switching the mode off no longer listens. */
  async atPrompt() {
    const asked = this.asked;
    const group = await asked;
    if (asked && typeof group === "number" && !this.term.groupRuns(group)) this.forget(asked);
  }
  /** The theme in use is another one, or known now: the view shows its colours, also in place of those a program set. */
  async themeChanged(baseChanged) {
    this.set = [null, null, null];
    const asked = this.asked;
    if (!baseChanged || !asked) return;
    const [group, front] = await Promise.all([asked, this.term.frontGroup()]);
    if (this.asked !== asked || group === null) return;
    if (!this.term.groupRuns(group)) this.forget(asked);
    else if (front === group) this.report();
  }
  /** For the process that holds the terminal next. */
  async state() {
    const asked = await this.asked ?? null;
    return { asked, set: [...this.set], rest: this.rest };
  }
  /** The terminal's process ended. */
  end() {
    this.asked = void 0;
    this.rest = "";
  }
}
const STRIP = /* @__PURE__ */ new Set([
  "ELECTRON_RUN_AS_NODE",
  POMADE_ENV.appId,
  POMADE_ENV.keyFile,
  POMADE_ENV.role,
  POMADE_ENV.keeperSocket,
  POMADE_ENV.appState,
  "POMADE_KEEPER_HANDOFF"
]);
function sessionEnv(base, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(base)) {
    if (value !== void 0 && !STRIP.has(key)) env[key] = value;
  }
  env.TERM = "xterm-256color";
  env.TERM_PROGRAM = "Apple_Terminal";
  env.TERM_PROGRAM_VERSION = "453";
  env.POMADE = "1";
  env.LANG = env.LANG || "en_US.UTF-8";
  return Object.assign(env, extra);
}
function loginShell(env) {
  const fromEnv = env.SHELL;
  if (fromEnv && fromEnv.startsWith("/") && existsSync(fromEnv)) return fromEnv;
  try {
    const shell = userInfo().shell;
    if (shell && existsSync(shell)) return shell;
  } catch {
  }
  return "/bin/zsh";
}
const SHIM = `status_file=$1
lifeline=$2
shift 2
exec 3>&2 2>/dev/null
watcher=
if [ -p "$lifeline" ]; then
  trap '' INT TERM QUIT HUP
  (
    exec 5<>"$lifeline" 6<"$lifeline" 5>&-
    read -r _ <&6
    /bin/ps -A -o pid=,ppid=,pgid= | while read -r pid ppid pgid; do
      if [ "$ppid" = "$$" ] && [ "$pgid" != "$$" ]; then kill -HUP "$pid"; fi
    done
    kill -HUP 0
  ) </dev/null >/dev/null 3>&- &
  watcher=$!
fi
trap ':' INT TERM QUIT HUP
"$@" 2>&3 3>&-
code=$?
echo "$code" > "$status_file"
if [ -n "$watcher" ]; then
  kill -KILL "$watcher"
  wait "$watcher"
fi
exit "$code"`;
function createLifeline(path) {
  rmSync(path, { force: true });
  execFileSync("/usr/bin/mkfifo", ["-m", "600", path], { stdio: "ignore" });
  return openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
}
function adoptLifeline(fd) {
  try {
    return fstatSync(fd).isFIFO() ? fd : null;
  } catch {
    return null;
  }
}
function releaseLifeline(fd) {
  try {
    closeSync(fd);
  } catch {
  }
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LINE = /^\s*(\d+)\s+(\d+)\s+\w{3} (\w{3})\s+(\d{1,2}) (\d\d):(\d\d):(\d\d) (\d{4})\s*$/;
function processStamps(pids) {
  const stamps = /* @__PURE__ */ new Map();
  const wanted = pids.filter((p) => Number.isInteger(p) && p > 0);
  if (wanted.length === 0) return stamps;
  let out;
  try {
    out = execFileSync("/bin/ps", ["-o", "pid=,pgid=,lstart=", "-p", wanted.join(",")], {
      env: { LC_ALL: "C", TZ: "UTC0" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5e3
    });
  } catch (err) {
    out = String(err.stdout ?? "");
  }
  for (const line of out.split("\n")) {
    const m = LINE.exec(line);
    if (!m) continue;
    const month = MONTHS.indexOf(m[3] ?? "");
    if (month < 0) continue;
    const startMs = Date.UTC(Number(m[8]), month, Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7]));
    stamps.set(Number(m[1]), { pgid: Number(m[2]), startSec: startMs / 1e3 });
  }
  return stamps;
}
function psField(field, pid) {
  return new Promise((resolve) => {
    execFile("/bin/ps", ["-o", `${field}=`, "-p", String(pid)], { timeout: 5e3 }, (err, out) => resolve(err ? "" : out.trim()));
  });
}
const SHELLS = ["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh"];
function isPromptingShell(args) {
  const [program = "", ...rest] = args.trim().split(/\s+/);
  if (!SHELLS.includes(basename(program).replace(/^-/, ""))) return false;
  const short = rest.filter((a) => /^-[^-]/.test(a));
  if (short.some((a) => a.includes("c"))) return false;
  return short.some((a) => a.includes("i")) || rest.every((a) => a.startsWith("-"));
}
async function programInFront(pid) {
  const group = Number(await psField("tpgid", pid));
  if (!Number.isInteger(group) || group <= 0) return null;
  if (group === pid) return group;
  return isPromptingShell(await psField("args", group)) ? null : group;
}
function groupRuns(group) {
  try {
    process.kill(-group, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
const require$2 = createRequire(import.meta.url);
let loaded = null;
function nodePty() {
  if (loaded) return loaded;
  let root;
  try {
    root = dirname(require$2.resolve("node-pty/package.json"));
  } catch {
    throw new Error("pomade-kit/keeper needs node-pty (a peer dependency): install it next to pomade-kit");
  }
  for (const dir of ["build/Release", "build/Debug", `prebuilds/${process.platform}-${process.arch}`]) {
    const helper = join(root, dir, "spawn-helper");
    if (!existsSync(helper)) continue;
    try {
      accessSync(helper, constants.X_OK);
    } catch {
      try {
        chmodSync(helper, 493);
      } catch {
      }
    }
  }
  const pty = require$2("node-pty");
  const native = require$2("node-pty/lib/utils").loadNativeModule("pty").module;
  loaded = { pty, resize: (fd, c, r) => native.resize(fd, c, r) };
  return loaded;
}
function major(rdev) {
  return process.platform === "darwin" ? rdev >>> 24 & 255 : Number(BigInt(rdev) >> 8n & 0xfffn) | Number(BigInt(rdev) >> 32n & ~0xfffn);
}
let ptmxMajorCache;
function ptmxMajor() {
  if (ptmxMajorCache !== void 0) return ptmxMajorCache;
  try {
    ptmxMajorCache = major(statSync("/dev/ptmx").rdev);
  } catch {
    ptmxMajorCache = null;
  }
  return ptmxMajorCache;
}
function openDevices() {
  const devices = /* @__PURE__ */ new Map();
  let names;
  try {
    names = readdirSync("/dev/fd");
  } catch {
    return devices;
  }
  for (const name of names) {
    const fd = Number(name);
    if (!Number.isInteger(fd)) continue;
    try {
      const st = fstatSync(fd);
      if (st.isCharacterDevice()) devices.set(fd, st.rdev);
    } catch {
    }
  }
  return devices;
}
function openPtyCount() {
  const ptmx = ptmxMajor();
  if (ptmx === null) return 0;
  return [...openDevices().values()].filter((rdev) => major(rdev) === ptmx).length;
}
function closeSpawnLeftovers(before, master, ttyPath) {
  const ptmx = ptmxMajor();
  let ttyMajor = null;
  try {
    ttyMajor = major(statSync(ttyPath).rdev);
  } catch {
  }
  for (const [fd, rdev] of openDevices()) {
    if (fd === master || before.get(fd) === rdev) continue;
    const m = major(rdev);
    if (m !== ptmx && m !== ttyMajor) continue;
    try {
      closeSync(fd);
    } catch {
    }
  }
}
function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
    }
  }
}
function freezeStream(stream, drain) {
  stream.pause();
  const handle = stream._handle;
  handle?.readStop?.();
  let chunk;
  while ((chunk = stream.read()) !== null) drain(typeof chunk === "string" ? chunk : String(chunk));
}
function thawStream(stream) {
  const handle = stream._handle;
  handle?.readStart?.();
  stream.resume();
}
function spawnPty(file, args, options) {
  const { pty, resize } = nodePty();
  const before = openDevices();
  const p = pty.spawn(file, args, { name: "xterm-256color", ...options });
  const internals = p;
  closeSpawnLeftovers(before, internals._fd, internals._pty);
  const hold = {
    pid: p.pid,
    fd: internals._fd,
    write: (d) => p.write(d),
    resize: (c, r) => {
      try {
        p.resize(c, r);
      } catch {
        resize(internals._fd, c, r);
      }
    },
    kill: (signal) => killGroup(p.pid, signal),
    freeze: (drain) => freezeStream(internals._socket, drain),
    thaw: () => thawStream(internals._socket),
    // node-pty's own `destroy` would also SIGHUP the pid, which by now may name another process.
    close: () => {
      internals._socket.destroy();
    }
  };
  return {
    hold,
    onData: (cb) => p.onData(cb),
    onExit: (cb) => p.onExit(({ exitCode, signal }) => cb(exitCode, signal))
  };
}
function adoptPty(fd, pid) {
  const { resize } = nodePty();
  const stream = new tty.ReadStream(fd);
  stream.setEncoding("utf8");
  const queue = [];
  let writing = false;
  const pump = () => {
    if (writing) return;
    const buf = queue[0];
    if (!buf) return;
    writing = true;
    write(fd, buf, 0, buf.length, null, (err, n) => {
      writing = false;
      if (err && err.code === "EAGAIN") {
        setTimeout(pump, 5);
        return;
      }
      if (err) {
        queue.length = 0;
        return;
      }
      if (n < buf.length) queue[0] = buf.subarray(n);
      else queue.shift();
      pump();
    });
  };
  let ended = false;
  const endListeners = [];
  const end = () => {
    if (ended) return;
    ended = true;
    for (const cb of endListeners) cb();
  };
  stream.on("error", end);
  stream.on("end", end);
  stream.on("close", end);
  const hold = {
    pid,
    fd,
    write: (d) => {
      queue.push(Buffer.from(d, "utf8"));
      pump();
    },
    resize: (c, r) => {
      try {
        resize(fd, c, r);
      } catch {
      }
    },
    kill: (signal) => killGroup(pid, signal),
    freeze: (drain) => freezeStream(stream, drain),
    thaw: () => thawStream(stream),
    close: () => {
      queue.length = 0;
      stream.destroy();
    }
  };
  return {
    hold,
    onData: (cb) => stream.on("data", (d) => cb(d)),
    onEnd: (cb) => endListeners.push(cb)
  };
}
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
const require$1 = createRequire(import.meta.url);
const { Terminal } = require$1("@xterm/headless");
const { SerializeAddon } = require$1("@xterm/addon-serialize");
const { Unicode11Addon } = require$1("@xterm/addon-unicode11");
const MOUSE_ENCODING_MODE = { SGR: 1006, URXVT: 1015, UTF8: 1005, SGR_PIXELS: 1016 };
class Screen {
  term;
  serializer;
  /** The window title the program set last (OSC 0 / 2); `""` when it set none. */
  windowTitle = "";
  constructor(cols, rows, scrollback) {
    this.term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
    this.term.onTitleChange((title) => {
      this.windowTitle = title;
    });
    this.serializer = new SerializeAddon();
    this.term.loadAddon(this.serializer);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
  }
  get cols() {
    return this.term.cols;
  }
  get rows() {
    return this.term.rows;
  }
  /** True while the program asked for bracketed paste. */
  get bracketedPaste() {
    return this.term.modes.bracketedPasteMode;
  }
  write(data, parsed) {
    this.term.write(data, parsed);
  }
  /** Resolves once everything written so far is parsed. */
  settled() {
    return new Promise((resolve) => this.term.write("", resolve));
  }
  resize(cols, rows) {
    this.term.resize(cols, rows);
  }
  /** What the program's queries are answered with (cursor position, device attributes, …). */
  onAnswer(cb) {
    this.term.onData(cb);
  }
  /**
   * The screen as escape sequences: drawn into an empty terminal of the same size it reproduces
   * the scrollback, the screen (normal or alternate), colours, cursor, modes, scroll region, mouse
   * encoding, cursor visibility and, last, the window title the program set (OSC 2), so a reader
   * of the title — an agent scanner — learns it with the screen. It contains no question, so
   * drawing it makes the terminal answer nothing. Call after `settled()`.
   */
  serialize(scrollback) {
    let out = this.serializer.serialize(scrollback === void 0 ? {} : { scrollback });
    const core = this.term._core;
    const b = core.buffer;
    if (b.scrollTop !== 0 || b.scrollBottom !== this.term.rows - 1) {
      out += `\x1B[${b.scrollTop + 1};${b.scrollBottom + 1}r\x1B[${b.y + 1};${b.x + 1}H`;
    }
    const mode = MOUSE_ENCODING_MODE[core.coreMouseService.activeEncoding];
    if (mode !== void 0) out += `\x1B[?${mode}h`;
    if (core.coreService.isCursorHidden) out += "\x1B[?25l";
    const title = this.windowTitle.replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    if (title !== "") out += `\x1B]2;${title}\x07`;
    return out;
  }
  dispose() {
    this.term.dispose();
  }
}
const HANDOFF_ENV = "POMADE_KEEPER_HANDOFF";
const DEFAULTS = { scrollback: 1e3, ringChars: 1024 * 1024, highWaterBytes: 4 * 1024 * 1024, exitedMax: 50 };
const CTRL_C_WINDOW_MS = 5e3;
const STOP_GRACE_MS = 3e3;
const HELLO_TIMEOUT_MS = 5e3;
const HANDOFF_READY_MS = 15e3;
const LOG_MAX_BYTES = 2 * 1024 * 1024;
function signalName(n) {
  for (const [name, num] of Object.entries(constants$1.signals)) if (num === n) return name;
  return null;
}
function shellQuote(s) {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
function readKey(file) {
  if (!file) return null;
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}
function readKeeperFile(file) {
  try {
    const k = JSON.parse(readFileSync(file, "utf8"));
    if (typeof k.pid !== "number" || !Number.isInteger(k.pid) || k.pid <= 0) return null;
    return { pid: k.pid, startSec: typeof k.startSec === "number" ? k.startSec : null };
  } catch {
    return null;
  }
}
function killLeftover(rec, now) {
  const pid = rec.pid;
  const window = rec.spawnedWithin;
  if (!pid || !now || !window || now.pgid !== pid) return false;
  if (now.startSec < Math.floor(window[0] / 1e3) || now.startSec > Math.floor(window[1] / 1e3)) return false;
  try {
    process.kill(-pid, "SIGKILL");
    return true;
  } catch {
    return false;
  }
}
function answers(socketPath, timeoutMs = 1e3) {
  return new Promise((resolve) => {
    const sock = createConnection(socketPath);
    const done = (ok) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    const decoder = createLineDecoder();
    sock.setEncoding("utf8");
    sock.on("error", () => done(false));
    sock.on("close", () => done(false));
    sock.on("connect", () => sock.write(encodeLine({ type: "hello", protocol: ATTACH_PROTOCOL, client: { app: "pomade", role: "viewer" } })));
    sock.on("data", (chunk) => {
      for (const m of decoder.push(chunk)) {
        const t = m.type;
        if (t === "welcome" || t === "reject") done(true);
      }
    });
  });
}
async function runKeeper(options = {}) {
  const env = options.env ?? process.env;
  const app = options.app ?? env[POMADE_ENV.appId];
  if (!app) throw new Error(`pomade-kit/keeper: no app id — pass "app" or set ${POMADE_ENV.appId}`);
  const socketPath = options.socketPath ?? env[POMADE_ENV.keeperSocket];
  if (!socketPath) throw new Error(`pomade-kit/keeper: no socket — pass "socketPath" or set ${POMADE_ENV.keeperSocket}`);
  const tooLong = socketPathProblem(socketPath);
  if (tooLong) throw new Error(`pomade-kit/keeper: ${tooLong}`);
  const appState = env[POMADE_ENV.appState];
  const stateDir = options.stateDir ?? (appState ? join(appState, "keeper") : join(dirname(dirname(dirname(socketPath))), "app-state", app, "keeper"));
  const ownerKey = options.ownerKey === void 0 ? readKey(env[POMADE_ENV.keyFile]) : options.ownerKey;
  const version = options.version ?? "0";
  const scrollback = options.scrollback ?? DEFAULTS.scrollback;
  const ringChars = options.ringChars ?? DEFAULTS.ringChars;
  const highWater = options.highWaterBytes ?? DEFAULTS.highWaterBytes;
  const exitedMax = options.exitedMax ?? DEFAULTS.exitedMax;
  const exitProcess = options.exit ?? ((code) => process.exit(code));
  mkdirSync(join(stateDir, "status"), { recursive: true });
  mkdirSync(join(stateDir, "sessions"), { recursive: true });
  mkdirSync(join(stateDir, "lifelines"), { recursive: true });
  const logFile = join(stateDir, "keeper.log");
  const log = options.log ?? ((line) => {
    try {
      if (existsSync(logFile) && statSync(logFile).size > LOG_MAX_BYTES) renameSync(logFile, `${logFile}.1`);
      appendFileSync(logFile, `${(/* @__PURE__ */ new Date()).toISOString()} [${process.pid}] ${line}
`);
    } catch {
    }
  });
  const keeperFile = join(stateDir, "keeper.json");
  const handoffFile = env[HANDOFF_ENV];
  const adopting = Boolean(handoffFile && existsSync(handoffFile));
  const ownStartSec = processStamps([process.pid]).get(process.pid)?.startSec ?? null;
  const claimStateDir = () => {
    try {
      writeFileSync(`${keeperFile}.tmp`, JSON.stringify({ pid: process.pid, startSec: ownStartSec }));
      renameSync(`${keeperFile}.tmp`, keeperFile);
    } catch (err) {
      log(`keeper record: ${err.message}`);
    }
  };
  const socketDir = dirname(socketPath);
  if (!existsSync(socketDir)) {
    mkdirSync(socketDir, { recursive: true, mode: 448 });
    chmodSync(socketDir, 448);
  }
  if (existsSync(socketPath) && await answers(socketPath)) throw new Error(`pomade-kit/keeper: a keeper already serves ${socketPath}`);
  if (!adopting) {
    const previous = readKeeperFile(keeperFile);
    if (previous && previous.pid !== process.pid && previous.startSec !== null) {
      if (processStamps([previous.pid]).get(previous.pid)?.startSec === previous.startSec) {
        throw new Error(`pomade-kit/keeper: the keeper with pid ${previous.pid} still runs for ${stateDir}`);
      }
    }
  }
  if (existsSync(socketPath)) unlinkSync(socketPath);
  const sessions = /* @__PURE__ */ new Map();
  const clients = /* @__PURE__ */ new Set();
  const watchers = /* @__PURE__ */ new Set();
  let theme = null;
  let server = null;
  let handingOff = false;
  const endedDuringHandoff = /* @__PURE__ */ new Map();
  const flushing = /* @__PURE__ */ new Set();
  const statusFile = (id) => join(stateDir, "status", id);
  const recordFile = (id) => join(stateDir, "sessions", `${id}.json`);
  const lifelineFile = (id) => join(stateDir, "lifelines", id);
  const newLifeline = (id) => {
    try {
      return createLifeline(lifelineFile(id));
    } catch (err) {
      log(`lifeline ${id}: ${err.message}`);
      return null;
    }
  };
  const dropLifeline = (id, fd) => {
    if (fd !== null) releaseLifeline(fd);
    rmSync(lifelineFile(id), { force: true });
  };
  const writeRecord = (s) => {
    const rec = {
      id: s.id,
      title: s.title,
      command: s.command,
      cwd: s.cwd,
      pid: s.pid,
      spawnedWithin: s.spawnedWithin,
      startedAt: s.startedAt,
      actions: s.actions,
      status: s.status,
      exit: s.exit
    };
    const file = recordFile(s.id);
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(rec));
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      log(`record ${s.id}: ${err.message}`);
    }
  };
  const removeRecord = (id) => {
    rmSync(recordFile(id), { force: true });
    rmSync(statusFile(id), { force: true });
  };
  const readStatus = (id) => {
    try {
      const n = Number(readFileSync(statusFile(id), "utf8").trim());
      return Number.isInteger(n) ? n : null;
    } catch {
      return null;
    }
  };
  const send = (c, m) => {
    if (!c.sock.destroyed) c.sock.write(encodeLine(m));
  };
  const fail = (c, rid, code, message) => send(c, rid === void 0 ? { type: "error", code, message } : { type: "error", rid, code, message });
  const info = (s) => ({
    id: s.id,
    title: s.title,
    command: s.command,
    cwd: s.cwd,
    pid: s.exit ? null : s.pid,
    startedAt: s.startedAt,
    cols: s.screen.cols,
    rows: s.screen.rows,
    state: s.exit ? "exited" : "running",
    exit: s.exit,
    clients: s.viewers.size,
    actions: s.actions,
    status: s.exit ? null : s.status
  });
  const sendOutput = (c, s, att, data, seq) => {
    if (att.lagging) return;
    if (c.sock.writableLength > highWater) {
      att.lagging = true;
      log(`client ${c.app} fell behind on ${s.id}: output dropped until a fresh snapshot`);
      return;
    }
    send(c, { type: "output", session: s.id, data, seq });
  };
  const ringText = (s) => {
    if (s.ring.length > 1) s.ring = [s.ring.join("")];
    return s.ring[0] ?? "";
  };
  const onOutput = (s, data) => {
    s.themeTalk.push(data);
    s.screen.write(data);
    s.seq += data.length;
    s.ring.push(data);
    s.ringLen += data.length;
    while (s.ring.length > 1 && s.ringLen - (s.ring[0]?.length ?? 0) >= ringChars) s.ringLen -= s.ring.shift()?.length ?? 0;
    s.logStream?.write(data);
    for (const [c, att] of s.viewers) {
      if (att.pending) att.pending.push({ data, seq: s.seq });
      else sendOutput(c, s, att, data, s.seq);
    }
  };
  const toProgram = (s, data) => {
    s.screen.write("", () => {
      if (sessions.get(s.id) === s && !s.exit && s.hold) s.hold.write(data());
    });
  };
  const snapshotTo = (c, s, att, resync, lines, then) => {
    att.pending = [];
    const seq = s.seq;
    s.screen.write("", () => {
      if (s.viewers.get(c) !== att || sessions.get(s.id) !== s) return;
      const data = s.screen.serialize(lines);
      const queued = att.pending ?? [];
      att.pending = null;
      send(c, { type: "snapshot", session: s.id, info: info(s), data, seq, resync });
      for (const q of queued) sendOutput(c, s, att, q.data, q.seq);
      if (s.exit) send(c, { type: "exit", session: s.id, exit: s.exit });
      then?.();
    });
  };
  const audience = (s) => /* @__PURE__ */ new Set([...s.viewers.keys(), ...watchers]);
  const broadcastInfo = (s) => {
    for (const c of audience(s)) send(c, { type: "info", session: s.id, info: info(s) });
  };
  const setTheme = (next) => {
    const told = theme;
    theme = next;
    if (told && JSON.stringify(told) === JSON.stringify(next)) return;
    for (const s of sessions.values()) void s.themeTalk.themeChanged(told?.base !== next.base);
  };
  const newSession = (fields, cols, rows, hold, themeTalk) => {
    const s = {
      ...fields,
      screen: new Screen(cols, rows, scrollback),
      themeTalk: new TerminalThemeTalk(
        {
          write: (answer) => {
            if (!s.exit && s.hold) s.hold.write(answer);
          },
          frontGroup: () => s.pid === null ? Promise.resolve(null) : programInFront(s.pid),
          groupRuns
        },
        () => theme,
        themeTalk
      ),
      hold,
      lifeline: null,
      seq: 0,
      ring: [],
      ringLen: 0,
      viewers: /* @__PURE__ */ new Map(),
      lastCtrlC: 0,
      stopReason: null,
      killTimer: null,
      restoring: false,
      logStream: null,
      ending: null
    };
    s.screen.onAnswer((answer) => {
      if (!s.restoring && !s.exit && s.hold && !answeredByThemeTalk(answer)) s.hold.write(answer);
    });
    if (s.log && !s.exit) {
      mkdirSync(dirname(s.log), { recursive: true });
      s.logStream = createWriteStream(s.log, { flags: "a" });
      s.logStream.on("error", (err) => log(`log ${s.id}: ${err.message}`));
    }
    return s;
  };
  const classify = (s, code, signal, at) => {
    if (s.stopReason) return s.stopReason;
    if (s.lastCtrlC && at - s.lastCtrlC < CTRL_C_WINDOW_MS) return "stopped-by-you";
    return code === 0 && signal === null ? "exited" : "crashed";
  };
  const pruneExited = () => {
    const exited = [...sessions.values()].filter((x) => x.exit && x.viewers.size === 0);
    exited.sort((a, b) => (a.exit?.at ?? 0) - (b.exit?.at ?? 0));
    while (exited.length > exitedMax) {
      const old = exited.shift();
      if (!old) break;
      sessions.delete(old.id);
      old.screen.dispose();
      removeRecord(old.id);
    }
  };
  const exitOf = (s, code, signal) => {
    const at = Date.now();
    const sig = signal === null && code !== null && code > 128 && code < 160 ? signalName(code - 128) : signal;
    return { code, signal: sig, reason: classify(s, code, sig, at), at };
  };
  const finishExit = (s, code, signal) => {
    if (s.exit || s.ending) return;
    if (handingOff) {
      endedDuringHandoff.set(s, { code, signal });
      return;
    }
    const exit = exitOf(s, code, signal);
    s.ending = exit;
    s.themeTalk.end();
    if (s.killTimer) clearTimeout(s.killTimer);
    s.killTimer = null;
    s.hold?.close();
    s.hold = null;
    dropLifeline(s.id, s.lifeline);
    s.lifeline = null;
    const stream = s.logStream;
    s.logStream = null;
    const announce = () => {
      if (s.exit) return;
      s.ending = null;
      s.exit = exit;
      s.status = null;
      log(`session ${s.id} ended: ${exit.reason} (code ${exit.code}, signal ${exit.signal}); PTYs open: ${openPtyCount()}`);
      if (sessions.get(s.id) === s) writeRecord(s);
      for (const c of audience(s)) send(c, { type: "exit", session: s.id, exit });
      pruneExited();
    };
    if (!stream || stream.destroyed) return announce();
    const flushed = new Promise((resolve) => stream.end(() => resolve()));
    flushing.add(flushed);
    void flushed.then(() => {
      flushing.delete(flushed);
      announce();
    });
  };
  const spawnSession = (spec, previous) => {
    const id = spec.id ?? randomBytes(5).toString("hex");
    if (!existsSync(spec.cwd) || !statSync(spec.cwd).isDirectory()) throw new Error(`no such folder: ${spec.cwd}`);
    const cols = spec.cols ?? previous?.screen.cols ?? 80;
    const rows = spec.rows ?? previous?.screen.rows ?? 24;
    let program = spec.command !== void 0 ? [loginShell(env), "-l", "-c", spec.command] : [...spec.argv ?? []];
    if (spec.background) program = ["/usr/sbin/taskpolicy", "-b", ...program];
    rmSync(statusFile(id), { force: true });
    const lifeline = newLifeline(id);
    const spawnFrom = Date.now();
    let pty;
    try {
      pty = spawnPty("/bin/sh", ["-c", SHIM, "pomade-keeper", statusFile(id), lifeline === null ? "" : lifelineFile(id), ...program], {
        cols,
        rows,
        cwd: spec.cwd,
        env: sessionEnv(env, spec.env)
      });
    } catch (err) {
      dropLifeline(id, lifeline);
      throw err;
    }
    const spawnedWithin = [spawnFrom, Date.now()];
    const startedAt = Math.max(Date.now(), (previous?.startedAt ?? 0) + 1);
    const s = newSession(
      {
        id,
        title: spec.title,
        command: spec.command ?? (spec.argv ?? []).map(shellQuote).join(" "),
        cwd: spec.cwd,
        pid: pty.hold.pid,
        spawnedWithin,
        startedAt,
        actions: spec.actions ?? [],
        status: spec.status ?? null,
        exit: null,
        log: spec.log ?? null
      },
      cols,
      rows,
      pty.hold
    );
    s.lifeline = lifeline;
    pty.onData((d) => onOutput(s, d));
    pty.onExit((exitCode, sig) => {
      const fromShim = readStatus(id);
      finishExit(s, fromShim ?? (sig ? null : exitCode), fromShim === null && sig ? signalName(sig) : null);
    });
    log(`session ${id} started: pid ${pty.hold.pid}, ${s.command}`);
    return s;
  };
  const adoptSession = (rec) => {
    const pty = rec.fdIndex === null || rec.exit ? null : adoptPty(rec.fdIndex, rec.pid ?? 0);
    const s = newSession(
      {
        id: rec.id,
        title: rec.title,
        command: rec.command,
        cwd: rec.cwd,
        pid: rec.pid,
        spawnedWithin: rec.spawnedWithin ?? null,
        startedAt: rec.startedAt,
        actions: rec.actions,
        status: rec.exit ? null : rec.status ?? null,
        exit: rec.exit,
        log: rec.log
      },
      rec.cols,
      rec.rows,
      pty?.hold ?? null,
      rec.themeTalk
    );
    if (pty) s.lifeline = typeof rec.lifelineIndex === "number" ? adoptLifeline(rec.lifelineIndex) : null;
    else dropLifeline(rec.id, null);
    s.seq = rec.seq;
    s.ring = rec.ring ? [rec.ring] : [];
    s.ringLen = rec.ring.length;
    s.lastCtrlC = rec.lastCtrlC;
    s.stopReason = rec.stopReason;
    s.restoring = true;
    s.screen.write(rec.screen, () => {
      s.restoring = false;
    });
    if (pty) {
      pty.onData((d) => onOutput(s, d));
      pty.onEnd(() => {
        const started = Date.now();
        const poll = () => {
          const code = readStatus(s.id);
          if (code !== null || !isAlive(rec.pid ?? 0) || Date.now() - started > 3e3) {
            finishExit(s, code, null);
            return;
          }
          setTimeout(poll, 20);
        };
        poll();
      });
    }
    return s;
  };
  const attach = (c, m) => {
    const s = sessions.get(m.session);
    if (!s) return fail(c, m.rid, "unknown-session", `no session ${m.session}`);
    if (m.cols !== void 0 && m.rows !== void 0 && !s.exit) resize(c, s, m.cols, m.rows);
    const att = { pending: null, lagging: false };
    s.viewers.set(c, att);
    c.attached.set(s.id, att);
    const ring = ringText(s);
    const ringStart = s.seq - ring.length;
    if (m.since !== void 0 && m.since.startedAt === s.startedAt && m.since.seq >= ringStart && m.since.seq <= s.seq) {
      send(c, { type: "delta", session: s.id, info: info(s), data: ring.slice(m.since.seq - ringStart), seq: s.seq });
      if (s.exit) send(c, { type: "exit", session: s.id, exit: s.exit });
      send(c, { type: "result", rid: m.rid, value: {} });
      return;
    }
    snapshotTo(c, s, att, false, m.scrollback, () => send(c, { type: "result", rid: m.rid, value: {} }));
  };
  const detach = (c, id) => {
    sessions.get(id)?.viewers.delete(c);
    c.attached.delete(id);
  };
  const resize = (from, s, cols, rows) => {
    if (s.exit || s.screen.cols === cols && s.screen.rows === rows) return;
    s.hold?.resize(cols, rows);
    s.screen.resize(cols, rows);
    for (const c of s.viewers.keys()) if (c !== from) send(c, { type: "resized", session: s.id, cols, rows });
  };
  const stop = (c, m) => {
    const s = sessions.get(m.session);
    if (!s) return fail(c, m.rid, "unknown-session", `no session ${m.session}`);
    if (!s.exit && s.hold) {
      s.stopReason = c.role === "owner" ? m.reason ?? "stopped" : "stopped-by-you";
      const hold = s.hold;
      hold.kill("SIGTERM");
      if (s.killTimer) clearTimeout(s.killTimer);
      s.killTimer = setTimeout(() => {
        if (!s.exit) hold.kill("SIGKILL");
      }, m.graceMs ?? STOP_GRACE_MS);
    }
    send(c, { type: "result", rid: m.rid, value: {} });
  };
  const spawnRequest = (c, m) => {
    const previous = m.spec.id !== void 0 ? sessions.get(m.spec.id) : void 0;
    if (previous && !previous.exit) return fail(c, m.rid, "session-running", `session ${previous.id} is running`);
    let s;
    try {
      s = spawnSession(m.spec, previous);
    } catch (err) {
      return fail(c, m.rid, "spawn-failed", err.message);
    }
    if (previous) {
      for (const [viewer] of previous.viewers) {
        const att = { pending: null, lagging: false };
        s.viewers.set(viewer, att);
        viewer.attached.set(s.id, att);
        snapshotTo(viewer, s, att, false, void 0);
      }
      previous.screen.dispose();
    }
    sessions.set(s.id, s);
    writeRecord(s);
    send(c, { type: "result", rid: m.rid, value: info(s) });
    for (const w of watchers) if (!s.viewers.has(w)) send(w, { type: "info", session: s.id, info: info(s) });
  };
  const handle = (c, raw) => {
    const parsed = parseKeeperRequest(raw);
    if (!parsed.ok) {
      fail(c, parsed.rid, "bad-request", parsed.message);
      return;
    }
    const m = parsed.value;
    if (m.type === "hello") {
      if (m.protocol !== ATTACH_PROTOCOL) {
        send(c, { type: "reject", protocol: ATTACH_PROTOCOL, code: "version-mismatch", message: `this keeper speaks protocol ${ATTACH_PROTOCOL}` });
        c.sock.end();
        return;
      }
      if (m.client.role === "owner" && (m.client.app !== app || ownerKey !== null && m.client.key !== ownerKey)) {
        send(c, { type: "reject", protocol: ATTACH_PROTOCOL, code: "unauthorized", message: `not the owner of ${app}'s keeper` });
        c.sock.end();
        return;
      }
      c.app = m.client.app;
      c.role = m.client.role;
      send(c, { type: "welcome", protocol: ATTACH_PROTOCOL, app, keeper: { version, pid: process.pid } });
      return;
    }
    const rid = "rid" in m ? m.rid : void 0;
    if (c.role === null) return fail(c, rid, "bad-request", "say hello first");
    if (OWNER_ONLY.includes(m.type) && c.role !== "owner") return fail(c, rid, "not-owner", `only ${app} may ${m.type}`);
    switch (m.type) {
      case "list":
        return send(c, { type: "result", rid: m.rid, value: [...sessions.values()].map(info) });
      case "watch":
        watchers.add(c);
        return send(c, { type: "result", rid: m.rid, value: [...sessions.values()].map(info) });
      case "spawn":
        return spawnRequest(c, m);
      case "attach":
        return attach(c, m);
      case "detach":
        return detach(c, m.session);
      case "input": {
        const s = sessions.get(m.session);
        if (!s || s.exit || !s.hold) return;
        if (m.data.includes("")) s.lastCtrlC = Date.now();
        toProgram(s, () => m.data);
        return;
      }
      case "paste": {
        const s = sessions.get(m.session);
        if (!s || s.exit || !s.hold) return;
        const text = m.text.replace(/\r?\n/g, "\r");
        toProgram(s, () => s.screen.bracketedPaste ? `\x1B[200~${text.replace(/\x1b\[20[01]~/g, "")}\x1B[201~` : text);
        return;
      }
      case "resize": {
        const s = sessions.get(m.session);
        if (s) resize(c, s, m.cols, m.rows);
        return;
      }
      case "stop":
        return stop(c, m);
      case "update": {
        const s = sessions.get(m.session);
        if (!s) return fail(c, m.rid, "unknown-session", `no session ${m.session}`);
        if (m.title !== void 0) s.title = m.title;
        if (m.actions !== void 0) s.actions = m.actions;
        if (m.status !== void 0 && !s.exit) s.status = m.status;
        writeRecord(s);
        broadcastInfo(s);
        return send(c, { type: "result", rid: m.rid, value: info(s) });
      }
      case "forget": {
        const s = sessions.get(m.session);
        if (!s) return fail(c, m.rid, "unknown-session", `no session ${m.session}`);
        if (!s.exit) return fail(c, m.rid, "session-running", `session ${s.id} is running`);
        sessions.delete(s.id);
        for (const viewer of s.viewers.keys()) viewer.attached.delete(s.id);
        s.screen.dispose();
        removeRecord(s.id);
        return send(c, { type: "result", rid: m.rid, value: {} });
      }
      case "theme":
        setTheme(m.theme);
        return send(c, { type: "result", rid: m.rid, value: {} });
      case "upgrade":
        if (handingOff) return fail(c, m.rid, "upgrade-failed", "an update is already under way");
        send(c, { type: "result", rid: m.rid, value: {} });
        void handOff(m.entry, m.args ?? []);
        return;
    }
  };
  const onConnection = (sock) => {
    const c = { sock, app: "", role: null, attached: /* @__PURE__ */ new Map() };
    clients.add(c);
    const decoder = createLineDecoder();
    sock.setEncoding("utf8");
    const helloTimer = setTimeout(() => {
      if (c.role === null) sock.destroy();
    }, HELLO_TIMEOUT_MS);
    sock.on("data", (chunk) => {
      let messages;
      try {
        messages = decoder.push(chunk);
      } catch {
        sock.destroy();
        return;
      }
      for (const m of messages) handle(c, m);
    });
    sock.on("drain", () => {
      for (const [id, att] of c.attached) {
        const s = sessions.get(id);
        if (s && att.lagging && sock.writableLength <= highWater) {
          att.lagging = false;
          snapshotTo(c, s, att, true, void 0);
        }
      }
    });
    sock.on("error", () => sock.destroy());
    sock.on("close", () => {
      clearTimeout(helloTimer);
      clients.delete(c);
      watchers.delete(c);
      for (const id of c.attached.keys()) sessions.get(id)?.viewers.delete(c);
      c.attached.clear();
    });
  };
  const listen = () => new Promise((resolve, reject) => {
    const srv = createServer(onConnection);
    srv.once("error", reject);
    srv.listen(socketPath, () => {
      srv.off("error", reject);
      try {
        chmodSync(socketPath, 384);
      } catch {
      }
      server = srv;
      resolve();
    });
  });
  const handOff = async (entry, args) => {
    handingOff = true;
    log(`update: handing sessions to ${entry}`);
    server?.close();
    server = null;
    rmSync(socketPath, { force: true });
    const live = [...sessions.values()].filter((s) => !s.exit && s.hold);
    for (const s of live) s.hold?.freeze((d) => onOutput(s, d));
    await Promise.all([...sessions.values()].map((s) => s.screen.settled()));
    await Promise.all([
      ...live.map((s) => new Promise((resolve) => s.logStream ? s.logStream.end(() => resolve()) : resolve())),
      ...flushing
    ]);
    const themeTalks = new Map(await Promise.all(live.map(async (s) => [s, await s.themeTalk.state()])));
    const fds = [];
    const recs = [...sessions.values()].map((s) => {
      const ended = endedDuringHandoff.get(s);
      const held = !s.exit && !ended && s.hold ? s.hold : null;
      const inherit = (fd) => 2 + fds.push(fd);
      return {
        id: s.id,
        title: s.title,
        command: s.command,
        cwd: s.cwd,
        pid: s.pid,
        spawnedWithin: s.spawnedWithin,
        startedAt: s.startedAt,
        cols: s.screen.cols,
        rows: s.screen.rows,
        actions: s.actions,
        status: s.status,
        exit: s.exit ?? s.ending ?? (ended ? exitOf(s, ended.code, ended.signal) : null),
        seq: s.seq,
        ring: ringText(s),
        screen: s.screen.serialize(),
        lastCtrlC: s.lastCtrlC,
        stopReason: s.stopReason,
        log: s.log,
        fdIndex: held ? inherit(held.fd) : null,
        lifelineIndex: held && s.lifeline !== null ? inherit(s.lifeline) : null,
        ...held ? { themeTalk: themeTalks.get(s) } : {}
      };
    });
    const file = join(stateDir, `handoff-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify({ from: process.pid, sessions: recs, ...theme ? { theme } : {} }));
    for (const c of clients) {
      send(c, { type: "keeper-restarting", reconnectAfterMs: 100 });
      c.sock.end();
    }
    const out = join(stateDir, "keeper.out");
    const outFd = await new Promise((resolve) => {
      const ws = createWriteStream(out, { flags: "a" });
      ws.on("open", (fd) => resolve(fd));
      ws.on("error", () => resolve(-1));
    });
    const stdio = ["ignore", outFd >= 0 ? outFd : "ignore", outFd >= 0 ? outFd : "ignore", ...fds];
    const childEnv = { ...env, [HANDOFF_ENV]: file };
    const child = spawn(process.execPath, [entry, ...args], { detached: true, stdio, env: childEnv });
    child.on("error", () => void 0);
    const successor = { exited: false };
    child.on("exit", () => {
      successor.exited = true;
    });
    const deadline = Date.now() + HANDOFF_READY_MS;
    let ready = false;
    while (!successor.exited && Date.now() < deadline) {
      if (existsSync(socketPath) && await answers(socketPath)) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    if (ready) {
      log(`update: pid ${child.pid} took ${recs.filter((r) => r.fdIndex !== null).length} sessions; exiting`);
      for (const s of sessions.values()) {
        s.hold?.close();
        if (s.lifeline !== null) releaseLifeline(s.lifeline);
        s.lifeline = null;
      }
      child.unref();
      exitProcess(0);
      return;
    }
    log(`update failed: ${successor.exited ? "the new keeper exited" : "no answer in time"}; resuming`);
    try {
      if (child.pid !== void 0 && !successor.exited) process.kill(child.pid, "SIGKILL");
    } catch {
    }
    rmSync(file, { force: true });
    rmSync(socketPath, { force: true });
    for (const s of live) {
      if (s.log && !s.exit) {
        s.logStream = createWriteStream(s.log, { flags: "a" });
        s.logStream.on("error", (err) => log(`log ${s.id}: ${err.message}`));
      }
      s.hold?.thaw();
    }
    handingOff = false;
    for (const [s, e] of endedDuringHandoff) finishExit(s, e.code, e.signal);
    endedDuringHandoff.clear();
    await listen();
    claimStateDir();
  };
  if (adopting && handoffFile) {
    const h = JSON.parse(readFileSync(handoffFile, "utf8"));
    const told = checkTerminalTheme(h.theme);
    if (told.ok) theme = told.value;
    for (const rec of h.sessions) sessions.set(rec.id, adoptSession(rec));
    rmSync(handoffFile, { force: true });
    log(`adopted ${h.sessions.length} sessions from pid ${h.from}`);
  } else {
    for (const name of readdirSync(join(stateDir, "lifelines"))) rmSync(lifelineFile(name), { force: true });
    const lost = [];
    for (const name of readdirSync(join(stateDir, "sessions"))) {
      if (!name.endsWith(".json")) continue;
      let rec;
      try {
        rec = JSON.parse(readFileSync(join(stateDir, "sessions", name), "utf8"));
      } catch {
        rmSync(join(stateDir, "sessions", name), { force: true });
        continue;
      }
      if (basename(name, ".json") !== rec.id) continue;
      if (rec.exit) sessions.set(rec.id, newSession({ ...rec, spawnedWithin: rec.spawnedWithin ?? null, status: null, log: null }, 80, 24, null));
      else lost.push(rec);
    }
    const stamps = processStamps(lost.flatMap((r) => r.pid ? [r.pid] : []));
    for (const rec of lost) {
      const killed = rec.pid !== null && stamps.has(rec.pid) && killLeftover(rec, stamps.get(rec.pid));
      const s = newSession({ ...rec, spawnedWithin: rec.spawnedWithin ?? null, status: null, log: null }, 80, 24, null);
      s.exit = { code: readStatus(rec.id), signal: killed ? "SIGKILL" : null, reason: "lost-in-keeper-crash", at: Date.now() };
      writeRecord(s);
      log(`session ${rec.id} was lost when the previous keeper ended`);
      if (killed) log(`session ${rec.id}: killed the process group ${rec.pid} it left running`);
      else if (rec.pid !== null && stamps.has(rec.pid)) log(`session ${rec.id}: pid ${rec.pid} runs but is not provably its process; left alone`);
      sessions.set(s.id, s);
    }
    pruneExited();
  }
  await listen();
  claimStateDir();
  log(`keeper for ${app} listening on ${socketPath} (version ${version})`);
  return {
    socketPath,
    stateDir,
    sessions: () => [...sessions.values()].map(info),
    async close() {
      const srv = server;
      server = null;
      for (const c of clients) c.sock.destroy();
      await new Promise((resolve) => srv ? srv.close(() => resolve()) : resolve());
      rmSync(socketPath, { force: true });
      for (const s of sessions.values()) {
        if (!s.exit && s.hold) s.hold.kill("SIGKILL");
        if (s.lifeline !== null) dropLifeline(s.id, s.lifeline);
        s.lifeline = null;
        s.screen.dispose();
      }
      if (readKeeperFile(keeperFile)?.pid === process.pid) rmSync(keeperFile, { force: true });
    }
  };
}
await runKeeper({ version: "1" });
