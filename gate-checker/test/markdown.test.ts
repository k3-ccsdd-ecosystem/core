import { describe, expect, it } from "vitest";
import {
  blocksIn,
  childSections,
  findFields,
  findMarkdownPlaceholders,
  findPlaceholders,
  findSection,
  findToolCallTags,
  firstContentLine,
  parseMarkdown,
  parseTables,
  sectionHasContent,
  splitRow,
  tableHeaderAt,
  unquoteCell,
} from "../src/markdown.ts";

const doc = parseMarkdown(
  [
    "# 題",
    "<!-- コメント",
    "## 消える見出し -->",
    "## 節 A",
    "",
    "```text",
    "## コード内の見出し",
    "```",
    "### 小節",
    "本文",
    "## 節 B",
    "<!-- 説明だけ -->",
    "## 表",
    "| ID | 名前 |",
    "|---|---|",
    "| CST-1 | a \\| b |",
    "| CST-2 |  |",
    "",
    "- 判定: Go",
    "- **日付**：2026-11-09",
  ].join("\r\n"),
);

describe("parseMarkdown", () => {
  it("コメントとコードブロック内の見出しを無視し、行番号を保つ", () => {
    expect(doc.headings.map((h) => [h.text, h.line])).toEqual([
      ["題", 1],
      ["節 A", 4],
      ["小節", 9],
      ["節 B", 11],
      ["表", 13],
    ]);
  });

  it("節の範囲は同じか上位の見出しの前まで（下位の節を含む）", () => {
    const a = findSection(doc, "節 A");
    expect(a && [a.startLine, a.endLine]).toEqual([5, 10]);
    expect(a && sectionHasContent(doc, a)).toBe(true);
  });

  it("コメントだけの節は空", () => {
    const b = findSection(doc, "節 B");
    expect(b && sectionHasContent(doc, b)).toBe(false);
  });
});

describe("表とフィールド", () => {
  it("表の見出しと行を読む（\\| はセル内の |）", () => {
    const [table] = parseTables(doc);
    expect(table?.header).toEqual(["ID", "名前"]);
    expect(table?.rows.map((r) => r.cells)).toEqual([
      ["CST-1", "a | b"],
      ["CST-2", ""],
    ]);
  });

  it("splitRow は前後の | を除く", () => {
    expect(splitRow("| a | b |")).toEqual(["a", "b"]);
    expect(splitRow("a | b")).toEqual(["a", "b"]);
  });

  it("「- キー: 値」を読む（太字、全角コロンも可）", () => {
    expect(findFields(doc, "判定")[0]?.value).toBe("Go");
    expect(findFields(doc, "日付")[0]?.value).toBe("2026-11-09");
    expect(findFields(doc, "無い")).toEqual([]);
  });

  it("記入欄 {{...}} を見つける", () => {
    expect(findPlaceholders(["a {{x}} b {{y}}", "c"])).toEqual([
      { text: "{{x}}", line: 1 },
      { text: "{{y}}", line: 1 },
    ]);
  });

  it("Markdown の記入欄は、コードブロックとインラインコードの中を数えない", () => {
    const md = parseMarkdown(
      [
        "所見: 記入欄 `{{...}}` の残りは無い。``a ` {{b}}``",
        "残り {{x}} と {{`パス`}}",
        "閉じない ` {{y}}",
        "\\`{{z}}\\`",
        "```text",
        "{{コード}}",
        "```",
      ].join("\n"),
    );
    expect(findMarkdownPlaceholders(md)).toEqual([
      { text: "{{x}}", line: 2 },
      { text: "{{`パス`}}", line: 2 },
      { text: "{{y}}", line: 3 },
      { text: "{{z}}", line: 4 },
    ]);
  });
});

describe("ツール呼び出しの記法のタグだけの行（L404）", () => {
  it("コードブロックの外のタグだけの行を拾い、文の中・コードブロック・コメントの中と、ほかの名前のタグは拾わない", () => {
    const md = parseMarkdown(
      [
        "本文",
        "  </content>",
        '<invoke name="Write">',
        '<parameter name="x">',
        "</invoke>",
        "<function_calls>",
        "</function_calls>\t",
        "文の中の <invoke> は拾わない",
        '<parameter name="a">値</parameter>',
        "<details>",
        "</contents>",
        "<invoked>",
        "<!--",
        "</invoke>",
        "-->",
        "```xml",
        "</invoke>",
        "```",
      ].join("\n"),
    );
    expect(findToolCallTags(md)).toEqual([
      { text: "</content>", line: 2 },
      { text: '<invoke name="Write">', line: 3 },
      { text: '<parameter name="x">', line: 4 },
      { text: "</invoke>", line: 5 },
      { text: "<function_calls>", line: 6 },
      { text: "</function_calls>", line: 7 },
    ]);
  });
});

describe("段階 3〜6 で使う読み方", () => {
  const md = parseMarkdown(
    [
      "## シーケンス",
      "",
      "### SEQ-1: 追加",
      "",
      "```mermaid",
      "",
      "sequenceDiagram",
      "  A->>B: x",
      "```",
      "",
      "| エンティティ | 操作 |",
      "|---|---|",
      "| ENT-1 | 作成 \\| 更新 |",
      "",
      "#### 補足",
      "",
      "```text",
      "```",
      "### SEQ-2: 一覧",
      "",
      "該当なし（理由）",
      "## 次",
    ].join("\n"),
  );

  it("コードブロックの言語と最初の語", () => {
    expect(md.blocks).toEqual([
      { line: 5, endLine: 9, language: "mermaid", firstWord: "sequenceDiagram" },
      { line: 17, endLine: 18, language: "text", firstWord: "" },
    ]);
  });

  it("直下の節と、節の中のコードブロック", () => {
    const parent = findSection(md, "シーケンス");
    const kids = parent ? childSections(md, parent) : [];
    expect(kids.map((k) => k.heading.text)).toEqual(["SEQ-1: 追加", "SEQ-2: 一覧"]);
    expect(kids.map((k) => blocksIn(md, k).length)).toEqual([2, 0]);
    expect(kids[1] && firstContentLine(md, kids[1])).toBe("該当なし（理由）");
  });

  it("表の行の位置から列見出しを引く（\\| はセルの区切りにしない）", () => {
    const line = md.lines[12] ?? "";
    expect(tableHeaderAt(md, 13, line.indexOf("ENT-1") + 1)).toBe("エンティティ");
    expect(tableHeaderAt(md, 13, line.indexOf("更新") + 1)).toBe("操作");
    expect(tableHeaderAt(md, 11, 3)).toBeUndefined();
  });

  it("セルの前後の ` を外す", () => {
    expect(unquoteCell(" `docs/a.md` ")).toBe("docs/a.md");
    expect(unquoteCell("`a` と `b`")).toBe("`a` と `b`");
  });
});
