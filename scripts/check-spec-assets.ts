// 機能と資材の対応表（docs/reference/ecosystem/assets.yaml）を、機能仕様書（docs/reference/ecosystem/functions.md）の機能一覧と、core と skills-vendored と雛形のファイルに照らして検査する。
// 実行: npm run check-spec-assets [-- --root <core のパス>] [--repo <リポジトリ名>=<クローンのパス> ...]
// 検査: (a) 対応表の機能 ID が機能一覧にある (b) 機能一覧の機能 ID が対応表にあり、資材が 1 つ以上ある
//       (c) 対応表のパスがそのリポジトリに存在する (d) coverage の対象のファイル（exclude を除く）が、いずれかの機能に属する
// skills-vendored と雛形は --repo で渡したものだけを検査する（L144、L256）。終了コード: 0 = 合格、1 = 不合格、2 = 読めない・形式の誤り。

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { globToRegExp } from "../gate-checker/src/files.ts";
import { parseMarkdown, parseTables } from "../gate-checker/src/markdown.ts";

export const FUNCTIONS_FILE = "docs/reference/ecosystem/functions.md";
export const ASSETS_FILE = "docs/reference/ecosystem/assets.yaml";
/** 常に検査するリポジトリ（--root） */
export const CORE_REPO = "core";
/** 機能一覧の表の第 1 列の見出し */
export const ID_COLUMN = "機能 ID";
const SCHEMA_VERSION = 2;
const FUNCTION_ID = /^F[1-9][0-9]*-[1-9][0-9]*$/;
const REPO_NAME = /^[a-z0-9][a-z0-9.-]*$/;

/** 対応表・機能仕様書・クローンを読めない、または形式が違う */
export class SpecFormatError extends Error {}

export interface Coverage {
  include: string[];
  exclude: { path: string; reason: string }[];
}

export interface Assets {
  /** リポジトリ名 → 検査の対象と除外。core は必須 */
  coverage: Map<string, Coverage>;
  /** 機能 ID → リポジトリ名 → パス（末尾が / ならディレクトリの下のすべて、* と ** は glob） */
  functions: Map<string, Map<string, string[]>>;
}

export type ProblemCode =
  | "function.duplicate"
  | "function.unknown"
  | "function.unmapped"
  | "path.missing"
  | "asset.orphan";

export interface Problem {
  code: ProblemCode;
  /** 機能 ID かパス。core 以外のパスは「<リポジトリ名>:<パス>」 */
  target: string;
  message: string;
}

