// 実装の PR の本文の検査（docs/reference/process/gates.md の「実装の PR の本文の検査」）: Refs: の行、ID の形式と解決、Issue の Refs: の継承、Closes #<番号>、依頼の取り込みの行（L434）。

import { finalize } from "./artifacts.js";
import type { IdClassifier } from "./ids.js";
import { parseMarkdown } from "./markdown.js";
import { type CheckResult, ConfigError, type Finding } from "./types.js";

/** Issue のコメント（gh issue view <番号> --json comments の要素のうち、検査が読む項目） */
export interface IssueComment {
  body: string;
  authorAssociation?: string;
}

/** gh issue view <番号> --json number,title,body（依頼の取り込みを検査するときは ,comments も）の出力 */
export interface IssueJson {
  number: number;
  title?: string;
  body: string;
  /** 無ければ依頼の取り込みを検査しない（コメントを渡さない呼び出し方） */
  comments?: IssueComment[];
}

/** 依頼の Issue（gh issue view <番号> --json number,title,state,url の出力） */
export interface RequestIssueJson {
  number: number;
  title: string;
  state: string;
  url: string;
}

function parseJson(text: string, option: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${option} のファイルを JSON として読めません: ${file}: ${String(e)}`);
  }
}

export function parseIssueJson(text: string, file: string): IssueJson {
  const d = parseJson(text, "--issue", file) as
    | (Partial<Omit<IssueJson, "comments">> & { comments?: unknown })
    | null;
  if (!d || !Number.isInteger(d.number) || typeof d.body !== "string") {
    throw new ConfigError(
      `--issue のファイルに number（整数）と body（文字列）が必要です（gh issue view <番号> --json number,title,body の出力）: ${file}`,
    );
  }
  const issue: IssueJson = { number: d.number as number, title: d.title, body: d.body };
  if (d.comments === undefined) return issue;
  if (!Array.isArray(d.comments)) {
    throw new ConfigError(
      `--issue のファイルの comments が配列ではありません（gh issue view <番号> --json number,title,body,comments の出力）: ${file}`,
    );
  }
  // 本文が文字列でない要素は読まない
  issue.comments = d.comments.flatMap((c: unknown) => {
    const x = c as Partial<IssueComment> | null;
    if (!x || typeof x.body !== "string") return [];
    return [
      {
        body: x.body,
        authorAssociation:
          typeof x.authorAssociation === "string" ? x.authorAssociation : undefined,
      },
    ];
  });
  return issue;
}

export function parseRequestIssuesJson(text: string, file: string): RequestIssueJson[] {
  const d = parseJson(text, "--request-issues", file);
  const valid = (x: unknown): x is RequestIssueJson => {
    const r = x as Partial<RequestIssueJson> | null;
    return (
      !!r &&
      Number.isInteger(r.number) &&
      typeof r.title === "string" &&
      typeof r.state === "string" &&
      typeof r.url === "string"
    );
  };
  if (!Array.isArray(d) || !d.every(valid)) {
    throw new ConfigError(
      `--request-issues のファイルは、要素が number（整数）、title、state、url（文字列）を持つ配列にしてください（gh issue view <番号> --json number,title,state,url の出力の配列）: ${file}`,
    );
  }
  return d.map((r) => ({ number: r.number, title: r.title, state: r.state, url: r.url }));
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

/** 指示として読むコメントの書き手（docs/reference/process/common.md の「Issue の書き手」。L244） */
const TRUSTED_AUTHORS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
/** コメントの取り込みの行: 行頭が「<語>依頼の取り込み: #<番号>」（例: インフラの依頼の取り込み: #27） */
const INTAKE_COMMENT = /^\s*\S*依頼の取り込み\s*[:：]\s*(#\d+.*)$/;
/** 取り込みの行の先頭から続く #<番号>（区切りは空白、カンマ、読点） */
const NEXT_NUMBER = /^[\s,、，]*#(\d+)/;
/** PR の本文の依頼の取り込みの行: 依頼の取り込み: <依頼の Issue の題の ID> <依頼の Issue の URL> */
const INTAKE_LINE = /^\s*依頼の取り込み\s*[:：]\s*(\S+)\s+(\S+)/;

/**
 * 書き手の条件に合うコメントの取り込みの行が指す Issue 番号（出てきた順、重複なし）。
 * 行の「:」の後に並ぶ #<番号> を、#<番号> でない語の前まで読む
 */
export function intakeNumbers(comments: IssueComment[]): number[] {
  const found = new Set<number>();
  for (const c of comments) {
    if (!TRUSTED_AUTHORS.has(c.authorAssociation ?? "")) continue;
    for (const l of bodyLines(c.body)) {
      const m = INTAKE_COMMENT.exec(l.text);
      if (!m) continue;
      let rest = m[1] ?? "";
      let n = NEXT_NUMBER.exec(rest);
      while (n) {
        found.add(Number(n[1]));
        rest = rest.slice(n[0].length);
        n = NEXT_NUMBER.exec(rest);
      }
    }
  }
  return [...found];
}

/** Issue の題の先頭の「<ID>:」の ID（ID の形式でなければ null） */
function titleId(title: string, ids: IdClassifier): string | null {
  const m = /^\s*([^\s:：]+)\s*[:：]/.exec(title);
  return m?.[1] !== undefined && ids.classify(m[1]) !== null ? m[1] : null;
}

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/** 依頼の取り込みの行の検査（コメントの無い Issue では行わない） */
function intakeFindings(
  body: string,
  comments: IssueComment[],
  requests: RequestIssueJson[],
  ids: IdClassifier,
  err: (code: string, message: string, line?: number) => Finding,
): Finding[] {
  const findings: Finding[] = [];
  const lines = bodyLines(body).flatMap((l) => {
    const m = INTAKE_LINE.exec(l.text);
    return m ? [{ id: m[1] ?? "", url: m[2] ?? "", line: l.line }] : [];
  });
  for (const n of intakeNumbers(comments)) {
    const r = requests.find((x) => x.number === n);
    if (r === undefined) {
      findings.push(
        err(
          "pr.intake.unknown",
          `取り込みの行が指す依頼の Issue #${n} の番号、題、状態、URL が渡されていません（--request-issues）`,
        ),
      );
      continue;
    }
    if (r.state.toUpperCase() !== "OPEN") continue;
    const id = titleId(r.title, ids);
    const matched = lines.filter((l) => sameUrl(l.url, r.url));
    if (matched.length === 0) {
      findings.push(
        err(
          "pr.intake.missing",
          `取り込む依頼の Issue #${r.number} の「依頼の取り込み: ${id ?? "<題の ID>"} ${r.url}」の行がありません`,
        ),
      );
    } else if (id === null || !matched.some((l) => l.id === id)) {
      for (const l of matched) {
        findings.push(
          err(
            "pr.intake.id",
            id === null
              ? `依頼の Issue #${r.number} の題が「<ID>:」で始まらないため、依頼の取り込みの行の ${l.id} と照らせません`
              : `依頼の取り込みの ${l.id} が、依頼の Issue #${r.number} の題の ID ${id} と違います`,
            l.line,
          ),
        );
      }
    }
  }
  return findings;
}

export function checkPrBody(
  body: string,
  issue: IssueJson,
  ids: IdClassifier,
  isResolved: (id: string) => boolean,
  loadProblems: Finding[],
  file: string,
  requests: RequestIssueJson[] = [],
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

  const checks = [
    check("pr:refs", "PR 本文の Refs:", refsFindings),
    check("pr:resolve", "Refs: の ID の解決", resolveFindings),
    check("pr:inherit", "Issue の Refs: の継承", inherit),
    check("pr:closes", "Closes #<番号>", closes),
  ];
  if (issue.comments !== undefined) {
    checks.push(
      check(
        "pr:intake",
        "依頼の取り込みの行",
        intakeFindings(body, issue.comments, requests, ids, err),
      ),
    );
  }
  return checks;
}
