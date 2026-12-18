// 入力記録（docs/<段階>/inputs.md）: 固定先（他リポジトリのコミット）の取得と読み出し、入力記録の検査、取り出し。
// 検査の内容は docs/reference/process/gates.md の「段階 3〜7 に共通の検査」の「入力記録」。固定先は対象リポジトリの git に取得して読む（作業ツリーには書かない）。

import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { checkArtifact, finalize } from "./artifacts.js";
import { exists, matchesAny, readText } from "./files.js";
import {
  changedCommits,
  ensureCommit,
  fetchMain,
  gitTop,
  listTree,
  readBlobs,
  type TreeEntry,
} from "./git.js";
import type { IdClassifier } from "./ids.js";
import { findFields, findSection, parseMarkdown, parseTables, unquoteCell } from "./markdown.js";
import type {
  ArtifactRule,
  CheckResult,
  Finding,
  InputsRule,
  RecordRule,
  StageRules,
} from "./types.js";

const PINS = "固定する参照先";
const HISTORY = "更新履歴";
export const PIN_COLUMNS = ["入力", "リポジトリ", "パス", "コミット", "判定記録", "参照する ID"];
export const HISTORY_COLUMNS = ["日付", "入力", "旧コミット", "新コミット", "理由（Issue）"];
/** 判定記録の「引き渡し物」の表（templates/common/gate.md） */
const HANDOFF = { section: "引き渡し物", column: "パス" };

const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const COMMIT = /^[0-9a-f]{40}$/;
const GATE_ID = /^GATE-([1-9]|1[0-2])$/;

/** 入力記録の Markdown としての検査（必須節と表の列） */
export function inputsArtifact(rule: InputsRule): ArtifactRule {
  return {
    id: rule.subitem,
    title: "入力記録",
    subitem: rule.subitem,
    path: rule.path,
    template: rule.template,
    sections: [PINS, HISTORY],
    tables: [
      { section: PINS, columns: PIN_COLUMNS, nonEmpty: PIN_COLUMNS },
      { section: HISTORY, columns: HISTORY_COLUMNS, nonEmpty: HISTORY_COLUMNS },
    ],
  };
}

export interface InputRow {
  input: string;
  repo: string;
  path: string;
  commit: string;
  record: string;
  refs: string;
  line: number;
}

/** 入力記録の「固定する参照先」の行（記録が無ければ null） */
export function readInputRows(root: string, path: string): InputRow[] | null {
  if (!exists(root, path)) return null;
  const doc = parseMarkdown(readText(root, path));
  const section = findSection(doc, PINS);
  const table = section
    ? parseTables(doc, section).find((t) => PIN_COLUMNS.every((c) => t.header.includes(c)))
    : undefined;
  if (!table) return [];
  const cell = (cells: string[], name: string) =>
    unquoteCell(cells[table.header.indexOf(name)] ?? "");
  return table.rows.map((r) => ({
    input: cell(r.cells, "入力"),
    repo: cell(r.cells, "リポジトリ"),
    path: cell(r.cells, "パス"),
    commit: cell(r.cells, "コミット"),
    record: cell(r.cells, "判定記録"),
    refs: cell(r.cells, "参照する ID"),
    line: r.line,
  }));
}

/** パスの書き方（ファイル、末尾 / のディレクトリ、"." は全体）。外へ出るパスと、git の pathspec の記法（: で始まる）は不可 */
export function normalizePath(p: string): string | null {
  if (p === "." || p === "./") return ".";
  if (p === "" || /^[/:]/.test(p) || /^[A-Za-z]:/.test(p) || p.includes("\\")) return null;
  const n = posix.normalize(p);
  if (n === ".." || n.startsWith("../")) return null;
  return n.endsWith("/") && n !== "/" ? n.slice(0, -1) : n;
}

/** 固定先の文書（定義を読む文書、範囲の表、判定記録） */
export interface FixedDoc {
  repo: string;
  commit: string;
  /** 固定先のリポジトリの中のパス */
  path: string;
  /** 指摘に書く名前（<リポジトリ>@<コミット 7 桁>:<パス>） */
  label: string;
  text: string;
  /** 入力記録の行のパスの下にある（判定記録だけなら false） */
  inRows: boolean;
}

interface RowState {
  row: InputRow;
  /** 形式が正しく、固定先のコミットを読める */
  available: boolean;
  path: string | null;
}

