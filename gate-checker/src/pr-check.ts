// PR ごとの検査（docs/reference/process/gates.md の「PR ごとの検査」）のうち、成果物と判定記録の検査と、判定の後の成果物の変更の検査。
// 検査する段階と PR が変えた段階を求め、変えた段階の不合格だけを失敗にし、ほかは「再判定が要る段階」の警告にする（L188）。
// main への PR では、判定記録が base にある段階の成果物を変えて判定記録を変えていなければ失敗にする（L189）。

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { git, gitTop, runGit } from "./git.js";
import { formatText } from "./report.js";
import { afterGatePaths, loadRules, runGate } from "./run.js";
import { ConfigError, type Finding, type GateResult } from "./types.js";

export interface PrCheckOptions {
  /** 対象リポジトリのルート */
  root: string;
  rulesDir: string;
  /** 差分の起点（PR では base の先端、main への push では push の前のコミット） */
  base: string;
  /** PR を出すブランチ（`stage-<n>` ならその段階も検査し、不合格を失敗にする） */
  branch?: string;
  /** main への PR（判定の後の成果物の変更を検査する） */
  toMain?: boolean;
}

export type StageLevel = "pass" | "fail" | "warn";

export interface StageOutcome {
  stage: number;
  /** 検査した理由: 判定記録がある、PR を出すブランチの段階 */
  reasons: ("record" | "branch")[];
  /** PR が段階の成果物の置き場か判定記録を変えた */
  changed: boolean;
  level: StageLevel;
  result?: GateResult;
  /** 完了条件の読み込みの誤り */
  error?: string;
}

export interface PrCheckResult {
  /** 差分の起点（base と HEAD の分岐点） */
  mergeBase: string;
  /** PR が変えた段階 */
  changedStages: number[];
  stages: StageOutcome[];
  /** 判定の後の成果物の変更の検査を行ったか（main への PR だけ） */
  postGateChecked: boolean;
  postGate: Finding[];
  passed: boolean;
}

const STAGE_RE = "([1-9]|1[0-2])";
const DOCS = /^docs\/(\d{2})-[^/]+\//;
const RECORD = new RegExp(`^gates/gate-${STAGE_RE}\\.(md|result\\.json)$`);

/** 差分のファイルが属する段階（成果物の置き場 docs/<段階番号 2 桁>-<英名>/ か判定記録）。無ければ null */
export function stageOfPath(path: string): { stage: number; kind: "docs" | "record" } | null {
  const d = DOCS.exec(path);
  if (d?.[1]) {
    const n = Number(d[1]);
    return n >= 1 && n <= 12 ? { stage: n, kind: "docs" } : null;
  }
  const r = RECORD.exec(path);
  return r?.[1] ? { stage: Number(r[1]), kind: "record" } : null;
}

/** 作業ツリーにある判定記録 gates/gate-<n>.md の段階 */
function recordStages(root: string): number[] {
  const dir = join(root, "gates");
  if (!existsSync(dir)) return [];
  const re = new RegExp(`^gate-${STAGE_RE}\\.md$`);
  return readdirSync(dir)
    .map((f) => re.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number);
}

