// 機能と資材の対応表（docs/spec/assets.yaml）を、機能仕様書（docs/spec/functions.md）の機能一覧と core のファイルに照らして検査する。
// 実行: npm run check-spec-assets [-- --root <core のパス>]
// 検査: (a) 対応表の機能 ID が機能一覧にある (b) 機能一覧の機能 ID が対応表にあり、資材が 1 つ以上ある
//       (c) 対応表の core のパスが存在する (d) coverage.include の下のファイル（coverage.exclude を除く）が、いずれかの機能に属する
// core 以外のリポジトリのパスは存在を検査しない。終了コード: 0 = 合格、1 = 不合格、2 = 読めない・形式の誤り。

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { globToRegExp } from "../gate-checker/src/files.ts";
import { parseMarkdown, parseTables } from "../gate-checker/src/markdown.ts";

export const FUNCTIONS_FILE = "docs/spec/functions.md";
export const ASSETS_FILE = "docs/spec/assets.yaml";
/** 存在と過不足を検査するリポジトリ */
export const CORE_REPO = "core";
/** 機能一覧の表の第 1 列の見出し */
export const ID_COLUMN = "機能 ID";
const FUNCTION_ID = /^F[1-9][0-9]*-[1-9][0-9]*$/;
const REPO_NAME = /^[a-z0-9][a-z0-9.-]*$/;

/** 対応表・機能仕様書を読めない、または形式が違う */
export class SpecFormatError extends Error {}

export interface Assets {
  coverage: { include: string[]; exclude: { path: string; reason: string }[] };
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
  /** 機能 ID かパス */
  target: string;
  message: string;
}

export interface CheckResult {
  /** 機能一覧の機能 ID（出現順） */
  listed: string[];
  /** coverage の対象になった core のファイル */
  covered: string[];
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

/** assets.yaml の内容を読み、形式を確かめる */
export function parseAssets(text: string): Assets {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    throw new SpecFormatError(`${ASSETS_FILE} を YAML として読めません: ${(e as Error).message}`);
  }
  if (!isObject(data) || data.schemaVersion !== 1) {
    throw new SpecFormatError(`${ASSETS_FILE}: schemaVersion: 1 が必要です`);
  }
  const coverage = data.coverage;
  if (!isObject(coverage)) throw new SpecFormatError(`${ASSETS_FILE}: coverage が必要です`);
  const include = pathList(coverage.include, "coverage.include");
  if (!Array.isArray(coverage.exclude)) {
    throw new SpecFormatError("coverage.exclude: { path, reason } の配列にしてください");
  }
  const exclude = coverage.exclude.map((e, i) => {
    const where = `coverage.exclude[${i}]`;
    if (!isObject(e)) throw new SpecFormatError(`${where}: { path, reason } にしてください`);
    if (typeof e.reason !== "string" || e.reason.trim() === "") {
      throw new SpecFormatError(`${where}: 除外の理由（reason）を書いてください`);
    }
    return { path: checkPath(e.path, `${where}.path`), reason: e.reason };
  });
  if (!isObject(data.functions)) throw new SpecFormatError(`${ASSETS_FILE}: functions が必要です`);
  const functions = new Map<string, Map<string, string[]>>();
  for (const [id, repos] of Object.entries(data.functions)) {
    if (repos !== null && !isObject(repos)) {
      throw new SpecFormatError(`functions.${id}: リポジトリ名 → パスの配列 の形にしてください`);
    }
    const byRepo = new Map<string, string[]>();
    for (const [repo, paths] of Object.entries(repos ?? {})) {
      if (!REPO_NAME.test(repo)) {
        throw new SpecFormatError(`functions.${id}: リポジトリ名の形式が違います: ${repo}`);
      }
      byRepo.set(repo, pathList(paths, `functions.${id}.${repo}`));
    }
    functions.set(id, byRepo);
  }
  return { coverage: { include, exclude }, functions };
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
}

export function checkSpecAssets(input: CheckInput): CheckResult {
  const listed = listedFunctions(input.functionsMarkdown);
  const assets = parseAssets(input.assetsYaml);
  const problems: Problem[] = [];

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

  // (c) core のパスが存在する（ファイル一覧の 1 つ以上に一致する）
  const exists = (path: string) => {
    const re = pathPattern(path);
    return input.coreFiles.some((f) => re.test(f));
  };
  const corePaths: string[] = [];
  for (const [id, repos] of assets.functions) {
    for (const path of repos.get(CORE_REPO) ?? []) {
      corePaths.push(path);
      if (!exists(path)) {
        problems.push({
          code: "path.missing",
          target: path,
          message: `${id} の資材が core に無い`,
        });
      }
    }
  }
  const coverageRefs = [
    ...assets.coverage.include.map((path) => ({ path, where: "coverage.include" })),
    ...assets.coverage.exclude.map((e) => ({ path: e.path, where: "coverage.exclude" })),
  ];
  for (const { path, where } of coverageRefs) {
    if (!exists(path)) {
      problems.push({
        code: "path.missing",
        target: path,
        message: `${where} のパスが core に無い`,
      });
    }
  }

  // (d) coverage の対象のファイルが、いずれかの機能に属する
  const include = assets.coverage.include.map(pathPattern);
  const exclude = assets.coverage.exclude.map((e) => pathPattern(e.path));
  const mapped = corePaths.map(pathPattern);
  const covered = input.coreFiles.filter(
    (f) => include.some((re) => re.test(f)) && !exclude.some((re) => re.test(f)),
  );
  for (const file of covered) {
    if (!mapped.some((re) => re.test(file))) {
      problems.push({
        code: "asset.orphan",
        target: file,
        message: "どの機能にも属さない（対応表に足すか、coverage.exclude に理由を付けて足す）",
      });
    }
  }
  return { listed, covered, problems };
}

/** core のファイル: 追跡中と、無視されていない未追跡（sync-core の --check と同じ範囲） */
export function listCoreFiles(root: string): string[] {
  const out = execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
  );
  return [...new Set(out.toString("utf8").split("\0").filter(Boolean))].sort();
}

function readFile(root: string, rel: string): string {
  try {
    return readFileSync(join(root, rel), "utf8");
  } catch (e) {
    throw new SpecFormatError(`${rel} を読めません: ${(e as Error).message}`);
  }
}

export function checkRoot(root: string): CheckResult {
  let coreFiles: string[];
  try {
    coreFiles = listCoreFiles(root);
  } catch (e) {
    throw new SpecFormatError(`git でファイルの一覧を取れません: ${(e as Error).message}`);
  }
  return checkSpecAssets({
    functionsMarkdown: readFile(root, FUNCTIONS_FILE),
    assetsYaml: readFile(root, ASSETS_FILE),
    coreFiles,
  });
}

const USAGE = `使い方: check-spec-assets [--root <core のパス>]

機能と資材の対応表（${ASSETS_FILE}）を、機能仕様書（${FUNCTIONS_FILE}）の機能一覧と core のファイルに照らして検査する。
不合格なら終了コード 1、読めない・形式の誤りは 2。`;

export function main(argv: string[]): number {
  let values: { root?: string; help?: boolean };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: { root: { type: "string" }, help: { type: "boolean", short: "h" } },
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
    result = checkRoot(root);
  } catch (e) {
    if (e instanceof SpecFormatError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
  for (const p of result.problems) console.log(`${p.code}\t${p.target}\t${p.message}`);
  console.log(
    `機能一覧 ${result.listed.length} 件、対象のファイル ${result.covered.length} 件、不一致 ${result.problems.length} 件`,
  );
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