export interface RecordState {
  rule: InputsRule;
  rows: RowState[] | null;
  /** 形式・取得・判定記録の指摘（参照する ID と更新の検知は checkInputs で足す） */
  findings: Finding[];
}

export interface InputsState {
  top: string | null;
  records: RecordState[];
  docs: FixedDoc[];
  /** 入力記録の「入力」の名前（全記録） */
  names: string[];
}

export interface LoadOptions {
  /** 固定先から読む文書の glob（定義と範囲の文書） */
  files: string[];
  record: Pick<RecordRule, "decisionKey" | "decisionsRequiringPass">;
  /** 固定先の取得に使う git の作業ツリー（既定: root の作業ツリー。例: --defs-ref の取り出し先では --root の作業ツリー） */
  top?: string | null;
}

/** 入力記録を読み、固定先を取得して、必要な文書を読む */
export function loadInputs(root: string, rules: StageRules, options: LoadOptions): InputsState {
  const state: InputsState = { top: null, records: [], docs: [], names: [] };
  const inputs = rules.inputs ?? [];
  if (inputs.length === 0) return state;
  const top = options.top === undefined ? gitTop(root) : options.top;
  state.top = top;
  /** <リポジトリ>@<コミット> → 取得の失敗の理由（成功なら undefined） */
  const fetched = new Map<string, string | undefined>();
  const docKeys = new Map<string, FixedDoc>();
  const wanted = new Map<string, { repo: string; commit: string; path: string; inRows: boolean }>();

  for (const rule of inputs) {
    const rows = readInputRows(root, rule.path);
    const findings: Finding[] = [];
    const record: RecordState = { rule, rows: null, findings };
    state.records.push(record);
    if (rows === null) continue;
    const err = (code: string, message: string, line?: number) =>
      findings.push({ code, severity: "error", message, file: rule.path, line });
    state.names.push(...rows.map((r) => r.input).filter((n) => n !== ""));

    for (const name of rule.required) {
      if (!rows.some((r) => r.input === name)) {
        err("inputs.required.missing", `「入力」に「${name}」がありません`);
      }
    }
    const commitOf = new Map<string, InputRow>();
    record.rows = rows.map((row) => {
      const st: RowState = { row, available: false, path: normalizePath(row.path) };
      let ok = true;
      if (!REPO.test(row.repo) || row.repo.includes("..")) {
        if (row.repo !== "")
          err(
            "inputs.repo.format",
            `リポジトリ「${row.repo}」が「組織/リポジトリ」の形ではありません`,
            row.line,
          );
        ok = false;
      }
      if (!COMMIT.test(row.commit)) {
        if (row.commit !== "")
          err(
            "inputs.commit.format",
            `コミット「${row.commit}」が 40 桁の 16 進数ではありません`,
            row.line,
          );
        ok = false;
      } else if (ok) {
        const prev = commitOf.get(row.repo);
        if (prev && prev.commit !== row.commit) {
          err(
            "inputs.commit.mismatch",
            `${row.repo} の行でコミットが違います（${prev.commit.slice(0, 7)} と ${row.commit.slice(0, 7)}）`,
            row.line,
          );
        } else commitOf.set(row.repo, row);
      }
      if (st.path === null && row.path !== "") {
        err(
          "inputs.path.format",
          `パス「${row.path}」はリポジトリの中の相対パスではありません`,
          row.line,
        );
      }
      if (!GATE_ID.test(row.record) && row.record !== "") {
        err(
          "inputs.record.format",
          `判定記録「${row.record}」が GATE-<段階番号> の形ではありません`,
          row.line,
        );
      }
      if (!ok) return st;
      if (top === null) return st;
      const key = `${row.repo}@${row.commit}`;
      if (!fetched.has(key)) fetched.set(key, ensureCommit(top, row.repo, row.commit));
      const error = fetched.get(key);
      if (error !== undefined) {
        err(
          "inputs.fetch.failed",
          `${row.repo} のコミット ${row.commit.slice(0, 7)} を取得できません（${error}）`,
          row.line,
        );
        return st;
      }
      st.available = true;
      return st;
    });
    if (top === null && rows.length > 0) {
      err("inputs.git", "対象が git の作業ツリーではないため、固定先を取得できません");
    }

    for (const st of record.rows) {
      if (!st.available || top === null) continue;
      const { row } = st;
      if (st.path !== null) {
        const entries = listTree(top, row.commit, st.path);
        if (!entries || entries.length === 0) {
          err(
            "inputs.path.missing",
            `パス ${row.path} が ${row.repo} のコミット ${row.commit.slice(0, 7)} にありません`,
            row.line,
          );
        } else {
          for (const e of entries) {
            if (e.type === "blob" && matchesAny(e.path, options.files)) {
              wanted.set(`${row.repo}@${row.commit}:${e.path}`, {
                repo: row.repo,
                commit: row.commit,
                path: e.path,
                inRows: true,
              });
            }
          }
        }
      }
      const gate = GATE_ID.exec(row.record);
      if (!gate) continue;
      const recordPath = `gates/gate-${gate[1]}.md`;
      const blob = readBlobs(top, row.commit, [recordPath]).get(recordPath);
      if (!blob) {
        err(
          "inputs.record.missing",
          `判定記録 ${recordPath} が ${row.repo} のコミット ${row.commit.slice(0, 7)} にありません`,
          row.line,
        );
        continue;
      }
      const text = blob.toString("utf8");
      const key = `${row.repo}@${row.commit}:${recordPath}`;
      if (!wanted.has(key))
        wanted.set(key, { repo: row.repo, commit: row.commit, path: recordPath, inRows: false });
      docKeys.set(key, fixedDoc(row.repo, row.commit, recordPath, text, false));
      const doc = parseMarkdown(text);
      const decision = findFields(doc, options.record.decisionKey)[0]?.value ?? "";
      if (!options.record.decisionsRequiringPass.includes(decision)) {
        err(
          "inputs.record.decision",
          `${row.record} の判定が「${decision || "（なし）"}」です（${options.record.decisionsRequiringPass.join("・")} が必要）`,
          row.line,
        );
      }
      const section = findSection(doc, HANDOFF.section);
      const table = section
        ? parseTables(doc, section).find((t) => t.header.includes(HANDOFF.column))
        : undefined;
      const ci = table?.header.indexOf(HANDOFF.column) ?? -1;
      const handed = (table?.rows ?? []).map((r) => normalizePath(unquoteCell(r.cells[ci] ?? "")));
      if (st.path !== null && !handed.includes(st.path)) {
        err(
          "inputs.record.handoff",
          `${row.record} の「引き渡し物」にパス ${row.path} がありません`,
          row.line,
        );
      }
    }
  }

  // 固定先の文書をコミットごとにまとめて読む
  const byCommit = new Map<string, { repo: string; commit: string; paths: string[] }>();
  for (const [key, w] of wanted) {
    if (docKeys.has(key)) {
      const d = docKeys.get(key);
      if (d && w.inRows) d.inRows = true;
      continue;
    }
    const k = `${w.repo}@${w.commit}`;
    const g = byCommit.get(k) ?? { repo: w.repo, commit: w.commit, paths: [] };
    g.paths.push(w.path);
    byCommit.set(k, g);
  }
  if (top !== null) {
    for (const g of byCommit.values()) {
      const blobs = readBlobs(top, g.commit, g.paths);
      for (const [path, buf] of blobs) {
        docKeys.set(
          `${g.repo}@${g.commit}:${path}`,
          fixedDoc(g.repo, g.commit, path, buf.toString("utf8"), true),
        );
      }
    }
  }
  state.docs = [...docKeys.values()];
  return state;
}