export interface CheckResult {
  /** 機能一覧の機能 ID（出現順） */
  listed: string[];
  /** 検査したリポジトリ → coverage の対象になったファイル */
  covered: Map<string, string[]>;
  /** 対応表に載っているが、ファイルを渡されず検査しなかったリポジトリ */
  skipped: string[];
  problems: Problem[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function checkPath(p: unknown, where: string): string {
  if (typeof p !== "string" || p.trim() === "") {
    throw new SpecFormatError(`${where}: パスは空でない文字列にしてください`);
  }
  if (p.startsWith("/") || p.includes("\\") || p.split("/").includes("..")) {
    throw new SpecFormatError(
      `${where}: パスはリポジトリのルートからの相対パス（区切りは /、.. を含まない）にしてください: ${p}`,
    );
  }
  return p;
}

function pathList(v: unknown, where: string): string[] {
  if (!Array.isArray(v)) throw new SpecFormatError(`${where}: パスの配列にしてください`);
  return v.map((p, i) => checkPath(p, `${where}[${i}]`));
}

function checkRepoName(repo: string, where: string): string {
  if (!REPO_NAME.test(repo)) {
    throw new SpecFormatError(`${where}: リポジトリ名の形式が違います: ${repo}`);
  }
  return repo;
}

function parseCoverage(v: unknown, where: string): Coverage {
  if (!isObject(v)) throw new SpecFormatError(`${where}: { include, exclude } にしてください`);
  const include = pathList(v.include, `${where}.include`);
  if (!Array.isArray(v.exclude)) {
    throw new SpecFormatError(`${where}.exclude: { path, reason } の配列にしてください`);
  }
  const exclude = v.exclude.map((e, i) => {
    const at = `${where}.exclude[${i}]`;
    if (!isObject(e)) throw new SpecFormatError(`${at}: { path, reason } にしてください`);
    if (typeof e.reason !== "string" || e.reason.trim() === "") {
      throw new SpecFormatError(`${at}: 除外の理由（reason）を書いてください`);
    }
    return { path: checkPath(e.path, `${at}.path`), reason: e.reason };
  });
  return { include, exclude };
}

/** assets.yaml の内容を読み、形式を確かめる */
export function parseAssets(text: string): Assets {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    throw new SpecFormatError(`${ASSETS_FILE} を YAML として読めません: ${(e as Error).message}`);
  }
  if (!isObject(data) || data.schemaVersion !== SCHEMA_VERSION) {
    throw new SpecFormatError(`${ASSETS_FILE}: schemaVersion: ${SCHEMA_VERSION} が必要です`);
  }
  if (!isObject(data.coverage)) {
    throw new SpecFormatError(`${ASSETS_FILE}: coverage（リポジトリ名 → 対象と除外）が必要です`);
  }
  const coverage = new Map<string, Coverage>();
  for (const [repo, spec] of Object.entries(data.coverage)) {
    checkRepoName(repo, "coverage");
    coverage.set(repo, parseCoverage(spec, `coverage.${repo}`));
  }
  if (!coverage.has(CORE_REPO)) {
    throw new SpecFormatError(`${ASSETS_FILE}: coverage.${CORE_REPO} が必要です`);
  }
  if (!isObject(data.functions)) throw new SpecFormatError(`${ASSETS_FILE}: functions が必要です`);
  const functions = new Map<string, Map<string, string[]>>();
  for (const [id, repos] of Object.entries(data.functions)) {
    if (repos !== null && !isObject(repos)) {
      throw new SpecFormatError(`functions.${id}: リポジトリ名 → パスの配列 の形にしてください`);
    }
    const byRepo = new Map<string, string[]>();
    for (const [repo, paths] of Object.entries(repos ?? {})) {
      checkRepoName(repo, `functions.${id}`);
      byRepo.set(repo, pathList(paths, `functions.${id}.${repo}`));
    }
    functions.set(id, byRepo);
  }
  return { coverage, functions };
}

/** 機能仕様書の機能一覧（第 1 列の見出しが「機能 ID」の表）の機能 ID。リンク [F1-1](#…) も読む */
export function listedFunctions(markdown: string): string[] {
  const doc = parseMarkdown(markdown);
  const tables = parseTables(doc).filter((t) => t.header[0] === ID_COLUMN);
  if (tables.length !== 1) {
    throw new SpecFormatError(
      `${FUNCTIONS_FILE}: 第 1 列の見出しが「${ID_COLUMN}」の表（機能一覧）がちょうど 1 つ必要です（${tables.length} 個）`,
    );
  }
  return (tables[0]?.rows ?? []).map((row) => {
    const cell = (row.cells[0] ?? "").trim();
    const id = (/^\[([^\]]*)\]\([^)]*\)$/.exec(cell)?.[1] ?? cell).trim();
    if (!FUNCTION_ID.test(id)) {
      throw new SpecFormatError(
        `${FUNCTIONS_FILE}:${row.line}: 機能 ID の形式が違います（F<群>-<連番>）: ${cell}`,
      );
    }
    return id;
  });
}

/** 対応表のパスを、ファイル一覧に対する正規表現にする */
export function pathPattern(path: string): RegExp {
  return globToRegExp(path.endsWith("/") ? `${path}**` : path);
}

export interface CheckInput {
  functionsMarkdown: string;
  assetsYaml: string;
  /** core のファイル（ルートからの相対パス、区切りは /） */
  coreFiles: string[];
  /** skills-vendored と雛形のリポジトリ名 → ファイル。渡したリポジトリだけを検査する */
  repoFiles?: Map<string, string[]>;
}

const label = (repo: string, path: string) => (repo === CORE_REPO ? path : `${repo}:${path}`);

