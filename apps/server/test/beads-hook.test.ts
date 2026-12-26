/**
 * The tracker's pre-commit hook (.beads/hooks/pre-commit) in a linked worktree. `core.hooksPath`
 * names the main checkout's hooks, so a commit made in a worker's worktree ran bd there, and bd
 * wrote its export into the main checkout. The hook now does nothing outside the main checkout.
 *
 * bd here is a stand-in on the PATH that writes down where it was run from.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const hook = path.resolve(import.meta.dirname, "../../../.beads/hooks/pre-commit");

let dir: string;
let calls: string;
let env: NodeJS.ProcessEnv;

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }).toString();

function commit(cwd: string, name: string) {
  fs.writeFileSync(path.join(cwd, name), "a line\n");
  git(cwd, "add", name);
  git(cwd, "commit", "-m", `Add ${name}`);
}

const ran = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : []);

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outpost-hook-")));
  calls = path.join(dir, "bd-calls");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "bd"), `#!/bin/sh\necho "$PWD: $*" >> "${calls}"\n`, { mode: 0o755 });
  const hooks = path.join(dir, "main/.beads/hooks");
  fs.mkdirSync(hooks, { recursive: true });
  fs.copyFileSync(hook, path.join(hooks, "pre-commit"));
  fs.chmodSync(path.join(hooks, "pre-commit"), 0o755);
  env = {
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "A person",
    GIT_AUTHOR_EMAIL: "person@example.org",
    GIT_COMMITTER_NAME: "A person",
    GIT_COMMITTER_EMAIL: "person@example.org",
  };
  const main = path.join(dir, "main");
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "core.hooksPath", hooks);
  git(main, "config", "commit.gpgsign", "false");
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the tracker's pre-commit hook", () => {
  it("runs bd for a commit in the main checkout", () => {
    const main = path.join(dir, "main");
    commit(main, "one.txt");
    expect(ran()).toEqual([`${main}: hooks run pre-commit`]);
  });

  it("leaves bd alone for a commit in a linked worktree", () => {
    const main = path.join(dir, "main");
    commit(main, "one.txt");
    fs.rmSync(calls);
    const worker = path.join(dir, "worker");
    git(main, "worktree", "add", "-q", "-b", "work", worker);
    commit(worker, "two.txt");
    expect(git(worker, "log", "--format=%s", "-1").trim()).toBe("Add two.txt");
    expect(ran()).toEqual([]);
    // And the main checkout's own commits still reach it afterwards.
    commit(main, "three.txt");
    expect(ran()).toEqual([`${main}: hooks run pre-commit`]);
  });
});