function fixedDoc(
  repo: string,
  commit: string,
  path: string,
  text: string,
  inRows: boolean,
): FixedDoc {
  return { repo, commit, path, label: `${repo}@${commit.slice(0, 7)}:${path}`, text, inRows };
}

/** 入力記録の検査（docs/reference/process/gates.md の「入力記録」）。参照する ID は固定先で解決できること、更新の検知は警告 */
export function checkInputs(
  root: string,
  record: RecordState,
  state: InputsState,
  ids: IdClassifier,
  isFixedResolved: (id: string) => boolean,
  options: { detectUpdates: boolean },
): CheckResult {
  const { rule } = record;
  const result = checkArtifact(root, inputsArtifact(rule), "inputs");
  result.findings.push(...record.findings);
  const file = rule.path;
  const rows = record.rows ?? [];
  for (const st of rows) {
    if (!st.available || st.row.refs === "なし") continue;
    for (const t of ids.tokens(file, [st.row.refs])) {
      if (t.kind !== null && !isFixedResolved(t.id)) {
        result.findings.push({
          code: "inputs.ids.unresolved",
          severity: "error",
          message: `参照する ID ${t.id} が固定先の定義にありません`,
          file,
          line: st.row.line,
        });
      }
    }
  }
  if (options.detectUpdates && state.top !== null) {
    const top = state.top;
    const byRepo = new Map<string, RowState[]>();
    for (const st of rows) {
      if (st.available) byRepo.set(st.row.repo, [...(byRepo.get(st.row.repo) ?? []), st]);
    }
    for (const [repo, list] of byRepo) {
      const main = fetchMain(top, repo);
      const first = list[0];
      if (!main.commit || !first) {
        result.findings.push({
          code: "inputs.main.unavailable",
          severity: "warning",
          message: `${repo} の main を取得できないため、固定先の更新を確かめられません（${main.error ?? ""}）`,
          file,
          line: first?.row.line,
        });
        continue;
      }
      for (const st of list) {
        if (st.path === null) continue;
        const changed = changedCommits(top, st.row.commit, main.commit, [st.path]);
        if (changed && changed.length > 0) {
          result.findings.push({
            code: "inputs.updated",
            severity: "warning",
            message: `${st.row.input}（${repo} の ${st.row.path}）が、固定したコミットの後に main で変わっています（${changed.length} 件。最新: ${changed[0]}）`,
            file,
            line: st.row.line,
          });
        }
      }
    }
  }
  return finalize(result);
}