export function runPrCheck(options: PrCheckOptions): PrCheckResult {
  const { root, rulesDir } = options;
  if (gitTop(root) === null) throw new ConfigError(`git のリポジトリではありません: ${root}`);
  const base = git(root, ["rev-parse", "--verify", "--quiet", `${options.base}^{commit}`]);
  if (base === null) {
    throw new ConfigError(
      `差分の起点 ${options.base} がありません（CI では checkout の fetch-depth: 0 で履歴を取得する）`,
    );
  }
  const mergeBase = git(root, ["merge-base", base, "HEAD"]);
  if (mergeBase === null) throw new ConfigError(`${options.base} と HEAD の分岐点がありません`);
  const diff = git(root, ["diff", "--name-only", "--no-renames", mergeBase, "HEAD"]);
  if (diff === null) throw new ConfigError(`${options.base} からの差分を読めません`);
  const files = diff.split("\n").filter((f) => f !== "");

  const changed = new Set<number>();
  const docsChanged = new Map<number, string[]>();
  const recordChanged = new Set<number>();
  for (const f of files) {
    const s = stageOfPath(f);
    if (!s) continue;
    changed.add(s.stage);
    if (s.kind === "docs") docsChanged.set(s.stage, [...(docsChanged.get(s.stage) ?? []), f]);
    if (f === `gates/gate-${s.stage}.md`) recordChanged.add(s.stage);
  }

  const branchStage = new RegExp(`^stage-${STAGE_RE}$`).exec(options.branch ?? "")?.[1];
  const reasons = new Map<number, StageOutcome["reasons"]>();
  for (const n of recordStages(root)) reasons.set(n, ["record"]);
  if (branchStage) {
    const n = Number(branchStage);
    reasons.set(n, [...(reasons.get(n) ?? []), "branch"]);
  }

  // 前の段階の検査の結果を段階をまたいで使い回す（同じ段階を何度も検査しない）
  const previousCache = new Map<number, GateResult>();
  const stages: StageOutcome[] = [...reasons.keys()]
    .sort((a, b) => a - b)
    .map((stage) => {
      const why = reasons.get(stage) ?? [];
      const required = changed.has(stage) || why.includes("branch");
      try {
        const { result } = runGate({
          stage,
          root,
          rulesDir,
          record: true,
          write: false,
          previousCache,
        });
        const level: StageLevel = result.passed ? "pass" : required ? "fail" : "warn";
        return { stage, reasons: why, changed: changed.has(stage), level, result };
      } catch (e) {
        if (!(e instanceof ConfigError)) throw e;
        return {
          stage,
          reasons: why,
          changed: changed.has(stage),
          level: "fail",
          error: e.message,
        };
      }
    });

  const postGate: Finding[] = [];
  /** 段階の判定の後に作る成果物のパス（完了条件を読めなければ空。読めない理由は段階の検査が報告する） */
  const afterGate = (stage: number): Set<string> => {
    try {
      return new Set(afterGatePaths(loadRules(rulesDir, stage).rules));
    } catch (e) {
      if (e instanceof ConfigError) return new Set();
      throw e;
    }
  };
  if (options.toMain) {
    for (const [stage, all] of [...docsChanged].sort((a, b) => a[0] - b[0])) {
      const record = `gates/gate-${stage}.md`;
      if (recordChanged.has(stage)) continue;
      // 判定の後に作る成果物（例: 段階 12 のリリース記録）の変更は再判定を求めない（L377）
      const paths = all.filter((p) => !afterGate(stage).has(p));
      if (paths.length === 0) continue;
      if (!runGit(root, ["cat-file", "-e", `${mergeBase}:${record}`]).ok) continue;
      const shown =
        paths.slice(0, 5).join("、") + (paths.length > 5 ? ` ほか ${paths.length - 5} 件` : "");
      postGate.push({
        code: "pr.rejudge.required",
        severity: "error",
        message: `判定済みの段階 ${stage} の成果物を変えていますが、判定記録 ${record} を変えていません（${shown}）。成果物の変更は、作業ブランチ stage-${stage} で再判定して判定の PR で main に入れる`,
        file: paths[0],
      });
    }
  }

  return {
    mergeBase,
    changedStages: [...changed].sort((a, b) => a - b),
    stages,
    postGateChecked: options.toMain === true,
    postGate,
    passed: stages.every((s) => s.level !== "fail") && postGate.length === 0,
  };
}

const LEVEL: Record<StageLevel, string> = {
  pass: "合格",
  fail: "不合格（失敗）",
  warn: "不合格（警告: 再判定が要る段階）",
};

const why = (s: StageOutcome) =>
  [
    s.reasons.includes("record") ? "判定記録がある" : "",
    s.reasons.includes("branch") ? "PR を出す作業ブランチ" : "",
    s.changed ? "PR が変えた" : "PR が変えていない",
  ]
    .filter(Boolean)
    .join("、");

const errorCodes = (s: StageOutcome) => [
  ...new Set(
    (s.result?.checks ?? []).flatMap((c) =>
      c.findings.filter((f) => f.severity === "error").map((f) => f.code),
    ),
  ),
];

