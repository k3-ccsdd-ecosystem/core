// 成果物ファイル（Markdown）の検査: 存在、記入欄の残り、必須節、表、フィールド、コードブロック、参照元のパス。

import { posix } from "node:path";
import { checkEars } from "./ears.js";
import {
  exists,
  globFiles,
  isDirectory,
  listDirectories,
  pathResolves,
  readText,
  stemOf,
} from "./files.js";
import type { IdClassifier } from "./ids.js";
import {
  blocksIn,
  childSections,
  findFields,
  findMarkdownPlaceholders,
  findSection,
  firstContentLine,
  type MarkdownDoc,
  parseMarkdown,
  parseTables,
  type Section,
  sectionHasContent,
  type Table,
  unquoteCell,
} from "./markdown.js";
import type {
  ArtifactRule,
  BlockRule,
  CellRef,
  CheckResult,
  ColumnRef,
  CompanionRule,
  FieldRule,
  Finding,
  HeadingRule,
  LookupRule,
  TableRule,
} from "./types.js";

/** 参照元に他リポジトリの成果物を書く形「（入力）<入力の名前>」（docs/reference/process/gates.md の「入力記録」） */
export const INPUT_SOURCE = "（入力）";

/** 成果物の検査の前提 */
export interface ArtifactContext {
  /** 判定でだけ行う検査（gateOnly）を行う。--subitem では false */
  gate: boolean;
  /** tables[].kinds とファイル名の ID の判定に使う */
  ids?: IdClassifier;
  /** 入力記録の「入力」の名前。undefined なら参照元の（入力）を検査しない */
  inputNames?: string[];
  /** ファイル名の ID が定義されているか（artifacts[].files） */
  isDefined?: (id: string) => boolean;
  /** 対象リポジトリのルート。tables[].rowsFrom、paths、valuesFrom、dirs に使う（無ければその検査をしない） */
  root?: string;
  /** 入力記録の「入力」→ その行のコミット。tables[].rowValues[].input と fields[].input に使う（無ければその検査をしない） */
  inputCommits?: Map<string, string>;
}

const DEFAULT_CONTEXT: ArtifactContext = { gate: true };

/** 別ファイルの表のセルの値（前後の ` を外したもの）。ファイル・節・表・行が無ければ undefined */
export function readCell(root: string, ref: CellRef): string | undefined {
  if (!exists(root, ref.file)) return undefined;
  const doc = parseMarkdown(readText(root, ref.file));
  const section = findSection(doc, ref.section);
  if (!section) return undefined;
  const table = parseTables(doc, section).find(
    (t) => t.header.includes(ref.key.column) && t.header.includes(ref.column),
  );
  if (!table) return undefined;
  const ki = table.header.indexOf(ref.key.column);
  const vi = table.header.indexOf(ref.column);
  const row = table.rows.find((r) => unquoteCell(r.cells[ki] ?? "") === ref.key.equals);
  return row ? unquoteCell(row.cells[vi] ?? "") : undefined;
}

/** 別ファイルの表の列の値（前後の ` を外したもの）。ファイル・節・表が無ければ undefined */
export function readColumn(root: string, ref: ColumnRef): string[] | undefined {
  if (!exists(root, ref.file)) return undefined;
  const doc = parseMarkdown(readText(root, ref.file));
  const section = findSection(doc, ref.section);
  if (!section) return undefined;
  const table = parseTables(doc, section).find((t) => t.header.includes(ref.column));
  if (!table) return undefined;
  const ci = table.header.indexOf(ref.column);
  return table.rows.map((r) => unquoteCell(r.cells[ci] ?? ""));
}

/** 記入欄（{{...}}）を含む値。記入欄の残りは placeholder.remaining が報告する */
const hasPlaceholder = (v: string) => /\{\{[^{}]*\}\}/.test(v);

/** requiredWhen を評価して、成果物が必須かを返す */
export function isRequired(
  root: string,
  rule: ArtifactRule,
): { required: boolean; reason?: string } {
  const w = rule.requiredWhen;
  if (w) {
    if (!exists(root, w.file)) {
      return {
        required: false,
        reason: `${w.file} が無いため条件「${w.key}: ${w.equals}」を判定できない`,
      };
    }
    const value = findFields(parseMarkdown(readText(root, w.file)), w.key)[0]?.value;
    return value === w.equals
      ? { required: true }
      : { required: false, reason: `${w.file} の「${w.key}」が「${w.equals}」ではない` };
  }
  return { required: rule.required ?? true };
}

