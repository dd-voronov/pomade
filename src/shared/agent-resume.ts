// The resume session id in an agent's launch command line, read by the renderer (the tab's bind state)
// and by main (the session watcher claims the id at launch). Two shapes, as Pomade builds them
// (`buildAgentCommand`) and as a person types them:
//   `<cmd> [flags] resume <id>` — codex; a mode's flags come before the subcommand, each flag with at
//                                 most one value (`-c x=y`, a shell-quoted `'a b'` included);
//   `… --resume <id> …`         — every other provider.
// Only flags and their values may stand between the command and codex's `resume`, so a prompt that
// holds the word is not read as a resume.

const VALUE = String.raw`(?:'(?:[^']|'\\'')*'|[^\s'-]\S*)`
const RESUME_RE = new RegExp(String.raw`(?:^\S+(?:\s+-\S+(?:\s+${VALUE})?)*?\s+resume|--resume)\s+(\S+)`)

/** The session id a launch command resumes, if it names one. */
export function parseResumeId(command: string): string | undefined {
  return RESUME_RE.exec(command)?.[1]
}
