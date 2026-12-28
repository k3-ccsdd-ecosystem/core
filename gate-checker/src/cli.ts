#!/usr/bin/env node
// gate-check --stage <n> --root <repo-path> [--rules-dir <dir>] [--record | --subitem <ID>] [--no-write] [--json]
// gate-check --stage <n> --root <repo-path> --export-inputs <dir>
// gate-check --stage <n> --root <repo-path> --pr-body <file> --issue <file> [--request-issues <file>] [--defs-root <path> | --defs-ref <ref>] [--json]
// gate-check --pr-check --base <rev> [--branch <name>] [--main] [--github] --root <repo-path> [--json]
// gate-check --stage <n> --root <repo-path> --record-state

import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseIssueJson, parseRequestIssuesJson } from "./pr-body.js";
import { formatPrCheck, runPrCheck, summaryMarkdown } from "./pr-check.js";
import { recordState } from "./record-state.js";
import { formatText } from "./report.js";
import { runExportInputs, runGate, runPrBody } from "./run.js";
import { ConfigError } from "./types.js";
import { TOOL_VERSION } from "./version.js";

export const USAGE = `使い方: gate-check --stage <n> [--root <repo-path>] [オプション]
       gate-check --pr-check --base <rev> [--branch <name>] [--main] [--github] [--root <repo-path>]
       gate-check --stage <n> --record-state [--root <repo-path>]

段階 <n> の完了条件を対象リポジトリで検査し、gates/gate-<n>.result.json を書く。
不合格なら終了コード 1、引数・完了条件の誤りは 2。
--record では、判定が保留・No-Go なら成果物の不合格を合否に含めない。判定が規則の record.decisionsOmitted の値
（省略）なら、判定記録の記入欄・題・人の判定の項目だけを検査し、成果物と前の段階を検査しない。
--pr-check は、PR ごとの成果物と判定記録の検査を行う（--stage は要らない。結果 JSON は書かない）。
判定記録がある段階と --branch の stage-<n> の段階を --record で検査し、--base からの差分で変えた段階と
--branch の段階の不合格だけを失敗（終了コード 1）にする。ほかの段階の不合格は「再判定が要る段階」の警告にする。
--main では、判定記録が --base にある段階の成果物（docs/<段階番号 2 桁>-<英名>/）を変えて
判定記録を変えていなければ失敗にする。
--record-state は、origin/main と HEAD の gates/gate-<n>.md を比べて判定記録の状態を 1 語で出す
（none: どちらにも無い、merged: origin/main にあり HEAD と同じ、changed: HEAD にあり origin/main に無いか違う、
removed: origin/main にあり HEAD に無い）。取得はしない。出せれば 0、git のリポジトリでない・origin/main が無いなどは 2。

オプション:
  --stage <n>              段階番号（必須）
  --root <path>            対象リポジトリのルート（既定: カレントディレクトリ）
  --rules-dir <dir>        完了条件のディレクトリ（既定: この CLI の ../rules）
  --record                 判定記録 gates/gate-<n>.md も検査する（人の判定の記入後、CI で使う）
  --record-state           判定記録の状態（none、merged、changed、removed）を出す（--stage と --root とだけ使う。検査はしない）
  --subitem <ID>           合否を小項目 <ID> の成果物の検査と、その成果物の中の ID の指摘だけで決める（結果 JSON は書かない）
  --no-write               結果 JSON を書かない
  --json                   標準出力に結果 JSON を出す
  --export-inputs <dir>    入力記録の固定先を <dir>/<段階番号 2 桁>/<リポジトリ名>/<パス> に取り出す（検査はしない。取り出せなければ 1）
  --pr-body <file>         実装の PR の本文を検査する（--issue と併せて使う。成果物は検査しない）
  --issue <file>           Issue（gh issue view <番号> --json number,title,body の出力。comments も足すと依頼の取り込みの行を検査する）
  --request-issues <file>  --pr-body で、Issue のコメントの取り込みの行が指す依頼の Issue（gh issue view <番号> --json number,title,state,url の出力の配列）
  --defs-root <path>       --pr-body の ID の解決に、このディレクトリの成果物の定義も使う（例: 作業ブランチの取り出し先）
  --defs-ref <ref>         --pr-body の ID の解決に、--root のリポジトリの git の ref の成果物の定義も使う（例: origin/stage-<n>）
  --pr-check               PR ごとの成果物と判定記録の検査（下の 4 つと併せて使う）
  --base <rev>             差分の起点（PR では base の先端、main への push では push の前のコミット）
  --branch <name>          PR を出すブランチ（stage-<n> ならその段階も検査する）
  --main                   main への PR（判定の後の成果物の変更を検査する）
  --github                 GitHub Actions の注釈（::warning:: と ::error::）を出し、GITHUB_STEP_SUMMARY に要約を足す
  -h, --help              この説明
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

const isDir = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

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
  const prCheckOnly = [values.base, values.branch, values.main, values.github].some(
    (v) => v !== undefined,
  );
  if (values["pr-check"] || prCheckOnly) return mainPrCheck(values, io);
  const stage = Number(values.stage);
  if (!values.stage || !Number.isInteger(stage) || stage < 1 || stage > 12) {
    io.err(`--stage に 1〜12 の整数を指定してください\n\n${USAGE}`);
    return 2;
  }
  for (const key of ["defs-root", "defs-ref", "request-issues"] as const) {
    if (values[key] !== undefined && values["pr-body"] === undefined) {
      io.err(`--${key} は --pr-body と使います\n\n${USAGE}`);
      return 2;
    }
  }
  if (values["defs-root"] !== undefined && values["defs-ref"] !== undefined) {
    io.err(`--defs-root と --defs-ref は同時に指定できません\n\n${USAGE}`);
    return 2;
  }
  if (values["record-state"]) return mainRecordState(values, stage, io);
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
      const requestsFile = values["request-issues"];
      const defsRoot = values["defs-root"];
      if (defsRoot !== undefined && !isDir(defsRoot)) {
        throw new ConfigError(`--defs-root のディレクトリがありません: ${defsRoot}`);
      }
      const result = runPrBody({
        stage,
        root,
        rulesDir,
        defsRoot: defsRoot === undefined ? undefined : resolve(defsRoot),
        defsRef: values["defs-ref"],
        body: readArgFile(bodyFile, "--pr-body"),
        bodyFile,
        issue: parseIssueJson(readArgFile(issueFile, "--issue"), issueFile),
        requestIssues:
          requestsFile === undefined
            ? undefined
            : parseRequestIssuesJson(readArgFile(requestsFile, "--request-issues"), requestsFile),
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

type Values = ReturnType<typeof parse>["values"];

/** --pr-check（PR ごとの成果物と判定記録の検査） */
function mainPrCheck(values: Values, io: Io): number {
  if (!values["pr-check"] || values.base === undefined) {
    io.err(
      `--base、--branch、--main、--github は --pr-check と使い、--base は必須です\n\n${USAGE}`,
    );
    return 2;
  }
  const others = [
    "stage",
    "record",
    "record-state",
    "subitem",
    "no-write",
    "export-inputs",
    "pr-body",
    "issue",
    "request-issues",
    "defs-root",
    "defs-ref",
  ];
  if (others.some((k) => values[k as keyof Values] !== undefined)) {
    io.err(
      `--pr-check は ${others.map((k) => `--${k}`).join("、")} と同時に指定できません\n\n${USAGE}`,
    );
    return 2;
  }
  try {
    const result = runPrCheck({
      root: resolve(values.root ?? "."),
      rulesDir: resolve(values["rules-dir"] ?? defaultRulesDir()),
      base: values.base,
      branch: values.branch,
      toMain: values.main ?? false,
    });
    const github = values.github ?? false;
    io.out(values.json ? JSON.stringify(result, null, 2) : formatPrCheck(result, { github }));
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (github && summary) appendFileSync(summary, summaryMarkdown(result), "utf8");
    return result.passed ? 0 : 1;
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message);
      return 2;
    }
    throw e;
  }
}

/** --record-state（判定記録の状態。L220） */
function mainRecordState(values: Values, stage: number, io: Io): number {
  const allowed = new Set(["stage", "root", "record-state"]);
  const extra = Object.keys(values).filter(
    (k) => !allowed.has(k) && values[k as keyof Values] !== undefined,
  );
  if (extra.length > 0) {
    io.err(
      `--record-state は --stage と --root とだけ使います（${extra.map((k) => `--${k}`).join("、")}）\n\n${USAGE}`,
    );
    return 2;
  }
  try {
    io.out(recordState(resolve(values.root ?? "."), stage));
    return 0;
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
      "record-state": { type: "boolean" },
      subitem: { type: "string" },
      "no-write": { type: "boolean" },
      json: { type: "boolean" },
      "export-inputs": { type: "string" },
      "pr-body": { type: "string" },
      issue: { type: "string" },
      "request-issues": { type: "string" },
      "defs-root": { type: "string" },
      "defs-ref": { type: "string" },
      "pr-check": { type: "boolean" },
      base: { type: "string" },
      branch: { type: "string" },
      main: { type: "boolean" },
      github: { type: "boolean" },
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
