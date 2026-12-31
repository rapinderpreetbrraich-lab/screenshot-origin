import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { COMMIT_LENGTH } from "./format.js";

const execute = promisify(execFile);

type Env = Record<string, string | undefined>;

/** Undefined when Git fails or says nothing. Without a lock, it never gets in the way of other Git commands. */
async function git(dir: string, ...args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execute("git", args, { cwd: dir, maxBuffer: 1 << 28, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** Where hosts write the commit, for builds without a Git folder. */
// Providers expose the commit under different names when the build has no `.git` folder.
// Keep the order stable so a user-supplied platform-specific value wins over a generic one.
const HOSTS = [
  "VERCEL_GIT_COMMIT_SHA",
  "COMMIT_REF",
  "CF_PAGES_COMMIT_SHA",
  "RENDER_GIT_COMMIT",
  "GITHUB_SHA",
  "CI_COMMIT_SHA",
  "CIRCLE_SHA1",
  "BUILDKITE_COMMIT",
  "TRAVIS_COMMIT",
  "DRONE_COMMIT_SHA",
];

/** Up to 40 characters, or 64 in repos that use SHA-256. */
export const isCommit = (text: string | undefined): text is string => /^[0-9a-f]{7,64}$/.test(text ?? "");

/** The commit of a build, with a `+` for uncommitted changes. Empty when it is not known. */
export async function builtFrom(dir: string, env: Env): Promise<string> {
  const head = await git(dir, "rev-parse", "HEAD");
  if (!head) return (HOSTS.map((name) => env[name]).find(isCommit) ?? "").slice(0, COMMIT_LENGTH);
  // On a CI server, new files are downloads and reports rather than code.
  const changes = await git(dir, "status", "--porcelain", `--untracked-files=${env.CI ? "no" : "normal"}`);
  return `${((await pullRequestCommit(head, env)) ?? head).slice(0, COMMIT_LENGTH)}${changes ? "+" : ""}`;
}

/** For a pull request, GitHub Actions builds a temporary merge that nobody can look up later. This is the commit that was pushed. */
async function pullRequestCommit(head: string, env: Env): Promise<string | undefined> {
  if (env.GITHUB_EVENT_NAME !== "pull_request" || env.GITHUB_SHA !== head || !env.GITHUB_EVENT_PATH) return undefined;
  try {
    const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8")) as { pull_request?: { head?: { sha?: string } } };
    const pushed = event.pull_request?.head?.sha;
    return isCommit(pushed) ? pushed : undefined;
  } catch {
    return undefined;
  }
}

/** What a local copy of the repo knows about a commit. */
export interface Details {
  /** Null when the local copy does not have the commit. */
  known: {
    subject: string;
    /** Such as `2026-12-24`. */
    date: string;
  } | null;
  /** The page of the commit on GitHub, GitLab or Bitbucket. */
  url: string | null;
  /** Null when there is no main branch, or when the copy has only a part of the history. */
  main: { name: string; behind: number; ahead: number } | null;
}

/** Null outside a Git repo. */
export async function detailsOf(dir: string, commit: string): Promise<Details | null> {
  if (!(await git(dir, "rev-parse", "--git-dir"))) return null;
  const [text, remote, main, shallow] = await Promise.all([
    git(dir, "log", "-1", "--format=%cs%n%s", `${commit}^{commit}`, "--"),
    git(dir, "remote", "get-url", "origin"),
    mainBranch(dir),
    git(dir, "rev-parse", "--is-shallow-repository"),
  ]);
  const [date, subject = ""] = text?.split("\n") ?? [];
  const counts = date && main && shallow === "false" ? await git(dir, "rev-list", "--left-right", "--count", `${commit}...${main}`) : undefined;
  const [ahead, behind] = counts?.split(/\s+/).map(Number) ?? [];
  return {
    known: date ? { date, subject: subject.replace(/\p{C}/gu, "") } : null,
    url: remote ? urlOf(remote, commit) : null,
    main: ahead === undefined || behind === undefined ? null : { name: main!, behind, ahead },
  };
}

async function mainBranch(dir: string): Promise<string | undefined> {
  const names = [await git(dir, "rev-parse", "--abbrev-ref", "origin/HEAD"), "origin/main", "origin/master", "main", "master"];
  for (const name of names) {
    if (name && (await git(dir, "rev-parse", "--verify", "--quiet", `${name}^{commit}`))) return name;
  }
  return undefined;
}

/** From `git@github.com:acme/shop.git` or an https address, without a password that may be in it. */
export function urlOf(remote: string, commit: string): string | null {
  const [, host, path] = /^(?:\w+:\/\/)?(?:[^@/]*@)?([\w.-]+)(?::\d+(?=\/))?[:/]+(.+?)(?:\.git)?\/?$/.exec(remote) ?? [];
  if (!host || !path) return null;
  const folder = host === "github.com" ? "tree" : /^gitlab\./.test(host) ? "-/tree" : host === "bitbucket.org" ? "src" : undefined;
  return folder ? `https://${host}/${path}/${folder}/${commit}` : null;
}