/** 表の検査。perSubsection なら節の直下の各節で行う */
export function checkTable(
  doc: MarkdownDoc,
  file: string,
  t: TableRule,
  ctx: ArtifactContext = DEFAULT_CONTEXT,
): Finding[] {
  if (t.gateOnly && !ctx.gate) return [];
  const parent = findSection(doc, t.section);
  if (!parent) return []; // 節の欠落は sections の検査で報告する
  const targets = t.perSubsection ? childSections(doc, parent) : [parent];
  return targets.flatMap((section) => checkTableIn(doc, file, t, section, ctx));
}

function checkTableIn(
  doc: MarkdownDoc,
  file: string,
  t: TableRule,
  section: Section,
  ctx: ArtifactContext,
): Finding[] {
  const findings: Finding[] = [];
  const name = section.heading.text;
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const table = parseTables(doc, section).find((tb) =>
    t.columns.every((c) => tb.header.includes(c)),
  );
  if (!table) {
    // 判定でだけ行う表の検査は値だけを見る（表の欠落は通常の検査が報告する）
    if (t.gateOnly) return findings;
    const first = firstContentLine(doc, section)?.replace(/^[-*]\s+/, "");
    if (t.none && first !== undefined && t.none.some((w) => first.startsWith(w))) {
      if (t.noneKinds && ctx.ids) {
        const body = doc.lines.slice(section.startLine - 1, section.endLine);
        const found = ctx.ids
          .tokens(file, body)
          .some((tk) => tk.kind !== null && (t.noneKinds ?? []).includes(tk.kind));
        if (!found) {
          err(
            "table.none.kind",
            `節「${name}」の本文に ${t.noneKinds.join(" / ")} の ID がありません（表を置かないときは理由に書く）`,
            section.heading.line,
          );
        }
      }
      return findings;
    }
    const pending = first === undefined ? undefined : t.pending?.find((w) => first.startsWith(w));
    if (pending !== undefined) {
      // 表を置かない節として受け付け、判定でだけ不合格にする（例: 非機能要件書の「未決定」）
      if (ctx.gate) {
        err(
          "table.pending",
          `節「${name}」が「${pending}」です（判定には表${t.none ? `か「${t.none.join("」か「")}」` : ""}が必要）`,
          section.heading.line,
        );
      }
      return findings;
    }
    const words = [...(t.none ?? []), ...(t.pending ?? [])];
    const none =
      words.length > 0 ? `（表を置かないときは「${words.join("」か「")}」で始める）` : "";
    err(
      "table.missing",
      `節「${name}」に列 ${t.columns.join(" / ")} を持つ表がありません${none}`,
      section.heading.line,
    );
    return findings;
  }
  const minRows = t.minRows ?? 1;
  if (table.rows.length < minRows) {
    err("table.rows.min", `節「${name}」の表に ${minRows} 行以上必要です`, table.line);
  }
  const col = (column: string) => table.header.indexOf(column);
  const missingColumn = (column: string) =>
    err("table.column.missing", `節「${name}」の表に列「${column}」がありません`, table.line);
  for (const column of t.nonEmpty ?? []) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    for (const row of table.rows) {
      if ((row.cells[i] ?? "") === "") {
        err("table.cell.empty", `節「${name}」の表の列「${column}」が空欄です`, row.line);
      }
    }
  }
  for (const [column, allowed] of Object.entries(t.allowedValues ?? {})) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    for (const row of table.rows) {
      const v = row.cells[i] ?? "";
      if (v === "" || allowed.includes(v)) continue;
      if (t.gateOnly) {
        err(
          "table.cell.gate",
          `節「${name}」の表の列「${column}」が「${v}」です（判定には ${allowed.join(" / ")} が必要）`,
          row.line,
        );
      } else {
        err(
          "table.cell.invalid",
          `節「${name}」の表の列「${column}」の値「${v}」は ${allowed.join(" / ")} のいずれでもありません`,
          row.line,
        );
      }
    }
  }
  for (const [column, patterns] of Object.entries(t.patterns ?? {})) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    for (const row of table.rows) {
      const v = row.cells[i] ?? "";
      if (v === "" || patterns.some((p) => new RegExp(p, "u").test(v))) continue;
      if (t.gateOnly) {
        err(
          "table.cell.gate",
          `節「${name}」の表の列「${column}」が「${v}」です（判定には形式 ${patterns.join(" / ")} が必要）`,
          row.line,
        );
        continue;
      }
      err(
        "table.cell.invalid",
        `節「${name}」の表の列「${column}」の値「${v}」が形式 ${patterns.join(" / ")} のどれにも合いません`,
        row.line,
      );
    }
  }
  for (const [column, kinds] of Object.entries(t.kinds ?? {})) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    if (!ctx.ids) continue;
    for (const row of table.rows) {
      const v = row.cells[i] ?? "";
      if (v === "") continue; // 空欄は nonEmpty の検査で報告する
      const instead = t.kindsOrValues?.[column] ?? [];
      if (instead.includes(v)) continue;
      const patterns = t.kindsOrPatterns?.[column] ?? [];
      if (patterns.some((p) => new RegExp(p, "u").test(v))) continue;
      const found = ctx.ids.tokens(file, [v]).some((tk) => tk.kind && kinds.includes(tk.kind));
      if (!found) {
        const alternatives = [
          ...instead.map((w) => `「${w}」`),
          ...patterns.map((p) => `正規表現 ${p} に合う値`),
        ];
        const or = alternatives.length > 0 ? `（または${alternatives.join("か")}）` : "";
        err(
          "table.cell.kind",
          `節「${name}」の表の列「${column}」に ${kinds.join(" / ")} の ID がありません${or}`,
          row.line,
        );
      }
    }
  }
  for (const column of t.ears ?? []) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    for (const row of table.rows) {
      const v = row.cells[i] ?? "";
      if (v === "" || hasPlaceholder(v)) continue; // 空欄は nonEmpty、記入欄は placeholder.remaining が報告する
      const r = checkEars(v);
      if (!r.ok) {
        err(
          "table.cell.ears",
          `節「${name}」の表の列「${column}」の値「${v}」が EARS の型に合いません（${r.reason}）`,
          row.line,
        );
      }
    }
  }
  if (t.coverage) {
    const i = col(t.coverage.column);
    if (i < 0) {
      missingColumn(t.coverage.column);
      return findings;
    }
    const values = new Set(table.rows.map((r) => r.cells[i] ?? ""));
    for (const v of t.coverage.values) {
      if (!values.has(v)) {
        err(
          "table.coverage.missing",
          `節「${name}」の表の列「${t.coverage.column}」に「${v}」の行がありません`,
          table.line,
        );
      }
    }
  }
  for (const r of t.rowValues ?? []) {
    const ki = col(r.key.column);
    const vi = col(r.column);
    if (ki < 0 || vi < 0) {
      missingColumn(ki < 0 ? r.key.column : r.column);
      continue;
    }
    for (const row of table.rows) {
      if (unquoteCell(row.cells[ki] ?? "") !== r.key.equals) continue;
      const v = row.cells[vi] ?? "";
      if (v === "") continue; // 空欄は nonEmpty の検査で報告する
      const at = `節「${name}」の表の「${r.key.equals}」の行の列「${r.column}」`;
      if (r.oneOf && !r.oneOf.includes(v)) {
        err(
          "table.cell.invalid",
          `${at}の値「${v}」は ${r.oneOf.join(" / ")} のいずれでもありません`,
          row.line,
        );
      }
      const banned = r.notStartsWith?.find((w) => v.startsWith(w));
      if (banned !== undefined) {
        err("table.cell.invalid", `${at}を「${banned}」にできません`, row.line);
      }
      if (r.pattern !== undefined && !new RegExp(r.pattern, "u").test(v)) {
        err("table.cell.invalid", `${at}の値「${v}」が形式 ${r.pattern} に合いません`, row.line);
      }
      // 入力記録に行が無ければ、入力記録の検査が報告する
      const pinned = r.input === undefined ? undefined : ctx.inputCommits?.get(r.input);
      if (pinned !== undefined && unquoteCell(v) !== pinned) {
        err(
          "table.cell.input",
          `${at}の値「${v}」が、入力記録の「${r.input}」のコミット ${pinned} と違います`,
          row.line,
        );
      }
    }
  }
  for (const w of t.warnRows ?? []) {
    const ki = col(w.key.column);
    if (ki < 0) {
      missingColumn(w.key.column);
      continue;
    }
    for (const row of table.rows) {
      if (unquoteCell(row.cells[ki] ?? "") !== w.key.equals) continue;
      const shown = w.columns.map((c) => `${c}「${row.cells[col(c)] ?? ""}」`).join("、");
      findings.push({
        code: "table.row.warning",
        severity: "warning",
        message: `${w.message}（節「${name}」の表の「${w.key.equals}」の行）: ${shown}`,
        file,
        line: row.line,
      });
    }
  }
  if (t.rowsFrom && ctx.root !== undefined) {
    const ref = t.rowsFrom;
    const want = Number(readCell(ctx.root, ref));
    // 数が読めなければ、元の文書の検査が報告する
    if (Number.isInteger(want) && want >= 1 && table.rows.length !== want) {
      err(
        "table.rows.count",
        `節「${name}」の表の行の数（${table.rows.length}）が、${ref.file} の「${ref.key.equals}」の${ref.column}（${want}）と違います`,
        table.line,
      );
    }
  }
  for (const column of t.paths ?? []) {
    const i = col(column);
    if (i < 0) {
      missingColumn(column);
      continue;
    }
    if (ctx.root === undefined) continue;
    for (const row of table.rows) {
      const v = unquoteCell(row.cells[i] ?? "");
      if (v === "" || hasPlaceholder(v)) continue;
      if (!pathResolves(ctx.root, posix.normalize(v))) {
        err(
          "path.unresolved",
          `節「${name}」の表の列「${column}」のパス ${v} が存在しません`,
          row.line,
        );
      }
    }
  }
  if (t.valuesFrom) {
    const { column, from } = t.valuesFrom;
    const i = col(column);
    if (i < 0) missingColumn(column);
    else if (ctx.root !== undefined) {
      const have = new Set(table.rows.map((r) => unquoteCell(r.cells[i] ?? "")));
      // 元の文書・表の欠落と空欄は、元の文書の検査が報告する
      for (const v of new Set(readColumn(ctx.root, from) ?? [])) {
        if (v === "" || hasPlaceholder(v) || have.has(v)) continue;
        err(
          "table.coverage.missing",
          `節「${name}」の表の列「${column}」に「${v}」の行がありません（${from.file} の節「${from.section}」の列「${from.column}」）`,
          table.line,
        );
      }
    }
  }
  if (t.lookup) {
    findings.push(...checkLookup(doc, file, name, table, t.lookup, ctx, t.gateOnly === true));
  }
  if (t.dirs) {
    const { column, parent } = t.dirs;
    const i = col(column);
    if (i < 0) missingColumn(column);
    else if (ctx.root !== undefined) {
      const root = ctx.root;
      const listed = new Set<string>();
      for (const row of table.rows) {
        const v = unquoteCell(row.cells[i] ?? "");
        if (v === "" || hasPlaceholder(v)) continue;
        const dir = posix.normalize(v).replace(/\/$/, "");
        listed.add(dir);
        if (!isDirectory(root, dir)) {
          err(
            "table.dir.missing",
            `節「${name}」の表の列「${column}」のディレクトリ ${v} がありません`,
            row.line,
          );
        }
      }
      // 別ファイルの表の列の値も一覧とみなす（元の文書・表の欠落は、元の文書の検査が報告する）
      const also = t.dirs.alsoListedIn ?? [];
      for (const ref of also) {
        for (const v of readColumn(root, ref) ?? []) {
          if (v === "" || hasPlaceholder(v)) continue;
          listed.add(posix.normalize(v).replace(/\/$/, ""));
        }
      }
      const where = [
        `節「${name}」の表の列「${column}」`,
        ...also.map((r) => `${r.file} の節「${r.section}」の列「${r.column}」`),
      ].join("、");
      for (const d of t.dirs.unlisted === false ? [] : listDirectories(root, parent)) {
        if (listed.has(`${parent}/${d}`)) continue;
        err("table.dir.unlisted", `${parent}/${d}/ が、${where}にありません`, table.line);
      }
    }
  }
  return findings;
}