export interface ExportOutput {
  /** 取り出した置き場（<dir>/<段階番号 2 桁>/<リポジトリ名>）とファイル数 */
  exported: { dir: string; repo: string; commit: string; files: number }[];
  errors: string[];
}

/** 入力記録の固定先を <outDir>/<段階番号 2 桁>/<リポジトリ名>/<パス> に取り出す（検査はしない） */
export function exportInputs(root: string, rules: StageRules, outDir: string): ExportOutput {
  const out: ExportOutput = { exported: [], errors: [] };
  const top = gitTop(root);
  if (top === null) {
    out.errors.push("対象が git の作業ツリーではないため、固定先を取得できません");
    return out;
  }
  for (const rule of rules.inputs ?? []) {
    const rows = readInputRows(root, rule.path);
    if (rows === null) {
      out.errors.push(`入力記録 ${rule.path} がありません`);
      continue;
    }
    const stageDir = (rule.subitem.split("-")[0] ?? "").padStart(2, "0");
    const groups = new Map<string, { commit: string; paths: string[] }>();
    for (const row of rows) {
      const path = normalizePath(row.path);
      if (
        !REPO.test(row.repo) ||
        row.repo.includes("..") ||
        !COMMIT.test(row.commit) ||
        path === null
      ) {
        out.errors.push(
          `${rule.path}:${row.line}: リポジトリ・コミット・パスの形が正しくありません（${row.input}）`,
        );
        continue;
      }
      const g = groups.get(row.repo) ?? { commit: row.commit, paths: [] };
      if (g.commit !== row.commit) {
        out.errors.push(`${rule.path}:${row.line}: ${row.repo} の行でコミットが違います`);
        continue;
      }
      g.paths.push(path);
      groups.set(row.repo, g);
    }
    for (const [repo, g] of groups) {
      const error = ensureCommit(top, repo, g.commit);
      if (error !== undefined) {
        out.errors.push(`${repo} のコミット ${g.commit.slice(0, 7)} を取得できません（${error}）`);
        continue;
      }
      const entries = new Map<string, TreeEntry>();
      for (const p of g.paths) {
        const list = listTree(top, g.commit, p);
        if (!list || list.length === 0)
          out.errors.push(`パス ${p} が ${repo} のコミット ${g.commit.slice(0, 7)} にありません`);
        for (const e of list ?? []) if (e.type === "blob") entries.set(e.path, e);
      }
      const name = repo.split("/")[1] ?? repo;
      const dest = join(outDir, stageDir, name);
      rmSync(dest, { recursive: true, force: true });
      const blobs = readBlobs(top, g.commit, [...entries.keys()]);
      for (const [path, buf] of blobs) {
        const target = join(dest, ...path.split("/"));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, buf);
        if (entries.get(path)?.mode === "100755") chmodSync(target, 0o755);
      }
      out.exported.push({ dir: dest, repo, commit: g.commit, files: blobs.size });
    }
  }
  return out;
}
