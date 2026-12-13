// 実装の PR の本文の検査（docs/reference/process/gates.md の「実装の PR の本文の検査」）: Refs: の行、ID の形式と解決、Issue の Refs: の継承、Closes #<番号>。

import { finalize } from "./artifacts.js";
import type { IdClassifier } from "./ids.js";
import { parseMarkdown } from "./markdown.js";
import { type CheckResult, ConfigError, type Finding } from "./types.js";

/** gh issue view <番号> --json number,title,body の出力 */
export interface IssueJson {
  number: number;
  title?: string;
  body: string;
}

export function parseIssueJson(text: string, file: string): IssueJson {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`--issue のファイルを JSON として読めません: ${file}: ${String(e)}`);
  }
  const d = data as Partial<IssueJson> | null;
  if (!d || !Number.isInteger(d.number) || typeof d.body !== "string") {
    throw new ConfigError(
      `--issue のファイルに number（整数）と body（文字列）が必要です（gh issue view <番号> --json number,title,body の出力）: ${file}`,
    );
  }
  return { number: d.number as number, title: d.title, body: d.body };
}

interface Line {
  text: string;
  line: number;
}

/** HTML コメントとコードブロックの外の行 */
function bodyLines(text: string): Line[] {
  const doc = parseMarkdown(text);
  return doc.lines.map((t, i) => ({ text: t, line: i + 1 })).filter((_, i) => !doc.inFence[i]);
}

const REFS = /^\s*Refs\s*[:：](.*)$/;
const CLOSES = /^\s*Closes\s+#(\d+)\b/i;

/** Refs: の行の要素（半角スペース区切り。読点とカンマも区切りとして扱う） */
export function refsOf(text: string): { pieces: { id: string; line: number }[]; lines: number } {
  const pieces: { id: string; line: number }[] = [];
  let lines = 0;
  for (const l of bodyLines(text)) {
    const m = REFS.exec(l.text);
    if (!m) continue;
    lines++;
    for (const p of (m[1] ?? "").split(/[\s,、，]+/))
      if (p !== "") pieces.push({ id: p, line: l.line });
  }
  return { pieces, lines };
}

export function checkPrBody(
  body: string,
  issue: IssueJson,
  ids: IdClassifier,
  isResolved: (id: string) => boolean,
  loadProblems: Finding[],
  file: string,
): CheckResult[] {
  const check = (id: string, title: string, findings: Finding[]): CheckResult =>
    finalize({ id, title, target: file, status: "pass", findings });
  const err = (code: string, message: string, line?: number): Finding => ({
    code,
    severity: "error",
    message,
    file,
    line,
  });

  const pr = refsOf(body);
  const refsFindings: Finding[] = [];
  const valid: { id: string; line: number }[] = [];
  if (pr.lines === 0) refsFindings.push(err("pr.refs.missing", "本文に Refs: の行がありません"));
  else if (pr.pieces.length === 0)
    refsFindings.push(err("pr.refs.missing", "Refs: に ID がありません"));
  for (const p of pr.pieces) {
    if (ids.classify(p.id) === null) {
      refsFindings.push(
        err("pr.refs.format", `Refs: の ${p.id} が ID の形式ではありません`, p.line),
      );
    } else valid.push(p);
  }

  const resolveFindings: Finding[] = [
    ...loadProblems.map((f) => ({ ...f, severity: "warning" as const })),
  ];
  for (const p of valid) {
    if (!isResolved(p.id)) {
      resolveFindings.push(
        err("pr.refs.unresolved", `Refs: の ID ${p.id} が定義されていません`, p.line),
      );
    }
  }

  const have = new Set(valid.map((p) => p.id));
  const inherit: Finding[] = [];
  const issueRefs = refsOf(issue.body).pieces.filter((p) => ids.classify(p.id) !== null);
  for (const id of new Set(issueRefs.map((p) => p.id))) {
    if (!have.has(id)) {
      inherit.push(
        err(
          "pr.refs.inherit",
          `Issue #${issue.number} の Refs: の ${id} が PR の Refs: にありません`,
        ),
      );
    }
  }

  const closes: Finding[] = [];
  const closing = bodyLines(body).flatMap((l) => {
    const m = CLOSES.exec(l.text);
    return m ? [{ number: Number(m[1]), line: l.line }] : [];
  });
  if (closing.length === 0) {
    closes.push(err("pr.closes.missing", `本文に Closes #${issue.number} の行がありません`));
  }
  for (const c of closing) {
    if (c.number !== issue.number) {
      closes.push(
        err(
          "pr.closes.mismatch",
          `Closes #${c.number} が Issue #${issue.number} と違います`,
          c.line,
        ),
      );
    }
  }

  return [
    check("pr:refs", "PR 本文の Refs:", refsFindings),
    check("pr:resolve", "Refs: の ID の解決", resolveFindings),
    check("pr:inherit", "Issue の Refs: の継承", inherit),
    check("pr:closes", "Closes #<番号>", closes),
  ];
}