/** 列の値で同じ文書の別の表の行を引き、引いた行の列を入力記録のコミットとそろえる（tables[].lookup） */
function checkLookup(
  doc: MarkdownDoc,
  file: string,
  name: string,
  table: Table,
  l: LookupRule,
  ctx: ArtifactContext,
  gateOnly: boolean,
): Finding[] {
  const findings: Finding[] = [];
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const ci = table.header.indexOf(l.column);
  if (ci < 0) {
    err("table.column.missing", `節「${name}」の表に列「${l.column}」がありません`, table.line);
    return findings;
  }
  // 引く先の節・表・列の欠落は、その表の検査が報告する
  const target = findSection(doc, l.section);
  const other = target
    ? parseTables(doc, target).find((tb) => tb.header.includes(l.key))
    : undefined;
  if (!other) return findings;
  const ki = other.header.indexOf(l.key);
  for (const row of table.rows) {
    const v = unquoteCell(row.cells[ci] ?? "");
    if (v === "" || hasPlaceholder(v) || (l.skip ?? []).includes(v)) continue;
    const hit = other.rows.find((r) => unquoteCell(r.cells[ki] ?? "") === v);
    if (!hit) {
      // 判定でだけ行う表の検査は値だけを見る（引けない行は通常の検査が報告する）
      if (gateOnly) continue;
      err(
        "table.lookup.missing",
        `節「${name}」の表の列「${l.column}」の「${v}」が、節「${l.section}」の表の列「${l.key}」にありません`,
        row.line,
      );
      continue;
    }
    for (const [column, input] of Object.entries(l.inputs ?? {})) {
      const oi = other.header.indexOf(column);
      // 列の欠落は引く先の表の検査が、入力記録の行の欠落は入力記録の検査が報告する
      const pinned = ctx.inputCommits?.get(input);
      if (oi < 0 || pinned === undefined) continue;
      const got = unquoteCell(hit.cells[oi] ?? "");
      if (got !== pinned) {
        err(
          "table.cell.input",
          `節「${name}」の表の「${v}」の行の、節「${l.section}」の列「${column}」の値「${got}」が、入力記録の「${input}」のコミット ${pinned} と違います`,
          row.line,
        );
      }
    }
  }
  return findings;
}

