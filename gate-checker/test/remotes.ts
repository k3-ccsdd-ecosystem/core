// 入力記録の固定先を、試験の中で作るローカルの git リポジトリにする（ネットワークに依存しない）。
// 取得元の URL の先頭（GIT_BASE_ENV）を、作ったリポジトリを置いたディレクトリに差し替える。

import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_BASE_ENV } from "../src/git.ts";
import { copyFixture, FIXTURES_DIR, write } from "./helpers.ts";

/** フィクスチャの入力記録に書いた仮のコミット（試験の中で作ったコミットに置き換える） */
export const MARKERS = {
  spec: "1".repeat(40),
  fe: "3".repeat(40),
  be: "4".repeat(40),
  /** fe の GATE-6 の時点（段階 7 の入力記録が固定する） */
  fe6: "6".repeat(40),
} as const;

export const REPOS = {
  spec: "example-org/todo-spec",
  fe: "example-org/todo-fe",
  be: "example-org/todo-be",
} as const;

export interface Remotes {
  /** 取得元の URL の先頭 */
  base: string;
  /** 各リポジトリの main のコミット */
  spec: string;
  fe: string;
  be: string;
  /** fe の GATE-6 の時点のコミット（main の子。ブランチ gate-6 に置き、main は進めない） */
  fe6: string;
  /** 4 つのコミットを取得済みの .git（製品リポジトリの試験で複製して、取得を省く） */
  seed: string;
}

const GIT_ENV = {
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_AUTHOR_DATE: "2026-11-30T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-11-30T00:00:00Z",
};
const GIT_CONFIG = [
  "-c",
  "core.autocrlf=false",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "core.hooksPath=.git/no-hooks",
];

export function gitIn(dir: string, args: string[]): string {
  return execFileSync("git", ["-C", dir, ...GIT_CONFIG, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...GIT_ENV },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** ディレクトリを git リポジトリにする（main） */
export function gitInit(dir: string): void {
  gitIn(dir, ["init", "-q", "-b", "main"]);
}

/** すべてを追加してコミットし、コミットを返す */
export function commitAll(dir: string, message: string): string {
  gitIn(dir, ["add", "-A"]);
  gitIn(dir, ["commit", "-q", "--allow-empty", "-m", message]);
  return gitIn(dir, ["rev-parse", "HEAD"]);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === ".git") return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** ディレクトリの下のテキストの仮のコミットを置き換える */
export function substitute(dir: string, commits: Partial<Record<keyof typeof MARKERS, string>>) {
  for (const file of walk(dir)) {
    if (!/\.(md|json|ya?ml|ts)$/.test(file)) continue;
    let text = readFileSync(file, "utf8");
    const before = text;
    for (const [k, v] of Object.entries(commits)) {
      if (v) text = text.replaceAll(MARKERS[k as keyof typeof MARKERS], v);
    }
    if (text !== before) writeFileSync(file, text, "utf8");
  }
}

const createdBases: string[] = [];

/** spec（todo-pass）、fe（GATE-3 の時点の todo-fe-pass）、be（todo-be-pass）の固定先を作る */
export function createRemotes(): Remotes {
  const base = mkdtempSync(join(tmpdir(), "gate-check-remotes-"));
  createdBases.push(base);
  const repo = (name: string) =>
    join(base, ...name.split("/").slice(0, 1), `${name.split("/")[1]}.git`);

  const specDir = repo(REPOS.spec);
  cpSync(join(FIXTURES_DIR, "todo-pass"), specDir, { recursive: true });
  gitInit(specDir);
  const spec = commitAll(specDir, "spec: GATE-2");

  const feDir = repo(REPOS.fe);
  cpSync(join(FIXTURES_DIR, "todo-fe-pass"), feDir, {
    recursive: true,
    filter: (src) => !/[\\/](06-integration|gate-6\.md)$/.test(src),
  });
  substitute(feDir, { spec });
  gitInit(feDir);
  const fe = commitAll(feDir, "fe: GATE-3");

  const beDir = repo(REPOS.be);
  cpSync(join(FIXTURES_DIR, "todo-be-pass"), beDir, { recursive: true });
  substitute(beDir, { spec, fe });
  gitInit(beDir);
  const be = commitAll(beDir, "be: GATE-5");

  // fe の GATE-6 の時点: 段階 6 の成果物と判定記録を足したコミット
  gitIn(feDir, ["checkout", "-q", "-b", "gate-6"]);
  cpSync(join(FIXTURES_DIR, "todo-fe-pass"), feDir, { recursive: true });
  substitute(feDir, { spec, be });
  const fe6 = commitAll(feDir, "fe: GATE-6");
  gitIn(feDir, ["checkout", "-q", "main"]);

  const seed = join(base, "seed");
  mkdirSync(seed);
  gitInit(seed);
  for (const [name, commit] of [
    [REPOS.spec, spec],
    [REPOS.fe, fe],
    [REPOS.fe, fe6],
    [REPOS.be, be],
  ] as const) {
    gitIn(seed, ["fetch", "-q", "--no-tags", repo(name), commit]);
  }
  return { base: `${base.replace(/\\/g, "/")}/`, spec, fe, be, fe6, seed: join(seed, ".git") };
}

/** 固定先のリポジトリのディレクトリ */
export const remoteDir = (remotes: Remotes, name: string) =>
  join(remotes.base, ...name.split("/").slice(0, 1), `${name.split("/")[1]}.git`);

export function removeRemotes(): void {
  for (const dir of createdBases.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** 取得元の URL の先頭を差し替える。戻すときは返り値を呼ぶ */
export function useRemotes(remotes: Remotes): () => void {
  const prev = process.env[GIT_BASE_ENV];
  process.env[GIT_BASE_ENV] = remotes.base;
  return () => {
    if (prev === undefined) delete process.env[GIT_BASE_ENV];
    else process.env[GIT_BASE_ENV] = prev;
  };
}

/**
 * フィクスチャを一時ディレクトリにコピーし、仮のコミットを置き換えて git リポジトリにする（コミットはしない）。
 * fetched なら固定先のコミットを取得済みの .git を複製する（取得そのものの試験では false）
 */
export function productRoot(fixture: string, remotes: Remotes, fetched = true): string {
  const dir = copyFixture(fixture);
  substitute(dir, { spec: remotes.spec, fe: remotes.fe, be: remotes.be, fe6: remotes.fe6 });
  if (fetched) cpSync(remotes.seed, join(dir, ".git"), { recursive: true });
  else gitInit(dir);
  return dir;
}

/** 固定先のリポジトリでファイルを変えてコミットする（main を進める） */
export function advanceRemote(remotes: Remotes, name: string, file: string, text: string): string {
  const dir = remoteDir(remotes, name);
  write(dir, file, text);
  return commitAll(dir, `change ${file}`);
}

let variants = 0;

/** 固定先のリポジトリに、main を進めずに別のコミットを作る（ファイルごとに内容を変える関数） */
export function variantCommit(
  remotes: Remotes,
  name: string,
  changes: Record<string, (text: string) => string>,
): string {
  const dir = remoteDir(remotes, name);
  const branch = `variant-${++variants}`;
  gitIn(dir, ["checkout", "-q", "-b", branch, "main"]);
  for (const [file, change] of Object.entries(changes)) {
    const path = join(dir, file);
    const before = readFileSync(path, "utf8");
    const after = change(before);
    if (after === before) throw new Error(`変更がありません: ${file}`);
    writeFileSync(path, after, "utf8");
  }
  const commit = commitAll(dir, branch);
  gitIn(dir, ["checkout", "-q", "main"]);
  return commit;
}
