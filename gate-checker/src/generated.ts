// 生成物の生成元の検査（generated[]）: 先頭の `生成元: <リポジトリ> <コミット> <パス>` を入力記録の行と比べる。

import { finalize } from "./artifacts.js";
import { exists, readText } from "./files.js";
import type { CheckResult, GeneratedRule } from "./types.js";

/** 入力記録の行のうち、生成元と比べる値 */
export interface PinnedSource {
  repo: string;
  commit: string;
  path: string;
}

/** 生成元の行を探す先頭の行数（生成物の先頭のコメント） */
const HEAD_LINES = 20;

const SOURCE_LINE = /生成元:\s*(\S+)\s+(\S+)\s+(\S+)/u;

/** 先頭の行の `生成元: <リポジトリ> <コミット> <パス>`（無ければ null） */
export function readGeneratedSource(text: string): (PinnedSource & { line: number }) | null {
  const lines = text.split(/\r?\n/).slice(0, HEAD_LINES);
  for (const [i, l] of lines.entries()) {
    const m = SOURCE_LINE.exec(l);
    if (m) return { repo: m[1] ?? "", commit: m[2] ?? "", path: m[3] ?? "", line: i + 1 };
  }
  return null;
}

/**
 * 生成物 1 件の生成元の検査。pinned は入力記録の「入力」が rule.input の行（無ければ入力記録の検査が報告するため、検査しない）
 */
export function checkGenerated(
  root: string,
  rule: GeneratedRule,
  pinned: PinnedSource | undefined,
  gate: boolean,
): CheckResult {
  const result: CheckResult = {
    id: `generated:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.path,
    status: "pass",
    findings: [],
  };
  if (rule.gateOnly && !gate) {
    result.status = "skip";
    result.reason = "判定でだけ行う検査";
    return result;
  }
  if (pinned === undefined) {
    result.status = "skip";
    result.reason = `入力記録に「${rule.input}」の行が無い`;
    return result;
  }
  const err = (code: string, message: string, line?: number) =>
    result.findings.push({ code, severity: "error", message, file: rule.path, line });
  if (!exists(root, rule.path)) {
    err("generated.missing", `${rule.title}（${rule.path}）がありません`);
    return finalize(result);
  }
  const source = readGeneratedSource(readText(root, rule.path));
  if (source === null) {
    err(
      "generated.source.missing",
      `${rule.path} の先頭に「生成元: <リポジトリ> <コミット> <パス>」の行がありません`,
    );
    return finalize(result);
  }
  const want = `${pinned.repo} ${pinned.commit} ${pinned.path}`;
  const got = `${source.repo} ${source.commit} ${source.path}`;
  if (got !== want) {
    err(
      "generated.source.mismatch",
      `${rule.path} の生成元「${got}」が、入力記録の「${rule.input}」の行「${want}」と違います。生成物を作り直す`,
      source.line,
    );
  }
  return finalize(result);
}