export function checkField(
  doc: MarkdownDoc,
  file: string,
  f: FieldRule,
  ctx: ArtifactContext = DEFAULT_CONTEXT,
): Finding[] {
  if (f.gateOnly && !ctx.gate) return [];
  const found = findFields(doc, f.key)[0];
  const finding = (code: string, message: string): Finding[] => [
    { code, severity: "error", message, file, line: found?.line },
  ];
  if (!found || found.value === "") {
    // 判定でだけ行うフィールドの検査は値だけを見る（欠落は通常の検査が報告する）
    return f.gateOnly ? [] : finding("field.missing", `「- ${f.key}: 値」がありません`);
  }
  const ok =
    (!f.oneOf || f.oneOf.includes(found.value)) &&
    (!f.pattern || new RegExp(f.pattern).test(found.value));
  if (ok && f.inColumn && !hasPlaceholder(found.value)) {
    const { section, column } = f.inColumn;
    const s = findSection(doc, section);
    const table = s && parseTables(doc, s).find((t) => t.header.includes(column));
    const ci = table ? table.header.indexOf(column) : -1;
    const values = (table?.rows ?? []).map((r) => unquoteCell(r.cells[ci] ?? ""));
    if (!values.includes(found.value)) {
      return finding(
        "field.invalid",
        `「${f.key}」の値「${found.value}」が、節「${section}」の表の列「${column}」にありません`,
      );
    }
  }
  // 入力記録に行が無ければ、入力記録の検査が報告する
  const pinned = f.input === undefined ? undefined : ctx.inputCommits?.get(f.input);
  if (ok && pinned !== undefined && unquoteCell(found.value) !== pinned) {
    return finding(
      "field.input",
      `「${f.key}」の値「${found.value}」が、入力記録の「${f.input}」のコミット ${pinned} と違います`,
    );
  }
  if (ok) return [];
  if (f.gateOnly) {
    const need = f.oneOf ? f.oneOf.join(" / ") : `形式 ${f.pattern}`;
    return finding("field.gate", `「${f.key}」が「${found.value}」です（判定には ${need} が必要）`);
  }
  if (f.oneOf && !f.oneOf.includes(found.value)) {
    return finding(
      "field.invalid",
      `「${f.key}」の値「${found.value}」は ${f.oneOf.join(" / ")} のいずれでもありません`,
    );
  }
  return finding(
    "field.invalid",
    `「${f.key}」の値「${found.value}」が形式 ${f.pattern} に合いません`,
  );
}

