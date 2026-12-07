// JSON の成果物（モックデータなど）の検査: 構文、記入欄、ファイル名と一致させるキー、パスのキー、キーの集合と表の列。

import { posix } from "node:path";
import { finalize, INPUT_SOURCE, isInputName } from "./artifacts.js";
import { exists, globFiles, pathResolves, readText, stemOf } from "./files.js";
import {
  findPlaceholders,
  findSection,
  parseMarkdown,
  parseTables,
  unquoteCell,
} from "./markdown.js";
import type { CheckResult, Finding, JsonRule } from "./types.js";

/** JSON.parse のエラーの位置から行番号を求める */
export function errorLine(text: string, message: string): number | undefined {
  const line = /line (\d+)/.exec(message);
  if (line?.[1]) return Number(line[1]);
  const pos = /position (\d+)/.exec(message);
  if (pos?.[1]) return text.slice(0, Number(pos[1])).split("\n").length;
  return undefined;
}

export function checkJson(
  root: string,
  rule: JsonRule,
  inputNames: string[] | undefined,
): CheckResult {
  const findings: Finding[] = [];
  const result: CheckResult = {
    id: `json:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.files,
    status: "pass",
    findings,
  };
  const files = globFiles(root, [rule.files]);
  const min = rule.minFiles ?? 1;
  if (files.length < min) {
    findings.push({
      code: "json.files.min",
      severity: "error",
      message: `${rule.files} に一致するファイルが ${min} 件以上必要です（${files.length} 件）`,
    });
  }
  for (const file of files) {
    const err = (code: string, message: string, line?: number) =>
      findings.push({ code, severity: "error", message, file, line });
    const text = readText(root, file).replace(/\r\n?/g, "\n");
    for (const p of findPlaceholders(text.split("\n"))) {
      err("placeholder.remaining", `記入欄 ${p.text} が残っています`, p.line);
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (e) {
      const message = (e as Error).message;
      err("json.syntax", `JSON の構文エラー: ${message}`, errorLine(text, message));
      continue;
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      err("json.type", "JSON の最上位がオブジェクトではありません");
      continue;
    }
    const obj = data as Record<string, unknown>;
    const id = stemOf(file);
    if (rule.nameKey !== undefined && obj[rule.nameKey] !== id) {
      err(
        "json.name",
        `「${rule.nameKey}」の値 ${JSON.stringify(obj[rule.nameKey] ?? null)} がファイル名 ${id} と一致しません`,
      );
    }
    for (const key of rule.pathKeys ?? []) {
      const value = obj[key];
      const values = typeof value === "string" ? [value] : value;
      if (!Array.isArray(values) || values.length === 0) {
        err("json.key.missing", `「${key}」に文字列か文字列の配列が必要です`);
        continue;
      }
      for (const v of values) {
        if (typeof v !== "string") {
          err("json.path.invalid", `「${key}」の値 ${JSON.stringify(v)} が文字列ではありません`);
        } else if (v.startsWith(INPUT_SOURCE)) {
          const rest = v.slice(INPUT_SOURCE.length).trim();
          if (inputNames !== undefined && !isInputName(rest, inputNames)) {
            err("source.input.unknown", `「${key}」の ${v} が入力記録の「入力」にありません`);
          }
        } else if (!pathResolves(root, posix.normalize(v))) {
          err("path.unresolved", `「${key}」のパス ${v} が存在しません`);
        }
      }
    }
    for (const m of rule.keysMatch ?? []) {
      const value = obj[m.key];
      if (!isPlainObject(value)) {
        err("json.key.missing", `「${m.key}」にオブジェクトが必要です`);
        continue;
      }
      const target = m.file.replaceAll("{id}", id);
      const column = readColumn(root, target, m.section, m.column);
      if (typeof column === "string") {
        err("json.keys.source", `「${m.key}」を照合する ${column}`);
        continue;
      }
      const expected = new Set(column);
      const actual = new Set(Object.keys(value));
      for (const v of expected) {
        if (!actual.has(v)) {
          err(
            "json.keys.mismatch",
            `「${m.key}」に、${target} の「${m.column}」の「${v}」がありません`,
          );
        }
      }
      for (const v of actual) {
        if (!expected.has(v)) {
          err(
            "json.keys.mismatch",
            `「${m.key}」の「${v}」は、${target} の「${m.column}」にありません`,
          );
        }
      }
    }
    for (const m of rule.valuesMatch ?? []) {
      const value = obj[m.key];
      // オブジェクトでないことは keysMatch か、下の各値の検査が報告する
      if (!isPlainObject(value)) continue;
      const target = m.file.replaceAll("{id}", id);
      const column = readColumn(root, target, m.section, m.column);
      if (typeof column === "string") {
        err("json.values.source", `「${m.key}」の値を照合する ${column}`);
        continue;
      }
      const shape = valueShape(column);
      const where = `${target} の「${m.column}」`;
      for (const [name, v] of Object.entries(value)) {
        const at = `「${m.key}」の「${name}」`;
        if (!isPlainObject(v)) {
          err(
            "json.values.type",
            `${at}の値がオブジェクトではありません（${where}の名前をキーにする）`,
          );
          continue;
        }
        for (const message of compareKeys(Object.keys(v), shape.keys, at, where)) {
          err("json.values.mismatch", message);
        }
        for (const [list, items] of shape.rows) {
          const rows = v[list];
          if (rows === undefined) continue; // キーの欠けは上で報告した
          if (!Array.isArray(rows)) {
            err(
              "json.values.type",
              `${at}の「${list}」が配列ではありません（${where}の ${list}[]）`,
            );
            continue;
          }
          rows.forEach((row, i) => {
            const rowAt = `${at}の「${list}」の ${i + 1} 行目`;
            if (!isPlainObject(row)) {
              err("json.values.type", `${rowAt}がオブジェクトではありません`);
              return;
            }
            for (const message of compareKeys(Object.keys(row), items, rowAt, where)) {
              err("json.values.mismatch", message);
            }
          });
        }
      }
    }
  }
  return finalize(result);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** file の節 section の表の列 column の値（空欄を除く）。読めなければ理由の文 */
function readColumn(
  root: string,
  file: string,
  section: string,
  column: string,
): string[] | string {
  if (!exists(root, file)) return `${file} がありません`;
  const doc = parseMarkdown(readText(root, file));
  const s = findSection(doc, section);
  const table = s && parseTables(doc, s).find((t) => t.header.includes(column));
  if (!table) return `${file} の節「${section}」に列「${column}」の表がありません`;
  const ci = table.header.indexOf(column);
  return table.rows.map((r) => unquoteCell(r.cells[ci] ?? "")).filter((v) => v !== "");
}

/**
 * 表示データの識別名から、値の形を作る。`<名前>[].<項目>` は、名前 <名前> の値が行の配列で、行のキーに <項目> を持つ。
 * keys は値のキーの集合、rows は行の並びの名前ごとの行のキーの集合（項目が無ければ行のキーは検査しない）
 */
export function valueShape(names: string[]): { keys: string[]; rows: Map<string, string[]> } {
  const keys = new Set<string>();
  const rows = new Map<string, string[]>();
  for (const n of names) {
    const m = /^([^[\].]+)\[\](?:\.([^[\].]+))?/.exec(n);
    if (!m?.[1]) {
      keys.add(n);
      continue;
    }
    keys.add(m[1]);
    if (m[2]) rows.set(m[1], [...new Set([...(rows.get(m[1]) ?? []), m[2]])]);
  }
  return { keys: [...keys], rows };
}

/** キーの集合の過不足の指摘 */
function compareKeys(actual: string[], expected: string[], at: string, where: string): string[] {
  const a = new Set(actual);
  const e = new Set(expected);
  return [
    ...[...e].filter((k) => !a.has(k)).map((k) => `${at}に、${where}の「${k}」がありません`),
    ...[...a].filter((k) => !e.has(k)).map((k) => `${at}の「${k}」は、${where}にありません`),
  ];
}
