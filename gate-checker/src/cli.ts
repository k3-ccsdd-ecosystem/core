#!/usr/bin/env node
// gate-check --stage <n> --root <repo-path> [--rules-dir <dir>] [--record | --subitem <ID>] [--no-write] [--json]
// gate-check --stage <n> --root <repo-path> --export-inputs <dir>
// gate-check --stage <n> --root <repo-path> --pr-body <file> --issue <file> [--json]

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseIssueJson } from "./pr-body.js";
import { formatText } from "./report.js";
import { runExportInputs, runGate, runPrBody } from "./run.js";
import { ConfigError } from "./types.js";
import { TOOL_VERSION } from "./version.js";

export const USAGE = `使い方: gate-check --stage <n> [--root <repo-path>] [オプション]

段階 <n> の完了条件を対象リポジトリで検査し、gates/gate-<n>.result.json を書く。
不合格なら終了コード 1、引数・完了条件の誤りは 2。
--record では、判定が保留・No-Go なら成果物の不合格を合否に含めない。

オプション:
  --stage <n>              段階番号（必須）
  --root <path>            対象リポジトリのルート（既定: カレントディレクトリ）
  --rules-dir <dir>        完了条件のディレクトリ（既定: この CLI の ../rules）
  --record                 判定記録 gates/gate-<n>.md も検査する（人の判定の記入後、CI で使う）
  --subitem <ID>           合否を小項目 <ID> の成果物の検査と、その成果物の中の ID の指摘だけで決める（結果 JSON は書かない）
  --no-write               結果 JSON を書かない
  --json                   標準出力に結果 JSON を出す
  --export-inputs <dir>    入力記録の固定先を <dir>/<段階番号 2 桁>/<リポジトリ名>/<パス> に取り出す（検査はしない。取り出せなければ 1）
  --pr-body <file>         実装の PR の本文を検査する（--issue と併せて使う。成果物は検査しない）
  --issue <file>           Issue（gh issue view <番号> --json number,title,body の出力）
  -h, --help               この説明
  -v, --version            バージョン

入力記録の固定先は https://github.com/<リポジトリ>.git から取得する（環境変数 CCSDD_INPUTS_BASE_URL で URL の先頭を差し替えられる）。`;

/** この CLI のファイルの位置から rules/ を求める（core では src/ または dist/ の隣） */
export function defaultRulesDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "rules");
}

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

function readArgFile(path: string, option: string): string {
  if (!existsSync(path)) throw new ConfigError(`${option} のファイルがありません: ${path}`);
  return readFileSync(path, "utf8");
}

export function main(argv: string[], io: Io = { out: console.log, err: console.error }): number {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    io.out(USAGE);
    return 0;
  }
  if (values.version) {
    io.out(TOOL_VERSION);
    return 0;
  }
  const stage = Number(values.stage);
  if (!values.stage || !Number.isInteger(stage) || stage < 1 || stage > 12) {
    io.err(`--stage に 1〜12 の整数を指定してください\n\n${USAGE}`);
    return 2;
  }
  const prMode = values["pr-body"] !== undefined || values.issue !== undefined;
  const exportMode = values["export-inputs"] !== undefined;
  const exclusive = [prMode, exportMode, values.record === true, values.subitem !== undefined];
  if (exclusive.filter(Boolean).length > 1) {
    io.err(`--pr-body、--export-inputs、--record、--subitem は同時に指定できません\n\n${USAGE}`);
    return 2;
  }
  if (prMode && (values["pr-body"] === undefined || values.issue === undefined)) {
    io.err(`--pr-body と --issue は併せて指定してください\n\n${USAGE}`);
    return 2;
  }
  const root = resolve(values.root ?? ".");
  const rulesDir = resolve(values["rules-dir"] ?? defaultRulesDir());
  try {
    if (exportMode) {
      const r = runExportInputs({
        stage,
        root,
        rulesDir,
        outDir: resolve(values["export-inputs"] ?? ""),
      });
      for (const e of r.exported) {
        io.out(`取り出し: ${e.repo}@${e.commit.slice(0, 7)} → ${e.dir}（${e.files} ファイル）`);
      }
      for (const e of r.errors) io.err(`取り出せません: ${e}`);
      return r.errors.length === 0 ? 0 : 1;
    }
    if (prMode) {
      const bodyFile = values["pr-body"] ?? "";
      const issueFile = values.issue ?? "";
      const result = runPrBody({
        stage,
        root,
        rulesDir,
        body: readArgFile(bodyFile, "--pr-body"),
        bodyFile,
        issue: parseIssueJson(readArgFile(issueFile, "--issue"), issueFile),
      });
      io.out(values.json ? JSON.stringify(result, null, 2) : formatText(result));
      return result.passed ? 0 : 1;
    }
    const { result, written } = runGate({
      stage,
      root,
      rulesDir,
      record: values.record ?? false,
      write: !(values["no-write"] ?? false),
      subitem: values.subitem,
    });
    io.out(values.json ? JSON.stringify(result, null, 2) : formatText(result, written));
    return result.passed ? 0 : 1;
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      stage: { type: "string" },
      root: { type: "string" },
      "rules-dir": { type: "string" },
      record: { type: "boolean" },
      subitem: { type: "string" },
      "no-write": { type: "boolean" },
      json: { type: "boolean" },
      "export-inputs": { type: "string" },
      "pr-body": { type: "string" },
      issue: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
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