/** 節（perSubsection なら直下の各節）に、言語と最初の語が合うコードブロックがあること */
export function checkBlock(doc: MarkdownDoc, file: string, b: BlockRule): Finding[] {
  const parent = findSection(doc, b.section);
  if (!parent) return []; // 節の欠落は sections の検査で報告する
  const targets = b.perSubsection ? childSections(doc, parent) : [parent];
  const want = `${b.language}${b.firstWord ? ` の ${b.firstWord}` : ""}`;
  return targets
    .filter(
      (s) =>
        !blocksIn(doc, s).some(
          (bl) =>
            bl.language.toLowerCase() === b.language.toLowerCase() &&
            (b.firstWord === undefined || bl.firstWord === b.firstWord),
        ),
    )
    .map((s) => ({
      code: "block.missing",
      severity: "error",
      message: `節「${s.heading.text}」に ${want} のコードブロックがありません`,
      file,
      line: s.heading.line,
    }));
}

/** 節の直下に、見出しが pattern に合う節が 1 つ以上あること */
export function checkHeadings(doc: MarkdownDoc, file: string, h: HeadingRule): Finding[] {
  const parent = findSection(doc, h.section);
  if (!parent) return []; // 節の欠落は sections の検査で報告する
  const re = new RegExp(h.pattern, "u");
  if (childSections(doc, parent).some((s) => re.test(s.heading.text))) return [];
  return [
    {
      code: "section.heading.missing",
      severity: "error",
      message: `節「${h.section}」の下に、見出しが ${h.pattern} に合う節がありません`,
      file,
      line: parent.heading.line,
    },
  ];
}

