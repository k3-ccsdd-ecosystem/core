// 成果物の Markdown を、完了条件の検査に必要な範囲だけ解釈する（見出し、節、表、フィールド、記入欄）。

export interface Heading {
  level: number;
  text: string;
  /** 1 始まりの行番号 */
  line: number;
}

export interface Section {
  heading: Heading;
  /** 本文の最初の行（1 始まり） */
  startLine: number;
  /** 本文の最後の行（1 始まり。本文が無ければ startLine - 1） */
  endLine: number;
}

export interface TableRow {
  cells: string[];
  line: number;
}

export interface Table {
  header: string[];
  rows: TableRow[];
  line: number;
}

export interface Field {
  key: string;
  value: string;
  line: number;
}

export interface MarkdownDoc {
  /** HTML コメントを空白に置き換えた行。行番号は元の文書と一致する */
  lines: string[];
  /** 行がコードブロックの内側（区切り行を含む）か */
  inFence: boolean[];
  headings: Heading[];
  blocks: CodeBlock[];
}

export interface CodeBlock {
  /** 開きの区切り行（1 始まり） */
  line: number;
  /** 閉じの区切り行（閉じていなければ文書の最後の行） */
  endLine: number;
  /** 情報文字列の最初の語（例: mermaid）。無ければ "" */
  language: string;
  /** 中身の最初の空でない行の最初の語。無ければ "" */
  firstWord: string;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;
/** インラインコード: 同じ長さの ` の連なりで囲んだ範囲（1 行の中だけを見る。\` は区切りにしない） */
const CODE_SPAN = /(?<![`\\])(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

/** 改行を LF に揃え、HTML コメントを除く（コメント内の改行は残す） */
export function stripHtmlComments(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
}

export function parseMarkdown(text: string): MarkdownDoc {
  const lines = stripHtmlComments(text).split("\n");
  const inFence: boolean[] = [];
  const headings: Heading[] = [];
  const blocks: CodeBlock[] = [];
  let fence: string | null = null;
  let block: CodeBlock | undefined;
  lines.forEach((line, i) => {
    const m = FENCE.exec(line);
    if (fence !== null) {
      inFence.push(true);
      if (m?.[1] && m[1][0] === fence[0] && m[1].length >= fence.length) {
        fence = null;
        if (block) block.endLine = i + 1;
      } else if (block && block.firstWord === "" && line.trim() !== "") {
        block.firstWord = line.trim().split(/\s+/)[0] ?? "";
      }
      return;
    }
    if (m?.[1]) {
      fence = m[1];
      block = { line: i + 1, endLine: lines.length, language: m[2] ?? "", firstWord: "" };
      blocks.push(block);
      inFence.push(true);
      return;
    }
    inFence.push(false);
    const h = HEADING.exec(line);
    if (h?.[1] && h[2] !== undefined) {
      headings.push({ level: h[1].length, text: h[2].trim(), line: i + 1 });
    }
  });
  return { lines, inFence, headings, blocks };
}

export function sectionOf(doc: MarkdownDoc, heading: Heading): Section {
  const idx = doc.headings.indexOf(heading);
  const next = doc.headings.slice(idx + 1).find((h) => h.level <= heading.level);
  return {
    heading,
    startLine: heading.line + 1,
    endLine: next ? next.line - 1 : doc.lines.length,
  };
}

/** 見出しの文字列が name と一致する最初の節 */
export function findSection(doc: MarkdownDoc, name: string): Section | undefined {
  const heading = doc.headings.find((h) => h.text === name);
  return heading ? sectionOf(doc, heading) : undefined;
}

/** 節の直下（1 つ下の水準）の節 */
export function childSections(doc: MarkdownDoc, section: Section): Section[] {
  return doc.headings
    .filter(
      (h) =>
        h.line > section.heading.line &&
        h.line <= section.endLine &&
        h.level === section.heading.level + 1,
    )
    .map((h) => sectionOf(doc, h));
}

/** 節の範囲で始まるコードブロック */
export const blocksIn = (doc: MarkdownDoc, section: Section) =>
  doc.blocks.filter((b) => b.line >= section.startLine && b.line <= section.endLine);

/** 節の本文の、見出しを除く最初の空でない行（無ければ undefined） */
export function firstContentLine(doc: MarkdownDoc, section: Section): string | undefined {
  const headingLines = new Set(doc.headings.map((h) => h.line));
  for (let line = section.startLine; line <= section.endLine; line++) {
    if (headingLines.has(line)) continue;
    const text = (doc.lines[line - 1] ?? "").trim();
    if (text !== "") return text;
  }
  return undefined;
}

/** 節の本文に、見出し以外の文字があるか */
export function sectionHasContent(doc: MarkdownDoc, section: Section): boolean {
  const headingLines = new Set(doc.headings.map((h) => h.line));
  for (let line = section.startLine; line <= section.endLine; line++) {
    if (headingLines.has(line)) continue;
    if ((doc.lines[line - 1] ?? "").trim() !== "") return true;
  }
  return false;
}

export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** セルの値の前後の ` を外す（`docs/a.md` → docs/a.md） */
export const unquoteCell = (cell: string) =>
  cell
    .trim()
    .replace(/^`([^`]*)`$/, "$1")
    .trim();

const isTableLine = (line: string) => /^\s*\|/.test(line);
const isSeparator = (line: string) =>
  isTableLine(line) && splitRow(line).every((c) => /^:?-{3,}:?$/.test(c));

/** 範囲内の表（見出し行 + 区切り行 + 本文行）。範囲を省略すると文書全体 */
export function parseTables(doc: MarkdownDoc, section?: Section): Table[] {
  const start = section ? section.startLine : 1;
  const end = section ? section.endLine : doc.lines.length;
  const tables: Table[] = [];
  let line = start;
  while (line <= end) {
    const text = doc.lines[line - 1] ?? "";
    const next = doc.lines[line] ?? "";
    if (!doc.inFence[line - 1] && isTableLine(text) && line + 1 <= end && isSeparator(next)) {
      const table: Table = { header: splitRow(text), rows: [], line };
      line += 2;
      while (line <= end && !doc.inFence[line - 1] && isTableLine(doc.lines[line - 1] ?? "")) {
        table.rows.push({ cells: splitRow(doc.lines[line - 1] ?? ""), line });
        line++;
      }
      tables.push(table);
      continue;
    }
    line++;
  }
  return tables;
}

/** 表の本文行の、文字の位置（1 始まりの列）を含むセルの列見出し。表の本文行でなければ undefined */
export function tableHeaderAt(
  doc: MarkdownDoc,
  line: number,
  column: number,
  tables: Table[] = parseTables(doc),
): string | undefined {
  const table = tables.find((t) => t.rows.some((r) => r.line === line));
  if (!table) return undefined;
  const text = doc.lines[line - 1] ?? "";
  let cell = -1;
  for (let i = 0; i < column - 1 && i < text.length; i++) {
    if (text[i] === "|" && text[i - 1] !== "\\") cell++;
  }
  return cell >= 0 ? table.header[cell] : undefined;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 「- キー: 値」の行（キーは太字でもよい）。範囲を省略すると文書全体 */
export function findFields(doc: MarkdownDoc, key: string, section?: Section): Field[] {
  const re = new RegExp(
    `^\\s*[-*]\\s+(?:\\*\\*)?${escapeRegExp(key)}(?:\\*\\*)?\\s*[:：]\\s*(.*)$`,
  );
  const start = section ? section.startLine : 1;
  const end = section ? section.endLine : doc.lines.length;
  const fields: Field[] = [];
  for (let line = start; line <= end; line++) {
    if (doc.inFence[line - 1]) continue;
    const m = re.exec(doc.lines[line - 1] ?? "");
    if (m) fields.push({ key, value: (m[1] ?? "").trim(), line });
  }
  return fields;
}

/** 埋め忘れの記入欄（{{...}}）。行の文字列をそのまま見る（Gherkin に使う） */
export function findPlaceholders(lines: string[]): { text: string; line: number }[] {
  const found: { text: string; line: number }[] = [];
  lines.forEach((l, i) => {
    for (const m of l.matchAll(PLACEHOLDER)) found.push({ text: m[0], line: i + 1 });
  });
  return found;
}

/** 行のインラインコードを同じ長さの空白に置き換える */
export function maskInlineCode(line: string): string {
  return line.replace(CODE_SPAN, (m) => " ".repeat(m.length));
}

/** Markdown の埋め忘れの記入欄。コードブロックとインラインコードの中（記入欄の記法の説明や引用）は数えない */
/**
 * ツール呼び出しの記法のタグだけの行: 前後の空白のほかにタグ 1 つだけを持ち、タグの名前（: の前の接頭辞を除く）が
 * invoke、parameter、content、function_calls のどれかの開きか閉じのタグ（L404）
 */
const TOOL_CALL_TAG =
  /^\s*<(?:\/(?:[A-Za-z_][\w.-]*:)?(?:invoke|parameter|content|function_calls)|(?:[A-Za-z_][\w.-]*:)?(?:invoke|parameter|content|function_calls)(?:\s[^<>]*)?)>\s*$/;

/** コードブロックの外の、ツール呼び出しの記法のタグだけの行（HTML コメントの中は見ない） */
export function findToolCallTags(doc: MarkdownDoc): { text: string; line: number }[] {
  const found: { text: string; line: number }[] = [];
  doc.lines.forEach((l, i) => {
    if (!doc.inFence[i] && TOOL_CALL_TAG.test(l)) found.push({ text: l.trim(), line: i + 1 });
  });
  return found;
}

export function findMarkdownPlaceholders(doc: MarkdownDoc): { text: string; line: number }[] {
  const found: { text: string; line: number }[] = [];
  doc.lines.forEach((l, i) => {
    if (doc.inFence[i]) return;
    for (const m of maskInlineCode(l).matchAll(PLACEHOLDER)) {
      found.push({ text: l.slice(m.index, m.index + m[0].length), line: i + 1 });
    }
  });
  return found;
}
