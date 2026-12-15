// 段階 12 のリリース計画の手順とデプロイの workflow の整合（L375）と、判定の後のリリース記録の実施のコミットの照合（L377、L378）
// （docs/reference/process/gates.md の「段階 12 の完了条件」）。

import { parse as parseYaml } from "yaml";
import { finalize, readColumn, tableWith } from "./artifacts.js";
import { exists, readText } from "./files.js";
import { git, readBlobs, runGit } from "./git.js";
import { findFields, type MarkdownDoc, parseMarkdown, unquoteCell } from "./markdown.js";
import type { CellRef, CheckResult, Finding, ReleaseRule, WorkflowRule } from "./types.js";

const isPlaceholder = (v: string) => /\{\{[^{}]*\}\}/.test(v);
/** セルの値の並び（` を外し、読点・カンマ・空白で区切る） */
const items = (v: string) =>
  v
    .replace(/`/g, "")
    .split(/[、,，\s]+/)
    .filter((x) => x !== "");
const sameSet = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));
const shown = (s: Iterable<string>) => [...s].sort().join("、") || "なし";

/** 文書の節の表で、列 key.column の値が key.equals の行の列 column の値（前後の ` を外す）。無ければ undefined */
function cellIn(doc: MarkdownDoc, ref: CellRef): string | undefined {
  const table = tableWith(doc, ref.section, [ref.key.column, ref.column]);
  if (!table) return undefined;
  const ki = table.header.indexOf(ref.key.column);
  const vi = table.header.indexOf(ref.column);
  const row = table.rows.find((r) => unquoteCell(r.cells[ki] ?? "") === ref.key.equals);
  return row ? unquoteCell(row.cells[vi] ?? "") : undefined;
}

interface Workflow {
  /** on.workflow_dispatch があるか */
  dispatch: boolean;
  inputs: Set<string>;
  jobs: Set<string>;
  /** environment を持つ job */
  environmentJobs: Set<string>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** workflow の YAML の手動の起動の入力と job。読めなければ理由 */
export function readWorkflow(text: string): Workflow | { error: string } {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    return { error: String(e instanceof Error ? e.message : e).split("\n")[0] ?? "" };
  }
  if (!isObject(data)) return { error: "YAML の最上位がマップではありません" };
  const on = data.on;
  const dispatch =
    on === "workflow_dispatch" ||
    (Array.isArray(on) && on.includes("workflow_dispatch")) ||
    (isObject(on) && "workflow_dispatch" in on);
  const wd = isObject(on) ? on.workflow_dispatch : undefined;
  const inputs = new Set(isObject(wd) && isObject(wd.inputs) ? Object.keys(wd.inputs) : []);
  const jobs = isObject(data.jobs) ? data.jobs : {};
  const environmentJobs = new Set(
    Object.entries(jobs)
      .filter(([, j]) => isObject(j) && j.environment !== undefined && j.environment !== null)
      .map(([name]) => name),
  );
  return { dispatch, inputs, jobs: new Set(Object.keys(jobs)), environmentJobs };
}

/** 手順とデプロイの workflow の整合（判定と小項目の機械チェックで行う） */
export function checkWorkflow(root: string, rule: WorkflowRule): CheckResult {
  const findings: Finding[] = [];
  const result: CheckResult = {
    id: `workflow:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.file,
    status: "pass",
    findings,
  };
  const c = rule.columns;
  // 文書・節・表の欠落は、成果物の検査が報告する
  const table = exists(root, rule.file)
    ? tableWith(parseMarkdown(readText(root, rule.file)), rule.section, [
        c.operation,
        c.workflow,
        c.inputs,
        c.job,
      ])
    : undefined;
  if (!table) {
    result.status = "skip";
    result.reason = `${rule.file} の節「${rule.section}」の表が無い`;
    return result;
  }
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file: rule.file, line });
  const col = (row: { cells: string[] }, name: string) =>
    unquoteCell(row.cells[table.header.indexOf(name)] ?? "");

  // デプロイ手順の「workflow」に書いた workflow のパス（8-7 の文書が無ければ比べない）
  const known = new Set(
    (readColumn(root, rule.workflowFrom) ?? []).flatMap((v) =>
      [...v.matchAll(/[^\s`'"（）()、,，]+\.ya?ml/g)].map((m) => m[0]),
    ),
  );
  const ops = rule.operations;
  const rows = table.rows.map((r) => ({
    op: col(r, c.operation),
    workflow: col(r, c.workflow),
    inputs: col(r, c.inputs),
    job: col(r, c.job),
    line: r.line,
  }));
  if (rows.some((r) => [r.op, r.workflow, r.inputs, r.job].some(isPlaceholder))) {
    // 記入欄の残りは placeholder.remaining が報告する
    return finalize(result);
  }
  for (const [op, name] of [
    [ops.dispatch, "起動"],
    [ops.smoke, "疎通"],
  ] as const) {
    if (!rows.some((r) => r.op === op)) {
      err(
        "workflow.step.missing",
        `節「${rule.section}」の表に、${c.operation}が「${op}」の行（${name}）がありません`,
        table.line,
      );
    }
  }

  const byWorkflow = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.workflow === "" || r.workflow === "—") continue;
    if (known.size > 0 && !known.has(r.workflow)) {
      err(
        "workflow.path",
        `節「${rule.section}」の表の${c.workflow}「${r.workflow}」が、${rule.workflowFrom.file} の「${rule.workflowFrom.column}」の workflow（${shown(known)}）にありません`,
        r.line,
      );
    }
    byWorkflow.set(r.workflow, [...(byWorkflow.get(r.workflow) ?? []), r]);
  }
  const envValue = rule.environment ? readCellFile(root, rule.environment.cell) : undefined;

  for (const [path, list] of byWorkflow) {
    const first = list[0]?.line;
    if (!exists(root, path)) {
      err("workflow.missing", `workflow ${path} がありません`, first);
      continue;
    }
    const wf = readWorkflow(readText(root, path));
    if ("error" in wf) {
      err("workflow.parse", `workflow ${path} を YAML として読めません（${wf.error}）`, first);
      continue;
    }
    for (const r of list.filter((x) => x.op === ops.dispatch)) {
      if (!wf.dispatch) {
        err("workflow.dispatch", `workflow ${path} に on.workflow_dispatch がありません`, r.line);
        continue;
      }
      const given = new Map(
        items(r.inputs === "—" ? "" : r.inputs).map((x) => {
          const at = x.indexOf("=");
          return at < 0 ? [x, ""] : [x.slice(0, at), x.slice(at + 1)];
        }),
      );
      if (!sameSet(new Set(given.keys()), wf.inputs)) {
        err(
          "workflow.inputs",
          `起動の行の${c.inputs}の名前（${shown(given.keys())}）が、${path} の on.workflow_dispatch.inputs（${shown(wf.inputs)}）と違います`,
          r.line,
        );
      }
      const env = rule.environment;
      const value = env ? given.get(env.input) : undefined;
      if (
        env &&
        value !== undefined &&
        envValue !== undefined &&
        !isPlaceholder(envValue) &&
        !(env.exempt ?? []).includes(envValue) &&
        value !== envValue
      ) {
        err(
          "workflow.environment",
          `起動の行の入力 ${env.input} の値「${value}」が、${env.cell.file} の節「${env.cell.section}」の「${env.cell.key.equals}」（${envValue}）と違います`,
          r.line,
        );
      }
    }
    const approved = new Set(
      list.filter((x) => x.op === ops.approve).flatMap((x) => items(x.job === "—" ? "" : x.job)),
    );
    if (!sameSet(approved, wf.environmentJobs)) {
      err(
        "workflow.approvals",
        `承認の行の${c.job}（${shown(approved)}）が、${path} の environment を持つ job（${shown(wf.environmentJobs)}）と違います`,
        first,
      );
    }
    for (const r of list.filter((x) => x.op === ops.smoke)) {
      const jobs = items(r.job === "—" ? "" : r.job);
      if (jobs.length === 0) {
        err("workflow.job.missing", `疎通の行に${c.job}がありません`, r.line);
      }
      for (const j of jobs.filter((x) => !wf.jobs.has(x))) {
        err("workflow.job.missing", `疎通の行の job ${j} が ${path} にありません`, r.line);
      }
    }
  }
  return finalize(result);
}

