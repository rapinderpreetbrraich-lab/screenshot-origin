import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import { builtFrom } from "../dist/git.js";
import type { Result } from "../dist/report.js";
import { busyPage, commit, git, open, repo, run, scriptFor, temporaryFolder } from "./fixture.js";

/** A screenshot of an app that was built from a commit. */
let picture: (commit: string) => Promise<string>;

beforeAll(() => {
  picture = async (sha) => {
    const page = await open({ viewport: { width: 800, height: 600 } });
    await busyPage(page);
    await page.addScriptTag({ content: await scriptFor({ commit: sha }) });
    const file = path.join(temporaryFolder(), "bug.png");
    writeFileSync(file, await page.screenshot());
    await page.context().close();
    return file;
  };
});

test("F9: message, date, link and distance from main", async () => {
  const dir = repo();
  git(dir, "remote", "add", "origin", "https://user:secret@github.com/acme/shop.git");
  const fix = commit(dir, "Fix invoice total");
  const day = git(dir, "log", "-1", "--format=%cs");
  for (const message of ["Two", "Three"]) commit(dir, message);
  const file = await picture(fix);
  const { code, stdout } = await run(["read", file], { cwd: dir });
  const date = new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  expect(stdout).toBe(`Commit   ${fix.slice(0, 10)}   (${date}, "Fix invoice total")
Page     /orders/:id
Window   800 x 600
Open     https://github.com/acme/shop/tree/${fix.slice(0, 10)}

This commit is 2 behind main
`);
  expect(code).toBe(0);
  const [result] = JSON.parse((await run(["read", file, "--dir", dir, "-f", "json"])).stdout) as [Result];
  expect(result.git).toEqual({ known: { subject: "Fix invoice total", date: day }, url: `https://github.com/acme/shop/tree/${fix.slice(0, 10)}`, main: { name: "main", behind: 2, ahead: 0 } });
});

test("a commit of another branch, the newest one, and an unknown one", async () => {
  const dir = repo();
  git(dir, "checkout", "--quiet", "-b", "topic");
  const topic = commit(dir, "Topic");
  git(dir, "checkout", "--quiet", "main");
  const newest = commit(dir, "Newest");
  const texts = await Promise.all([topic, newest, "0123456789"].map(async (sha) => (await run(["read", await picture(sha)], { cwd: dir })).stdout));
  expect(texts[0]).toContain("This commit is not in main. It has 1 of its own and is 1 behind");
  expect(texts[1]).toContain("This is the newest commit of main");
  expect(texts[2]).toContain("This commit is not in the local copy. Try `git fetch`");
});

test("the distance is left out when the copy has only a part of the history", async () => {
  const dir = repo();
  const sha = commit(dir, "Two");
  const copy = path.join(temporaryFolder(), "copy");
  git(dir, "clone", "--quiet", "--depth", "1", `file://${dir.replaceAll("\\", "/")}`, copy);
  const { stdout } = await run(["read", await picture(sha)], { cwd: copy });
  expect(stdout).toContain('"Two"');
  expect(stdout).not.toMatch(/behind|newest/);
});

test("outside a repo, only what the picture says", async () => {
  const { code, stdout } = await run(["read", await picture("a1b2c3d4e5")], { cwd: temporaryFolder() });
  expect([code, stdout]).toEqual([0, "Commit   a1b2c3d4e5\nPage     /orders/:id\nWindow   800 x 600\n"]);
});

test("the commit of a build", async () => {
  const dir = repo();
  const sha = git(dir, "rev-parse", "HEAD").slice(0, 10);
  expect(await builtFrom(dir, {})).toBe(sha);
  writeFileSync(path.join(dir, "new.txt"), "new");
  expect(await builtFrom(dir, {})).toBe(`${sha}+`);
  expect(await builtFrom(dir, { CI: "true" })).toBe(sha);
  writeFileSync(path.join(dir, "a.txt"), "changed");
  expect(await builtFrom(dir, { CI: "true" })).toBe(`${sha}+`);
});