export function checkSpecAssets(input: CheckInput): CheckResult {
  const listed = listedFunctions(input.functionsMarkdown);
  const assets = parseAssets(input.assetsYaml);
  const problems: Problem[] = [];

  const filesByRepo = new Map<string, string[]>([[CORE_REPO, input.coreFiles]]);
  for (const [repo, files] of input.repoFiles ?? []) {
    if (repo === CORE_REPO) {
      throw new SpecFormatError(
        `${CORE_REPO} は --root で渡してください（--repo には skills-vendored と雛形を渡す）`,
      );
    }
    if (!assets.coverage.has(repo)) {
      throw new SpecFormatError(
        `${ASSETS_FILE}: ${repo} の coverage がありません（検査の対象と除外を書いてください）`,
      );
    }
    filesByRepo.set(repo, files);
  }

  const seen = new Set<string>();
  for (const id of listed) {
    if (seen.has(id)) {
      problems.push({ code: "function.duplicate", target: id, message: "機能一覧に 2 回以上ある" });
    }
    seen.add(id);
  }
  // (a) 対応表の機能 ID が機能一覧にある
  for (const id of assets.functions.keys()) {
    if (!seen.has(id)) {
      problems.push({
        code: "function.unknown",
        target: id,
        message: "対応表にあるが、機能仕様書の機能一覧に無い",
      });
    }
  }
  // (b) 機能一覧の機能 ID が対応表にあり、資材が 1 つ以上ある
  for (const id of seen) {
    const repos = assets.functions.get(id);
    if (!repos || [...repos.values()].every((paths) => paths.length === 0)) {
      problems.push({
        code: "function.unmapped",
        target: id,
        message: "機能一覧にあるが、対応表に資材が無い",
      });
    }
  }

  const covered = new Map<string, string[]>();
  for (const [repo, files] of filesByRepo) {
    // (c) 対応表のパスが存在する（ファイル一覧の 1 つ以上に一致する）
    const exists = (path: string) => {
      const re = pathPattern(path);
      return files.some((f) => re.test(f));
    };
    const mappedPaths: string[] = [];
    for (const [id, repos] of assets.functions) {
      for (const path of repos.get(repo) ?? []) {
        mappedPaths.push(path);
        if (!exists(path)) {
          problems.push({
            code: "path.missing",
            target: label(repo, path),
            message: `${id} の資材が ${repo} に無い`,
          });
        }
      }
    }
    const spec = assets.coverage.get(repo) as Coverage;
    const coverageRefs = [
      ...spec.include.map((path) => ({ path, where: `coverage.${repo}.include` })),
      ...spec.exclude.map((e) => ({ path: e.path, where: `coverage.${repo}.exclude` })),
    ];
    for (const { path, where } of coverageRefs) {
      if (!exists(path)) {
        problems.push({
          code: "path.missing",
          target: label(repo, path),
          message: `${where} のパスが ${repo} に無い`,
        });
      }
    }

    // (d) coverage の対象のファイルが、いずれかの機能に属する
    const include = spec.include.map(pathPattern);
    const exclude = spec.exclude.map((e) => pathPattern(e.path));
    const mapped = mappedPaths.map(pathPattern);
    const targets = files.filter(
      (f) => include.some((re) => re.test(f)) && !exclude.some((re) => re.test(f)),
    );
    covered.set(repo, targets);
    for (const file of targets) {
      if (!mapped.some((re) => re.test(file))) {
        problems.push({
          code: "asset.orphan",
          target: label(repo, file),
          message: "どの機能にも属さない（対応表に足すか、coverage の exclude に理由を付けて足す）",
        });
      }
    }
  }

  const named = new Set<string>(assets.coverage.keys());
  for (const repos of assets.functions.values()) for (const repo of repos.keys()) named.add(repo);
  const skipped = [...named].filter((repo) => !filesByRepo.has(repo)).sort();
  return { listed, covered, skipped, problems };
}