/** 段階ごとの 1 行の説明（注釈と要約に使う） */
function stageMessage(s: StageOutcome): string {
  if (s.error) return `段階 ${s.stage} の完了条件を読めません: ${s.error}`;
  const codes = errorCodes(s);
  const head = `段階 ${s.stage}（${s.result?.gate} ${s.result?.title}）の成果物か判定記録が、今の完了条件に不合格（${codes.join("、") || "指摘なし"}）`;
  if (s.level === "warn") {
    return `${head}。この PR は段階 ${s.stage} の成果物と判定記録を変えていないため、失敗にしない。段階に共通の進め方の「再判定」で段階 ${s.stage} を再判定する`;
  }
  return head;
}

/** GitHub Actions の workflow command の値のエスケープ（公式ドキュメントの「Workflow commands」） */
const escapeData = (s: string) =>
  s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

export function formatPrCheck(result: PrCheckResult, options: { github?: boolean } = {}): string {
  const lines: string[] = [];
  const gh = options.github === true;
  lines.push(
    `gate-check --pr-check: 差分の起点 ${result.mergeBase.slice(0, 12)}、PR が変えた段階: ${result.changedStages.join(", ") || "なし"}`,
  );
  if (result.stages.length === 0) {
    lines.push(
      "判定記録（gates/gate-<n>.md）が無く、作業ブランチも stage-<n> ではないため、成果物と判定記録を検査しない",
    );
  }
  for (const s of result.stages) {
    lines.push(`段階 ${s.stage}: ${LEVEL[s.level]}（${why(s)}）`);
    if (gh && s.level !== "pass") {
      const command = s.level === "warn" ? "warning" : "error";
      const title =
        s.level === "warn" ? `再判定が要る段階: GATE-${s.stage}` : `GATE-${s.stage} が不合格`;
      lines.push(`::${command} title=${escapeProperty(title)}::${escapeData(stageMessage(s))}`);
    }
    const detail = s.error ?? (s.result ? formatText(s.result) : "");
    if (s.level !== "pass" && detail) {
      if (gh) lines.push(`::group::段階 ${s.stage} の検査の詳細`);
      lines.push(...detail.split("\n").map((l) => `  ${l}`));
      if (gh) lines.push("::endgroup::");
    }
  }
  if (result.postGateChecked) {
    lines.push(
      `判定の後の成果物の変更: ${result.postGate.length === 0 ? "合格" : "不合格（失敗）"}`,
    );
    for (const f of result.postGate) {
      lines.push(`  - ${f.severity} ${f.code} ${f.message}`);
      if (gh) {
        const props = `file=${escapeProperty(f.file ?? "")},title=${escapeProperty("判定の後の成果物の変更")}`;
        lines.push(`::error ${props}::${escapeData(f.message)}`);
      }
    }
  }
  const warned = result.stages.filter((s) => s.level === "warn").map((s) => s.stage);
  lines.push(
    `結果: ${result.passed ? "合格" : "不合格"}${warned.length ? `（再判定が要る段階: ${warned.join(", ")}）` : ""}`,
  );
  return lines.join("\n");
}

/** GitHub Actions のジョブの要約（GITHUB_STEP_SUMMARY）に足す Markdown */
export function summaryMarkdown(result: PrCheckResult): string {
  const lines = ["## gate-check（成果物と判定記録）", ""];
  if (result.stages.length > 0) {
    lines.push("| 段階 | 結果 | 検査した理由 | 説明 |", "|---|---|---|---|");
    for (const s of result.stages) {
      const msg = s.level === "pass" ? "" : stageMessage(s).replace(/\|/g, "\\|");
      lines.push(`| ${s.stage} | ${LEVEL[s.level]} | ${why(s)} | ${msg} |`);
    }
  } else {
    lines.push("判定記録が無く、作業ブランチも stage-<n> ではないため、検査しない");
  }
  if (result.postGateChecked) {
    lines.push("", `判定の後の成果物の変更: ${result.postGate.length === 0 ? "合格" : "不合格"}`);
    for (const f of result.postGate) lines.push(`- ${f.message}`);
  }
  const warned = result.stages.filter((s) => s.level === "warn").map((s) => s.stage);
  if (warned.length > 0) {
    lines.push(
      "",
      `再判定が要る段階: ${warned.join(", ")}。この PR の失敗にはしない。段階に共通の進め方（.ccsdd/docs/reference/process/common.md）の「再判定」で再判定する`,
    );
  }
  return `${lines.join("\n")}\n`;
}