function readCellFile(root: string, ref: CellRef): string | undefined {
  return exists(root, ref.file) ? cellIn(parseMarkdown(readText(root, ref.file)), ref) : undefined;
}

/** origin の GitHub のリポジトリ（<組織>/<リポジトリ>）。GitHub でなければ undefined */
function originRepo(root: string): string | undefined {
  const url = git(root, ["remote", "get-url", "origin"]);
  const m = url ? /github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url) : null;
  return m?.[1];
}

/** 判定の後の実施の記録（ファイルがあるときだけ。判定と小項目の機械チェックで行う） */
export function checkRelease(root: string, rule: ReleaseRule): CheckResult {
  const findings: Finding[] = [];
  const result: CheckResult = {
    id: `release:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.file,
    status: "pass",
    findings,
  };
  const skip = (reason: string) => {
    result.status = "skip";
    result.reason = reason;
    return result;
  };
  if (!exists(root, rule.file)) return skip("判定の後に作る成果物で、ファイルが無い");
  const table = tableWith(parseMarkdown(readText(root, rule.file)), rule.section, ["項目", "値"]);
  // 節・表・行の欠落と値の形の誤りは、成果物の検査が報告する
  if (!table) return skip(`節「${rule.section}」の表が無い`);
  const value = new Map<string, { v: string; line: number }>();
  for (const r of table.rows) {
    const item = unquoteCell(r.cells[table.header.indexOf("項目")] ?? "");
    if (!value.has(item))
      value.set(item, { v: unquoteCell(r.cells[table.header.indexOf("値")] ?? ""), line: r.line });
  }
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file: rule.file, line });

  if (rule.runUrl !== undefined) {
    const run = value.get(rule.runUrl);
    const repo = originRepo(root);
    const prefix = `https://github.com/${repo}/actions/runs/`;
    if (run && repo && !run.v.toLowerCase().startsWith(prefix.toLowerCase())) {
      err(
        "release.run.repo",
        `「${rule.runUrl}」の ${run.v} が、このリポジトリ（${repo}）の GitHub Actions の実行の URL ではありません`,
        run.line,
      );
    }
  }

  const c = value.get(rule.commit);
  if (!c || !/^[0-9a-f]{40}$/.test(c.v)) return finalize(result);
  // 対象の検査（record.target）と同じく、ルートが git の作業ツリーのトップでなければ検査しない
  if (git(root, ["rev-parse", "--show-prefix"]) !== "") {
    return skip("git の作業ツリーのトップでないため、実施のコミットを読めない");
  }
  const commit = git(root, ["rev-parse", "--verify", "--quiet", `${c.v}^{commit}`]);
  if (commit === null || !runGit(root, ["merge-base", "--is-ancestor", commit, "HEAD"]).ok) {
    err(
      "release.commit",
      `「${rule.commit}」のコミット ${c.v} が HEAD の履歴にありません（実施の実行のコミットは main の履歴にある）`,
      c.line,
    );
    return finalize(result);
  }
  const blobs = readBlobs(root, commit, [
    rule.record.path,
    ...rule.same.map((s) => s.cell.file),
    ...(rule.inputs ?? []).map((i) => i.file),
  ]);
  const docAt = (path: string) => {
    const b = blobs.get(path);
    return b ? parseMarkdown(b.toString("utf8")) : undefined;
  };
  const at = `実施のコミット ${c.v.slice(0, 12)}`;

  const record = docAt(rule.record.path);
  const decision = record ? (findFields(record, "判定")[0]?.value ?? "") : undefined;
  if (decision === undefined) {
    err("release.record.missing", `${at}に判定記録 ${rule.record.path} がありません`, c.line);
  } else if (!rule.record.decisions.includes(decision)) {
    err(
      "release.record.decision",
      `${at}の ${rule.record.path} の判定が「${decision || "（なし）"}」です（${rule.record.decisions.join(" か ")} が必要）`,
      c.line,
    );
  }

  for (const s of rule.same) {
    const mine = value.get(s.item);
    if (!mine) continue;
    const doc = docAt(s.cell.file);
    const theirs = doc ? cellIn(doc, s.cell) : undefined;
    if (theirs === undefined) {
      err(
        "release.source.missing",
        `${at}の ${s.cell.file} の節「${s.cell.section}」に「${s.cell.key.equals}」の行がありません`,
        mine.line,
      );
    } else if (mine.v !== theirs) {
      err(
        "release.mismatch",
        `「${s.item}」の「${mine.v}」が、${at}の ${s.cell.file} の節「${s.cell.section}」の「${s.cell.key.equals}」（${theirs}）と違います`,
        mine.line,
      );
    }
  }
  for (const i of rule.inputs ?? []) {
    const mine = value.get(i.item);
    if (!mine) continue;
    const doc = docAt(i.file);
    const pinned = doc
      ? cellIn(doc, {
          file: i.file,
          section: "固定する参照先",
          key: { column: "入力", equals: i.input },
          column: "コミット",
        })
      : undefined;
    if (pinned === undefined) {
      err(
        "release.source.missing",
        `${at}の入力記録 ${i.file} に「${i.input}」の行がありません`,
        mine.line,
      );
    } else if (mine.v !== pinned) {
      err(
        "release.mismatch",
        `「${i.item}」の「${mine.v}」が、${at}の入力記録 ${i.file} の「${i.input}」のコミット（${pinned}）と違います`,
        mine.line,
      );
    }
  }
  return finalize(result);
}
