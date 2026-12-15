// 名前付きの ID の集合（scopes）: 表の行の値・行の参照による絞り込みと、子の ID（docs/reference/process/gates.md の「MVP の範囲」）。

import type { IdClassifier } from "./ids.js";
import { findSection, type MarkdownDoc, parseTables, unquoteCell } from "./markdown.js";
import { ConfigError, type ScopeRule } from "./types.js";

export interface ScopeValue {
  ids: Set<string>;
  /** 集合を決められなかった理由（表の文書・節・列が無い） */
  problems: string[];
}

/** file の Markdown（fromInputs なら入力記録の固定先の中）と、指摘に書く名前 */
export type DocLookup = (
  file: string,
  fromInputs: boolean,
) => { doc: MarkdownDoc; label: string } | undefined;

export function evaluateScopes(
  scopes: Record<string, ScopeRule>,
  lookup: DocLookup,
  ids: IdClassifier,
  definedIds: string[],
): Map<string, ScopeValue> {
  const done = new Map<string, ScopeValue>();
  const visiting = new Set<string>();

  const evaluate = (name: string): ScopeValue => {
    const hit = done.get(name);
    if (hit) return hit;
    const rule = scopes[name];
    if (!rule) throw new ConfigError(`範囲 ${name} が scopes にありません`);
    if (visiting.has(name)) throw new ConfigError(`範囲 ${name} の定義が循環しています`);
    visiting.add(name);
    const value = rule.childrenOf !== undefined ? children(rule, rule.childrenOf) : table(rule);
    visiting.delete(name);
    done.set(name, value);
    return value;
  };

  const children = (rule: ScopeRule, parentName: string): ScopeValue => {
    const parent = evaluate(parentName);
    const found = definedIds.filter(
      (id) => ids.classify(id) === rule.kind && [...parent.ids].some((p) => id.startsWith(`${p}-`)),
    );
    return { ids: new Set(found), problems: [...parent.problems] };
  };

  const table = (rule: ScopeRule): ScopeValue => {
    const value: ScopeValue = { ids: new Set(), problems: [] };
    const file = rule.file ?? "";
    const src = lookup(file, rule.from === "inputs");
    const where = rule.from === "inputs" ? `入力記録の固定先の ${file}` : file;
    if (!src) {
      value.problems.push(`${where} がありません`);
      return value;
    }
    const section = findSection(src.doc, rule.section ?? "");
    const columns = [rule.column, rule.where?.column, rule.referencing?.column].filter(
      (c): c is string => c !== undefined,
    );
    const t = section
      ? parseTables(src.doc, section).find((tb) => columns.every((c) => tb.header.includes(c)))
      : undefined;
    // 表を置かない節（例: 「該当なし」「なし（理由）」）は空の集合（節の欠落は集合を決められない）
    if (!t && section && rule.emptyWithoutTable) return value;
    if (!t) {
      value.problems.push(
        `${src.label} の節「${rule.section}」に列 ${columns.join(" / ")} の表がありません`,
      );
      return value;
    }
    const cell = (cells: string[], column: string) => cells[t.header.indexOf(column)] ?? "";
    const parent = rule.referencing ? evaluate(rule.referencing.scope) : undefined;
    if (parent) value.problems.push(...parent.problems);
    for (const row of t.rows) {
      if (rule.where) {
        const v = unquoteCell(cell(row.cells, rule.where.column));
        if (rule.where.equals !== undefined && v !== rule.where.equals) continue;
        if (rule.where.startsWith !== undefined && !v.startsWith(rule.where.startsWith)) continue;
      }
      if (rule.referencing && parent) {
        const refs = ids.tokens(src.label, [cell(row.cells, rule.referencing.column)]);
        if (!refs.some((r) => parent.ids.has(r.id))) continue;
      }
      for (const tk of ids.tokens(src.label, [cell(row.cells, rule.column ?? "")])) {
        if (tk.kind === rule.kind) value.ids.add(tk.id);
      }
    }
    return value;
  };

  for (const name of Object.keys(scopes)) evaluate(name);
  return done;
}