test("a build without a Git folder asks the host", async () => {
  const dir = temporaryFolder();
  expect(await builtFrom(dir, {})).toBe("");
  expect(await builtFrom(dir, { VERCEL_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567" })).toBe("0123456789");
  expect(await builtFrom(dir, { COMMIT_REF: "main" })).toBe("");
  // Repos with SHA-256 have commits of 64 characters.
  expect(await builtFrom(dir, { VERCEL_GIT_COMMIT_SHA: "0123456789abcdef".repeat(4) })).toBe("0123456789");
  expect(await builtFrom(dir, { VERCEL_GIT_COMMIT_SHA: `${"0123456789abcdef".repeat(4)}0` })).toBe("");
});

test.each([
  "CIRCLE_SHA1",
  "BUILDKITE_COMMIT",
  "TRAVIS_COMMIT",
  "DRONE_COMMIT_SHA",
])("a build without Git reads the %s commit", async (name) => {
  const dir = temporaryFolder();
  expect(await builtFrom(dir, { [name]: "0123456789abcdef0123456789abcdef01234567" })).toBe("0123456789");
});

test("a pull request in GitHub Actions shows the pushed commit, not the temporary merge", async () => {
  const dir = repo();
  git(dir, "checkout", "--quiet", "-b", "topic");
  const pushed = commit(dir, "Topic");
  git(dir, "checkout", "--quiet", "main");
  git(dir, "merge", "--quiet", "--no-ff", "-m", "Merge", "topic");
  const event = path.join(temporaryFolder(), "event.json");
  writeFileSync(event, JSON.stringify({ pull_request: { head: { sha: pushed } } }));
  const env = { CI: "true", GITHUB_EVENT_NAME: "pull_request", GITHUB_SHA: git(dir, "rev-parse", "HEAD"), GITHUB_EVENT_PATH: event };
  expect(await builtFrom(dir, env)).toBe(pushed.slice(0, 10));
  expect(await builtFrom(dir, { ...env, GITHUB_EVENT_NAME: "push" })).toBe(env.GITHUB_SHA.slice(0, 10));
});

test("the script and page commands", async () => {
  const dir = repo();
  const out = temporaryFolder();
  mkdirSync(path.join(out, "public"));
  const at = (name: string): string => path.join(out, name);
  const made = await run(["script", "--out", at("public/origin.js"), "--corner", "top-left", "--page", "/customers/:name", "--mode", "preview"], { cwd: dir });
  expect(made).toEqual({ code: 0, stdout: "", stderr: "" });
  const script = readFileSync(at("public/origin.js"), "utf8");
  expect(script).toContain(git(dir, "rev-parse", "HEAD").slice(0, 10));
  expect(script).toContain('"corners":["top-left"]');
  expect(script.length).toBeLessThan(15_000);

  const production = await run(["script", "--out", at("public/origin.js")], { cwd: dir, env: { NODE_ENV: "production" } });
  expect([production.code, production.stderr]).toEqual([0, "Production build: the script is empty.\n"]);
  expect(readFileSync(at("public/origin.js"), "utf8")).toBe("");

  expect((await run(["page", "-o", at("reader.html")])).code).toBe(0);
  expect(readFileSync(at("reader.html"), "utf8")).toContain("Content-Security-Policy");
});

test("the script command warns when nobody says whether this is a production build", async () => {
  const cwd = repo();
  const said = async (args: string[], env: Record<string, string> = {}): Promise<string> => (await run(["script", "--out", path.join(cwd, "origin.js"), ...args], { cwd, env })).stderr;
  const [forgotten, ...clear] = await Promise.all([
    said([]),
    said(["--mode", "staging"]),
    said([], { NODE_ENV: "development" }),
    said([], { VERCEL_ENV: "preview" }),
    said(["--show", "always"]),
    said(["--show", "key"]),
  ]);
  expect(forgotten).toMatch(/^No mode is given, so this script shows the code\..*"--mode production"/);
  expect(clear).toEqual(["", "", "", "", ""]);
});

test("wrong use ends with 2", async () => {
  const wrong = [[], ["read"], ["read", "missing.png"], ["paint"], ["script", "extra"], ["script", "--corner", "middle"], ["read", "--unknown"], ["read", "a.png", "-f", "xml"]];
  const codes = await Promise.all(wrong.map(async (args) => [args.join(" "), (await run(args)).code]));
  expect(codes).toEqual(wrong.map((args) => [args.join(" "), 2]));
  expect((await run(["--help"])).code).toBe(0);
  expect((await run(["--version"])).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
});