function gitFiles(root: string, args: string[]): string[] {
  const out = execFileSync("git", ["-C", root, "ls-files", "-z", ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return [...new Set(out.toString("utf8").split("\0").filter(Boolean))].sort();
}

/** core のファイル: 追跡中と、無視されていない未追跡（sync-core の --check と同じ範囲） */
export function listCoreFiles(root: string): string[] {
  return gitFiles(root, ["--cached", "--others", "--exclude-standard"]);
}

/** skills-vendored と雛形のクローンのファイル: 追跡中だけ。クローンのルートでなければ SpecFormatError */
export function listRepoFiles(repo: string, root: string): string[] {
  try {
    const prefix = execFileSync("git", ["-C", root, "rev-parse", "--show-prefix"], {
      stdio: ["ignore", "pipe", "pipe"],
    })
      .toString("utf8")
      .trim();
    if (prefix !== "") throw new Error(`リポジトリのルートではありません（${prefix}）`);
    return gitFiles(root, ["--cached"]);
  } catch (e) {
    throw new SpecFormatError(
      `${repo} のクローン（${root}）でファイルの一覧を取れません: ${(e as Error).message}`,
    );
  }
}

function readFile(root: string, rel: string): string {
  try {
    return readFileSync(join(root, rel), "utf8");
  } catch (e) {
    throw new SpecFormatError(`${rel} を読めません: ${(e as Error).message}`);
  }
}

/** core のルートと、skills-vendored と雛形のリポジトリ名 → クローンのパス */
export function checkRoot(root: string, repos: Map<string, string> = new Map()): CheckResult {
  let coreFiles: string[];
  try {
    coreFiles = listCoreFiles(root);
  } catch (e) {
    throw new SpecFormatError(`git でファイルの一覧を取れません: ${(e as Error).message}`);
  }
  const repoFiles = new Map<string, string[]>();
  for (const [repo, path] of repos) repoFiles.set(repo, listRepoFiles(repo, path));
  return checkSpecAssets({
    functionsMarkdown: readFile(root, FUNCTIONS_FILE),
    assetsYaml: readFile(root, ASSETS_FILE),
    coreFiles,
    repoFiles,
  });
}

/** --repo <リポジトリ名>=<パス> の並び */
export function parseRepoOptions(values: string[]): Map<string, string> {
  const repos = new Map<string, string>();
  for (const value of values) {
    const at = value.indexOf("=");
    const repo = at > 0 ? value.slice(0, at) : "";
    const path = at > 0 ? value.slice(at + 1) : "";
    if (!REPO_NAME.test(repo) || path === "") {
      throw new SpecFormatError(
        `--repo は <リポジトリ名>=<クローンのパス> にしてください: ${value}`,
      );
    }
    if (repo === CORE_REPO) throw new SpecFormatError(`${CORE_REPO} は --root で渡してください`);
    if (repos.has(repo)) throw new SpecFormatError(`--repo ${repo} が 2 回あります`);
    repos.set(repo, resolve(path));
  }
  return repos;
}

const USAGE = `使い方: check-spec-assets [--root <core のパス>] [--repo <リポジトリ名>=<クローンのパス> ...]

機能と資材の対応表（${ASSETS_FILE}）を、機能仕様書（${FUNCTIONS_FILE}）の機能一覧と、core と skills-vendored と雛形のファイルに照らして検査する。
skills-vendored と雛形は --repo で渡したものだけを、追跡中のファイルで検査する（例: --repo template-fe=../template-fe）。
不合格なら終了コード 1、読めない・形式の誤りは 2。`;

export function main(argv: string[]): number {
  let values: { root?: string; repo?: string[]; help?: boolean };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: "string" },
        repo: { type: "string", multiple: true },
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
  const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  let result: CheckResult;
  try {
    result = checkRoot(root, parseRepoOptions(values.repo ?? []));
  } catch (e) {
    if (e instanceof SpecFormatError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
  for (const p of result.problems) console.log(`${p.code}\t${p.target}\t${p.message}`);
  const counts = [...result.covered].map(([repo, files]) => `${repo} ${files.length}`).join("、");
  console.log(
    `機能一覧 ${result.listed.length} 件、対象のファイル（${counts}）、不一致 ${result.problems.length} 件`,
  );
  if (result.skipped.length > 0) {
    console.log(`検査しなかったリポジトリ（--repo で渡していない）: ${result.skipped.join("、")}`);
  }
  return result.problems.length > 0 ? 1 : 0;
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
