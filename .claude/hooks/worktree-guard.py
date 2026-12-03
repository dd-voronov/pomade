#!/usr/bin/env python3
"""PreToolUse hook (Bash, Agent): no worktree off a repo nested inside this one; worktrees by hand.

- `git worktree add` is refused when it targets a repo nested inside this repo's folder (the private
  repo), by `git -C <path>` or the current folder. This repo and every repo outside its folder (the
  family's other repos) pass.
- `git worktree add` is refused when the new worktree's folder is inside this repo's folder: a worker's
  worktree goes in `Projects/<repo>-wt/<name>/`, beside the repo.
- A sub-agent started with the built-in worktree option is refused: workers get a worktree made by
  hand, so they can write the files their brief names outside it.

This repo is the folder above `.claude/`. Exit 2 blocks the call and hands the message on stderr
back to the agent.
"""
import json
import os
import re
import shlex
import subprocess
import sys

OPS = set(";&|()")
PROJECT = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
WT = PROJECT + "-wt"
HOW = f"`git -C {PROJECT} worktree add {WT}/<name> …`"
VALUED = {"-b", "-B", "--reason"}


def toplevel(path):
    r = subprocess.run(["git", "-C", path, "rev-parse", "--show-toplevel"],
                       capture_output=True, text=True)
    return os.path.realpath(r.stdout.strip()) if r.returncode == 0 else None


def segments(command):
    """Split a command line into simple commands at ; & | ( ) and newlines, quotes respected."""
    lex = shlex.shlex(command.replace("\n", ";"), posix=True, punctuation_chars=";&|()")
    lex.whitespace_split = True
    seg = []
    for tok in lex:
        if set(tok) <= OPS:
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def worktree_path(args):
    """The new worktree's folder: the first argument after `add` that is not an option or its value."""
    skip = False
    for tok in args:
        if skip:
            skip = False
        elif tok in VALUED:
            skip = True
        elif not tok.startswith("-"):
            return tok
    return None


def refuse(message):
    print(f"Refused: {message}", file=sys.stderr)
    return 2


def check_bash(command, here):
    if not re.search(r"\bworktree\b", command):
        return 0
    try:
        segs = list(segments(command))
    except ValueError:
        return 0
    for seg in segs:
        if seg[0] in ("cd", "pushd") and len(seg) > 1:
            here = os.path.realpath(os.path.join(here, os.path.expanduser(seg[1])))
            continue
        if seg[0] != "git" or "worktree" not in seg:
            continue
        i = seg.index("worktree")
        if i + 1 >= len(seg) or seg[i + 1] != "add":
            continue
        repo_dir = here
        for j, tok in enumerate(seg[:i]):
            if tok == "-C" and j + 1 < i:
                repo_dir = os.path.realpath(os.path.join(repo_dir, os.path.expanduser(seg[j + 1])))
        repo = toplevel(repo_dir)
        if repo and repo != PROJECT and repo.startswith(PROJECT + os.sep):
            return refuse(f"this `git worktree add` targets {repo}, a repo nested inside this "
                          f"project's repo {PROJECT}. Make a worker's worktree off this repo: {HOW}.")
        path = worktree_path(seg[i + 2:])
        if path:
            target = os.path.realpath(os.path.join(repo_dir, os.path.expanduser(path)))
            if target == PROJECT or target.startswith(PROJECT + os.sep):
                return refuse(f"this `git worktree add` puts the worktree at {target}, inside this "
                              f"project's repo folder. Worktrees go beside the repo: {HOW}.")
    return 0


def main():
    data = json.load(sys.stdin)
    tool = data.get("tool_name", "")
    tool_input = data.get("tool_input", {})
    if tool in ("Agent", "Task"):
        if tool_input.get("isolation") == "worktree":
            return refuse(f"no built-in worktree option in this project. Create the worker's worktree "
                          f"by hand off this repo — {HOW} — and name its path in the brief.")
        return 0
    if tool == "Bash":
        return check_bash(tool_input.get("command", ""), data.get("cwd") or os.getcwd())
    return 0


if __name__ == "__main__":
    sys.exit(main())