/** 成果物と一緒に要るファイルがあること（column があれば、表の列の値ごとのパス） */
export function checkCompanion(
  root: string,
  doc: MarkdownDoc,
  file: string,
  c: CompanionRule,
): Finding[] {
  let paths = [c.path];
  if (c.column !== undefined) {
    const section = findSection(doc, c.section ?? "");
    const column = c.column;
    const table = section
      ? parseTables(doc, section).find((t) => t.header.includes(column))
      : undefined;
    // 節・表の欠落は sections と tables の検査が報告する
    if (!table) return [];
    const ci = table.header.indexOf(column);
    paths = table.rows
      .map((r) => unquoteCell(r.cells[ci] ?? ""))
      .filter((v) => v !== "" && !hasPlaceholder(v))
      .map((v) => c.path.replaceAll("{id}", v));
  }
  return [...new Set(paths)]
    .filter((p) => !exists(root, posix.normalize(p)))
    .map((p) => ({
      code: "file.companion.missing",
      severity: "error" as const,
      message: `${p} がありません`,
      file,
    }));
}

const looksLikePath = (p: string) =>
  p !== "" &&
  !/\s/.test(p) &&
  !/^[a-z][a-z0-9+.-]*:/i.test(p) &&
  (p.includes("/") || /\.(md|feature|json|ya?ml)$/.test(p));

/** 参照元の節に書いたパス。`…` はルートからの相対、[…](…) は文書の位置からの相対 */
export function sourcePaths(
  doc: MarkdownDoc,
  file: string,
  sectionName: string,
): { path: string; line: number }[] {
  const section = findSection(doc, sectionName);
  if (!section) return [];
  const out: { path: string; line: number }[] = [];
  for (let line = section.startLine; line <= section.endLine; line++) {
    const text = doc.lines[line - 1] ?? "";
    for (const m of text.matchAll(/`([^`]+)`/g)) {
      const p = (m[1] ?? "").replace(/[#@].*$/, "");
      if (looksLikePath(p)) out.push({ path: posix.normalize(p), line });
    }
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const p = (m[1] ?? "").replace(/#.*$/, "");
      if (looksLikePath(p)) {
        out.push({ path: posix.normalize(posix.join(posix.dirname(file), p)), line });
      }
    }
  }
  return out;
}

/** 「（入力）」に続く文字列が、入力記録の「入力」の名前のどれかで始まり、その後が終わりか区切りか */
export function isInputName(rest: string, names: string[]): boolean {
  return names.some(
    (n) =>
      rest.startsWith(n) &&
      (rest.length === n.length || /^[\s、，,:：（(`]/.test(rest.slice(n.length))),
  );
}

