// git の実行。対象リポジトリの情報と、入力記録の固定先（他リポジトリのコミット）の取得と読み出し。

import { spawnSync } from "node:child_process";

/** 固定先の取得元の URL の先頭（既定 https://github.com/）を差し替える環境変数。試験で使う */
export const GIT_BASE_ENV = "CCSDD_INPUTS_BASE_URL";

export interface GitResult {
  ok: boolean;
  stdout: Buffer;
  stderr: string;
}

/** git を実行する。認証の入力を求めない（ヘッドレスと CI で止まらないようにする） */
export function runGit(
  cwd: string,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): GitResult {
  const r = spawnSync("git", ["-C", cwd, ...args], {
    input: options.input,
    maxBuffer: 1024 * 1024 * 512,
    timeout: options.timeoutMs ?? 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    windowsHide: true,
  });
  return {
    ok: r.status === 0,
    stdout: r.stdout ?? Buffer.alloc(0),
    stderr: (r.stderr ?? Buffer.alloc(0)).toString("utf8").trim(),
  };
}

/** 成功すれば標準出力（前後の空白を除く）、失敗すれば null */
export function git(cwd: string, args: string[]): string | null {
  const r = runGit(cwd, args);
  return r.ok ? r.stdout.toString("utf8").trim() : null;
}

/** 作業ツリーのトップ（git 管理外なら null） */
export const gitTop = (root: string): string | null => git(root, ["rev-parse", "--show-toplevel"]);

export const hasCommit = (top: string, commit: string): boolean =>
  runGit(top, ["cat-file", "-e", `${commit}^{commit}`]).ok;

/** 取得元の URL（例: https://github.com/<組織>/<リポジトリ>.git） */
export function repoUrl(repo: string): string {
  const base = process.env[GIT_BASE_ENV] || "https://github.com/";
  return `${base.endsWith("/") ? base : `${base}/`}${repo}.git`;
}

/** 取得して、取得したコミット（FETCH_HEAD）を返す。失敗すれば理由 */
export function fetch(top: string, repo: string, ref: string): { commit?: string; error?: string } {
  const r = runGit(top, ["fetch", "--quiet", "--no-tags", repoUrl(repo), ref]);
  if (!r.ok) return { error: lastLine(r.stderr) || "git fetch が失敗した" };
  const commit = git(top, ["rev-parse", "FETCH_HEAD"]);
  return commit ? { commit } : { error: "FETCH_HEAD を読めない" };
}

/** コミットが手元に無ければ取得する。取得できなければ理由 */
export function ensureCommit(top: string, repo: string, commit: string): string | undefined {
  if (hasCommit(top, commit)) return undefined;
  const r = fetch(top, repo, commit);
  if (r.error !== undefined) return r.error;
  return hasCommit(top, commit) ? undefined : "取得後もコミットが見つからない";
}

/** リポジトリの main を取得して、そのコミットを返す */
export const fetchMain = (top: string, repo: string) => fetch(top, repo, "refs/heads/main");

export interface TreeEntry {
  mode: string;
  type: string;
  path: string;
}

/** コミットの path（ファイル、ディレクトリ、"." は全体）の下のファイル。読めなければ null */
export function listTree(top: string, commit: string, path: string): TreeEntry[] | null {
  const r = runGit(top, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", path]);
  if (!r.ok) return null;
  const entries: TreeEntry[] = [];
  for (const rec of r.stdout.toString("utf8").split("\0")) {
    const m = /^(\d+) (\w+) [0-9a-f]+\t(.*)$/s.exec(rec);
    if (m?.[1] && m[2] && m[3] !== undefined) entries.push({ mode: m[1], type: m[2], path: m[3] });
  }
  return entries;
}

/** コミットのファイルの内容をまとめて読む（git cat-file --batch）。無いファイルは含めない */
export function readBlobs(top: string, commit: string, paths: string[]): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const names = paths.filter((p) => !/[\r\n]/.test(p));
  if (names.length === 0) return out;
  const r = runGit(top, ["cat-file", "--batch"], {
    input: names.map((p) => `${commit}:${p}\n`).join(""),
  });
  if (!r.ok) return out;
  const buf = r.stdout;
  let pos = 0;
  for (const name of names) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!m) continue; // "<名前> missing"
    const size = Number(m[2]);
    if (m[1] === "blob") out.set(name, buf.subarray(pos, pos + size));
    pos += size + 1;
  }
  return out;
}

/** from..to のコミットのうち、paths を変えたもの（新しい順。「短い SHA 件名」） */
export function changedCommits(
  top: string,
  from: string,
  to: string,
  paths: string[],
): string[] | null {
  const pathspecs = paths.map((p) => `:(top)${p}`);
  const r = runGit(top, ["log", "--format=%h %s", `${from}..${to}`, "--", ...pathspecs]);
  if (!r.ok) return null;
  return r.stdout
    .toString("utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
}

const lastLine = (s: string) =>
  s
    .split("\n")
    .filter((l) => l.trim() !== "")
    .pop() ?? "";
