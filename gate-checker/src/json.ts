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
function errorLine(text: string, message: string): number | undefined {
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
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        err("json.key.missing", `「${m.key}」にオブジェクトが必要です`);
        continue;
      }
      const target = m.file.replaceAll("{id}", id);
      if (!exists(root, target)) {
        err("json.keys.source", `「${m.key}」を照合する ${target} がありません`);
        continue;
      }
      const doc = parseMarkdown(readText(root, target));
      const section = findSection(doc, m.section);
      const table = section && parseTables(doc, section).find((t) => t.header.includes(m.column));
      if (!table) {
        err(
          "json.keys.source",
          `「${m.key}」を照合する ${target} の節「${m.section}」に列「${m.column}」の表がありません`,
        );
        continue;
      }
      const ci = table.header.indexOf(m.column);
      const expected = new Set(table.rows.map((r) => unquoteCell(r.cells[ci] ?? "")));
      expected.delete("");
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
  }
  return finalize(result);
}