/** 参照元の節の「（入力）<名前>」。name は区切り（、，,:：（(`）の前まで */
export function sourceInputs(
  doc: MarkdownDoc,
  sectionName: string,
): { rest: string; name: string; line: number }[] {
  const section = findSection(doc, sectionName);
  if (!section) return [];
  const out: { rest: string; name: string; line: number }[] = [];
  for (let line = section.startLine; line <= section.endLine; line++) {
    const text = doc.lines[line - 1] ?? "";
    let at = text.indexOf(INPUT_SOURCE);
    while (at >= 0) {
      const rest = text.slice(at + INPUT_SOURCE.length).trim();
      out.push({ rest, name: rest.split(/[、，,:：（(`]/)[0]?.trim() ?? "", line });
      at = text.indexOf(INPUT_SOURCE, at + INPUT_SOURCE.length);
    }
  }
  return out;
}

export function finalize(result: CheckResult): CheckResult {
  if (result.status !== "skip") {
    result.status = result.findings.some((f) => f.severity === "error") ? "fail" : "pass";
  }
  return result;
}

/** Markdown の成果物 1 ファイルの検査 */
function checkFile(
  root: string,
  file: string,
  rule: ArtifactRule,
  ctx: ArtifactContext,
): Finding[] {
  const findings: Finding[] = [];
  const doc = parseMarkdown(readText(root, file));
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });

  for (const p of findMarkdownPlaceholders(doc)) {
    err("placeholder.remaining", `記入欄 ${p.text} が残っています`, p.line);
  }
  for (const name of rule.sections ?? []) {
    const s = findSection(doc, name);
    if (!s) err("section.missing", `必須の節「${name}」がありません`);
    else if (!sectionHasContent(doc, s))
      err("section.empty", `節「${name}」が空です`, s.heading.line);
  }
  for (const t of rule.tables ?? []) findings.push(...checkTable(doc, file, t, ctx));
  for (const f of rule.fields ?? []) findings.push(...checkField(doc, file, f, ctx));
  for (const b of rule.blocks ?? []) findings.push(...checkBlock(doc, file, b));
  for (const h of rule.headings ?? []) findings.push(...checkHeadings(doc, file, h));
  for (const c of rule.companions ?? []) findings.push(...checkCompanion(root, doc, file, c));
  if (rule.sourceSection) {
    for (const p of sourcePaths(doc, file, rule.sourceSection)) {
      if (!pathResolves(root, p.path)) {
        err("path.unresolved", `参照元のパス ${p.path} が存在しません`, p.line);
      }
    }
    const names = ctx.inputNames;
    if (names !== undefined) {
      for (const s of sourceInputs(doc, rule.sourceSection)) {
        if (!isInputName(s.rest, names)) {
          err(
            "source.input.unknown",
            `参照元の${INPUT_SOURCE}${s.name}が入力記録の「入力」にありません`,
            s.line,
          );
        }
      }
    }
  }
  return findings;
}

/** 成果物 1 件（files なら一致する全ファイル）の検査。ファイルが無く必須でなければ skip */
export function checkArtifact(
  root: string,
  rule: ArtifactRule,
  idPrefix = "artifact",
  ctx: ArtifactContext = DEFAULT_CONTEXT,
): CheckResult {
  const target = rule.files ?? rule.path ?? "";
  const result: CheckResult = {
    id: `${idPrefix}:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target,
    status: "pass",
    findings: [],
  };
  if (rule.gateOnly && !ctx.gate) {
    result.status = "skip";
    result.reason = "判定でだけ行う検査";
    return result;
  }
  const { required, reason } = isRequired(root, rule);
  const files = rule.files ? globFiles(root, [rule.files]) : exists(root, target) ? [target] : [];
  if (files.length === 0) {
    if (required) {
      result.findings.push({
        code: "file.missing",
        severity: "error",
        message: rule.files
          ? `${rule.title}（${rule.files}）に一致するファイルがありません`
          : `${rule.title}（${target}）がありません`,
        file: rule.files ? undefined : target,
      });
    } else {
      result.status = "skip";
      result.reason = reason ?? "任意の成果物で、ファイルが無い";
    }
    return finalize(result);
  }
  for (const file of files) {
    result.findings.push(...checkFile(root, file, rule, ctx));
    if (!rule.files || !ctx.ids) continue;
    const id = stemOf(file);
    if (ctx.ids.classify(id) === null) {
      result.findings.push({
        code: "artifact.filename",
        severity: "error",
        message: `ファイル名 ${id} が ID の形式ではありません`,
        file,
      });
    } else if (ctx.isDefined && !ctx.isDefined(id)) {
      result.findings.push({
        code: "artifact.filename",
        severity: "error",
        message: `ファイル名の ID ${id} が定義されていません`,
        file,
      });
    }
  }
  return finalize(result);
}
