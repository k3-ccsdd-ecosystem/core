// core の配布物を対象リポジトリへコピーし、core.lock を書く（D5: コピー型 + lockfile）。
// 実行: scripts/sync-core.sh --target <リポジトリ> [--ref <コミット|タグ>] [--force] [--dry-run | --check]
// Node.js 24 が型を外して直接実行する（依存なし）。

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** core のパス → 対象リポジトリのパス。末尾が / のものはディレクトリ */
export const MAPPINGS: { from: string; to: string }[] = [
  { from: "claude/", to: ".claude/" },
  { from: "templates/", to: ".ccsdd/templates/" },
  { from: "gate-checker/dist/", to: ".ccsdd/gate-checker/dist/" },
  { from: "gate-checker/rules/", to: ".ccsdd/gate-checker/rules/" },
  { from: "docs/ids.md", to: ".ccsdd/docs/ids.md" },
  { from: "docs/gates.md", to: ".ccsdd/docs/gates.md" },
  { from: "docs/plan-path-criteria.md", to: ".ccsdd/docs/plan-path-criteria.md" },
  { from: "docs/stages/", to: ".ccsdd/docs/stages/" },
  { from: "scripts/run-stage.sh", to: ".ccsdd/scripts/run-stage.sh" },
];

export const LOCK_FILE = "core.lock";

export interface LockEntry {
  path: string;
  source: string;
  sha256: string;
  /** core で実行権限（100755）を持つファイル */
  executable?: true;
}

export interface Lock {
  schemaVersion: 1;
  source: string;
  /** --ref の値。省略時は core の現在のブランチ名（detached HEAD ならコミット） */
  ref: string;
  commit: string;
  syncedAt: string;
  files: LockEntry[];
}

export type Action =
  | "added"
  | "updated"
  | "unchanged"
  | "overwritten"
  | "skipped"
  | "removed"
  | "kept";

export interface SyncResult {
  lock: Lock;
  actions: { path: string; action: Action; reason?: string }[];
  /** ローカルで変更されていたため更新しなかったファイルがある */
  conflicts: boolean;
}

export interface SyncOptions {
  coreRoot: string;
  target: string;
  ref?: string;
  force?: boolean;
  dryRun?: boolean;
  now?: Date;
}

/** 改行を LF に揃えた内容の SHA-256（Windows の自動変換で CRLF になっても同じ値になる） */
export function hashContent(content: Buffer): string {
  const normalized = content.toString("latin1").replace(/\r\n/g, "\n");
  return createHash("sha256").update(Buffer.from(normalized, "latin1")).digest("hex");
}

/** URL から認証情報（user:token@）を除く */
export function sanitizeUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, "$1");
}

function git(cwd: string, args: string[]): Buffer {
  return execFileSync("git", ["-C", cwd, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export interface Source {
  source: string;
  path: string;
  executable: boolean;
}

/** ref の時点で配布対象のファイル一覧（core のパス、対象のパス、実行権限） */
export function listSources(coreRoot: string, ref: string): Source[] {
  const out = git(coreRoot, ["ls-tree", "-r", "-z", ref, "--", ...MAPPINGS.map((m) => m.from)]);
  // 各項目は「<mode> <type> <object>TAB<path>」
  const entries = out.toString("utf8").split("\0").filter(Boolean);
  return entries
    .map((entry) => {
      const mode = entry.slice(0, entry.indexOf(" "));
      const source = entry.slice(entry.indexOf("\t") + 1);
      const m = MAPPINGS.find((x) =>
        x.from.endsWith("/") ? source.startsWith(x.from) : source === x.from,
      );
      return m
        ? { source, path: m.to + source.slice(m.from.length), executable: mode === "100755" }
        : undefined;
    })
    .filter((x): x is Source => x !== undefined)
    .sort((a, b) => a.path.localeCompare(b.path));
}

function isGitWorkTree(dir: string): boolean {
  try {
    return git(dir, ["rev-parse", "--is-inside-work-tree"]).toString().trim() === "true";
  } catch {
    return false;
  }
}

/** ref を省略したときに core.lock に書く値: 現在のブランチ名、detached HEAD ならコミット */
function currentRef(coreRoot: string, commit: string): string {
  try {
    const branch = git(coreRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).toString().trim();
    return branch === "" || branch === "HEAD" ? commit : branch;
  } catch {
    return commit;
  }
}

function readLock(target: string): Lock | undefined {
  const p = join(target, LOCK_FILE);
  if (!existsSync(p)) return undefined;
  return JSON.parse(readFileSync(p, "utf8")) as Lock;
}

export function syncCore(options: SyncOptions): SyncResult {
  const coreRoot = resolve(options.coreRoot);
  const target = resolve(options.target);
  if (!existsSync(target)) throw new Error(`対象リポジトリがありません: ${target}`);
  const commit = git(coreRoot, ["rev-parse", "--verify", `${options.ref ?? "HEAD"}^{commit}`])
    .toString()
    .trim();
  const ref = options.ref ?? currentRef(coreRoot, commit);
  let source = coreRoot;
  try {
    source = sanitizeUrl(git(coreRoot, ["remote", "get-url", "origin"]).toString().trim());
  } catch {
    // origin が無ければローカルのパスを記録する
  }

  const old = readLock(target);
  const oldHash = new Map((old?.files ?? []).map((f) => [f.path, f.sha256]));
  const actions: SyncResult["actions"] = [];
  const entries: LockEntry[] = [];
  const executables: string[] = [];
  const write = (rel: string, content: Buffer, executable: boolean) => {
    if (options.dryRun) return;
    mkdirSync(dirname(join(target, rel)), { recursive: true });
    writeFileSync(join(target, rel), content);
    chmodSync(join(target, rel), executable ? 0o755 : 0o644);
  };

  const sources = listSources(coreRoot, commit);
  for (const { source: src, path, executable } of sources) {
    const content = git(coreRoot, ["show", `${commit}:${src}`]);
    const hash = hashContent(content);
    entries.push({ path, source: src, sha256: hash, ...(executable ? { executable: true } : {}) });
    if (executable) executables.push(path);
    const dest = join(target, path);
    if (!existsSync(dest)) {
      write(path, content, executable);
      actions.push({ path, action: "added" });
      continue;
    }
    const current = hashContent(readFileSync(dest));
    if (current === hash) actions.push({ path, action: "unchanged" });
    else if (oldHash.get(path) === current) {
      write(path, content, executable);
      actions.push({ path, action: "updated" });
    } else if (options.force) {
      write(path, content, executable);
      actions.push({ path, action: "overwritten" });
    } else {
      actions.push({
        path,
        action: "skipped",
        reason: oldHash.has(path)
          ? "前回のコピーから変更されている"
          : "core.lock に無いファイルが既にある",
      });
    }
  }

  const newPaths = new Set(sources.map((s) => s.path));
  for (const [path, hash] of oldHash) {
    if (newPaths.has(path)) continue;
    const dest = join(target, path);
    if (!existsSync(dest)) continue;
    if (options.force || hashContent(readFileSync(dest)) === hash) {
      if (!options.dryRun) rmSync(dest);
      actions.push({ path, action: "removed" });
    } else {
      actions.push({
        path,
        action: "kept",
        reason: "core から削除されたが、ローカルで変更されている",
      });
    }
  }

  const lock: Lock = {
    schemaVersion: 1,
    source,
    ref,
    commit,
    syncedAt: (options.now ?? new Date()).toISOString(),
    files: entries,
  };
  if (!options.dryRun) {
    writeFileSync(join(target, LOCK_FILE), `${JSON.stringify(lock, null, 2)}\n`, "utf8");
    // 実行権限は、core.filemode が false（Windows の既定）でも index に 100755 で載せる
    const present = executables.filter((p) => existsSync(join(target, p)));
    for (const p of present) chmodSync(join(target, p), 0o755);
    if (present.length > 0 && isGitWorkTree(target)) {
      git(target, ["add", "--chmod=+x", "--", ...present]);
    }
  }
  return {
    lock,
    actions,
    conflicts: actions.some((a) => a.action === "skipped" || a.action === "kept"),
  };
}

export type Problem = "changed" | "missing" | "extra" | "mode";

export interface CheckResult {
  lock: Lock;
  problems: { path: string; problem: Problem; reason: string }[];
}

/** core.lock の対象になるパス（配布先のうち、実行の記録 .ccsdd/runs/ と個人設定を除く） */
export function isDistributedPath(path: string): boolean {
  if (path === ".claude/settings.local.json") return false;
  return (
    path.startsWith(".claude/") || (path.startsWith(".ccsdd/") && !path.startsWith(".ccsdd/runs/"))
  );
}

function walk(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out;
}

/** 対象リポジトリのファイル（git なら追跡中と、無視されていない未追跡） */
function targetFiles(target: string): string[] {
  if (isGitWorkTree(target)) {
    const out = git(target, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    return out.toString("utf8").split("\0").filter(Boolean);
  }
  return [...walk(target, ".claude"), ...walk(target, ".ccsdd")].map((p) =>
    relative(target, join(target, p)).split(sep).join("/"),
  );
}

/** 配布先のファイルが core.lock と一致するかを検査する（ファイルは書かない） */
export function checkTarget(targetDir: string): CheckResult {
  const target = resolve(targetDir);
  const lockPath = join(target, LOCK_FILE);
  if (!existsSync(lockPath)) throw new Error(`core.lock がありません: ${lockPath}`);
  const lock = JSON.parse(readFileSync(lockPath, "utf8")) as Lock;
  if (lock.schemaVersion !== 1 || !Array.isArray(lock.files)) {
    throw new Error("core.lock の形式が違います（schemaVersion 1 と files が必要）");
  }
  const problems: CheckResult["problems"] = [];
  const gitTarget = isGitWorkTree(target);
  for (const f of lock.files) {
    const p = join(target, f.path);
    if (!existsSync(p)) {
      problems.push({
        path: f.path,
        problem: "missing",
        reason: "core.lock にあるがファイルが無い",
      });
      continue;
    }
    if (hashContent(readFileSync(p)) !== f.sha256) {
      problems.push({
        path: f.path,
        problem: "changed",
        reason: "core.lock の sha256 と一致しない",
      });
    }
    if (f.executable && gitTarget) {
      const staged = git(target, ["ls-files", "-s", "--", f.path]).toString().trim();
      if (staged !== "" && !staged.startsWith("100755 ")) {
        problems.push({
          path: f.path,
          problem: "mode",
          reason: "git の index で実行権限（100755）が無い",
        });
      }
    }
  }
  const locked = new Set(lock.files.map((f) => f.path));
  for (const path of targetFiles(target)) {
    if (isDistributedPath(path) && !locked.has(path)) {
      problems.push({ path, problem: "extra", reason: "core.lock に無いファイル" });
    }
  }
  problems.sort((a, b) => a.path.localeCompare(b.path));
  return { lock, problems };
}

const USAGE = `使い方: sync-core.sh --target <リポジトリ> [--ref <コミット|タグ>] [--force] [--dry-run | --check]

core の配布物（claude/、templates/、gate-checker の dist/ と rules/、docs の規約・対応表・計画パスの選択基準、run-stage.sh）を
対象リポジトリへコピーし、core.lock（core のコミット、コピーしたファイルと hash）を書く。
再実行すると、前回のコピーから変更されていないファイルだけを更新する。
ローカルで変更されたファイルは更新せずに報告し、終了コード 1 を返す（--force で上書き）。
--check は書き込まずに、配布先のファイルと core.lock の hash・実行権限を照合し、
core.lock に無いファイル（.ccsdd/runs/ と .claude/settings.local.json を除く）と無くなったファイルを報告する（不一致なら終了コード 1）。`;

export function main(argv: string[]): number {
  let values: {
    target?: string;
    ref?: string;
    force?: boolean;
    "dry-run"?: boolean;
    check?: boolean;
    help?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        target: { type: "string" },
        ref: { type: "string" },
        force: { type: "boolean" },
        "dry-run": { type: "boolean" },
        check: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!values.target) {
    console.error(`--target を指定してください\n\n${USAGE}`);
    return 2;
  }
  if (values.check) {
    if (values.ref || values.force || values["dry-run"]) {
      console.error(`--check は --ref、--force、--dry-run と併用できません\n\n${USAGE}`);
      return 2;
    }
    let checked: CheckResult;
    try {
      checked = checkTarget(values.target);
    } catch (e) {
      console.error((e as Error).message);
      return 2;
    }
    for (const p of checked.problems) console.log(`${p.problem}\t${p.path}\t${p.reason}`);
    console.log(
      `core ${String(checked.lock.commit).slice(0, 12)}（${checked.lock.ref}）: core.lock ${checked.lock.files.length} 件、不一致 ${checked.problems.length} 件`,
    );
    return checked.problems.length > 0 ? 1 : 0;
  }
  const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  let result: SyncResult;
  try {
    result = syncCore({
      coreRoot,
      target: values.target,
      ref: values.ref,
      force: values.force,
      dryRun: values["dry-run"],
    });
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const count = (a: Action) => result.actions.filter((x) => x.action === a).length;
  for (const a of result.actions) {
    if (a.action !== "unchanged")
      console.log(`${a.action}\t${a.path}${a.reason ? `\t${a.reason}` : ""}`);
  }
  console.log(
    `core ${result.lock.commit.slice(0, 12)}（${result.lock.ref}）: 追加 ${count("added")}、更新 ${count("updated")}、上書き ${count("overwritten")}、変更なし ${count("unchanged")}、削除 ${count("removed")}、未更新 ${count("skipped") + count("kept")}${values["dry-run"] ? "（--dry-run のため書き込みなし）" : ""}`,
  );
  if (result.conflicts) {
    console.error(
      "ローカルで変更されたファイルを更新していません。差分を確かめ、上流へ反映するか --force で上書きしてください",
    );
    return 1;
  }
  return 0;
}

function isEntryPoint(): boolean {
  try {
    const invoked = process.argv[1];
    return (
      invoked !== undefined &&
      realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isEntryPoint()) process.exitCode = main(process.argv.slice(2));
