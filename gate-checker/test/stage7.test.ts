// 段階 7（GATE-7 非機能要件承認）の完了条件（docs/reference/process/gates.md の「段階 7 の完了条件」）と、要件の文の EARS の型。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkTable } from "../src/artifacts.ts";
import { checkEars } from "../src/ears.ts";
import { parseMarkdown } from "../src/markdown.ts";
import { runGate } from "../src/run.ts";
import type { TableRule } from "../src/types.ts";
import { cleanup, edit, errorCodes, gate, RULES_DIR, TEMPLATES_DIR, write } from "./helpers.ts";
import { createRemotes, productRoot, type Remotes, removeRemotes, useRemotes } from "./remotes.ts";

describe("EARS の型", () => {
  it.each([
    ["常時", "BE は、保存するデータを保存時と通信時に暗号化すること。"],
    [
      "イベント",
      "利用者が一覧の画面を開いたとき、BE は、95 パーセンタイルで 1 秒以内に一覧を返すこと。",
    ],
    ["状態", "計画停止の時間帯の間、FE は、停止中であることを表示すること。"],
    ["異常", "障害で BE が停止した場合、運用者は、1 時間以内に BE を復旧すること。"],
  ])("%s の型に合う", (type, text) => {
    expect(checkEars(text)).toEqual({ ok: true, type });
  });

  it("応答には読点を入れてよい", () => {
    expect(checkEars("BE は、保存時と通信時に、データを暗号化すること。")).toEqual({
      ok: true,
      type: "常時",
    });
  });

  it.each([
    ["型の語が無い", "BE が、保存するデータを暗号化すること。", "「とき」「間」「場合」「は」"],
    ["「こと。」で終わらない", "BE は、保存するデータを暗号化する。", "「こと。」で終わって"],
    ["「。」が 2 つ", "BE は、データを暗号化すること。通信も暗号化すること。", "末尾の 1 つだけ"],
    [
      "条件の後に「<主語>は、」が無い",
      "利用者が一覧を開いたとき、一覧を返すこと。",
      "「<主語>は、」",
    ],
    ["主語の後に読点が無い", "利用者が一覧を開いたとき、BE が一覧を返すこと。", "「<主語>は、」"],
    [
      "条件に読点がある",
      "利用者が、一覧を開いたとき、BE は、一覧を返すこと。",
      "条件と主語には読点を入れない",
    ],
    [
      "主語に読点がある",
      "利用者が一覧を開いたとき、FE、BE は、一覧を返すこと。",
      "主語には読点を入れない",
    ],
    ["空", "", "文がありません"],
    ["読点が無い", "BE はデータを暗号化すること。", "読点"],
    ["主語が無い", "は、データを暗号化すること。", "主語がありません"],
    ["条件が無い", "とき、BE は、一覧を返すこと。", "条件がありません"],
    ["応答が無い", "BE は、こと。", "応答がありません"],
  ])("%s なら合わない", (_name, text, reason) => {
    const r = checkEars(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain(reason);
  });
});

describe("表を置かない節の「未決定」（tables[].pending）", () => {
  const doc = parseMarkdown(
    [
      "## 非機能要件",
      "",
      "### 性能",
      "",
      "未決定（応答時間の目標）",
      "",
      "### 可用性",
      "",
      "該当なし（理由）",
      "",
    ].join("\n"),
  );
  const base: TableRule = {
    section: "非機能要件",
    perSubsection: true,
    columns: ["ID", "要件", "出所"],
    none: ["該当なし"],
  };

  it("pending の語で始まる節は、小項目の検査では受け付け、判定では不合格にする", () => {
    const rule = { ...base, pending: ["未決定"] };
    expect(checkTable(doc, "r.md", rule, { gate: false })).toEqual([]);
    expect(checkTable(doc, "r.md", rule, { gate: true }).map((f) => f.code)).toEqual([
      "table.pending",
    ]);
  });

  it("pending が無ければ、「未決定」の節は表の欠落になる（perSubsection の各節で none を見る）", () => {
    expect(checkTable(doc, "r.md", base, { gate: false }).map((f) => [f.code, f.line])).toEqual([
      ["table.missing", 3],
    ]);
  });

  it("同じ節に判定でだけ行う表の規則（gateOnly）を重ねても、表の無い節の「未決定」は検出できない", () => {
    expect(
      checkTable(doc, "r.md", { ...base, none: undefined, gateOnly: true }, { gate: true }),
    ).toEqual([]);
  });
});

let remotes: Remotes;
let restore: () => void;
beforeAll(() => {
  remotes = createRemotes();
  restore = useRemotes(remotes);
});
afterEach(cleanup);
afterAll(() => {
  restore();
  removeRemotes();
});

const infra = () => productRoot("todo-infra-pass", remotes);
const REQ = "docs/07-nfr/requirements.md";
const INPUTS7 = "docs/07-nfr/inputs.md";
const sub = (root: string, subitem: string) =>
  runGate({ stage: 7, root, rulesDir: RULES_DIR, subitem, write: false }).result;

/** テンプレートの記入欄を埋めた非機能要件書（出所は CST-1〜7 と人の指示） */
function filledTemplate(): string {
  const sources = ["CST-1", "CST-2", "CST-3", "CST-4", "CST-5", "CST-6", "CST-7"];
  let n = 0;
  return readFileSync(join(TEMPLATES_DIR, "infra/07-nfr/requirements.md"), "utf8")
    .replace(/<!--[\s\S]*?-->\n\n/, "")
    .replace("{{プロダクト名}}", "TODO アプリ")
    .replace(/\{\{[^{}]*EARS の文\}\} \| \{\{出所\}\}/g, () => {
      n += 1;
      return `BE は、要件 ${n} を満たすこと。 | ${sources[n - 1] ?? "人の指示（2026-12-01）"}`;
    });
}

describe("段階 7 の合格例（todo-infra-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(infra(), 7, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids.NFR).toHaveLength(11);
  });

  it("入力記録と非機能要件書を検査する", () => {
    const ids = gate(infra(), 7).result.checks.map((c) => c.id);
    expect(ids.slice(0, 2)).toEqual(["inputs:7-2", "artifact:requirements"]);
  });

  it("テンプレートの記入欄を埋めた非機能要件書が合格する", () => {
    const root = infra();
    write(root, REQ, filledTemplate());
    expect(errorCodes(gate(root, 7).result)).toEqual([]);
  });

  it("「該当なし」の理由で参照した CST も、全制約の対応に数える", () => {
    const root = infra();
    edit(root, REQ, "該当なし（CST-7 で", "該当なし（制約一覧で");
    expect(errorCodes(gate(root, 7).result)).toEqual(["id.coverage"]);
  });
});

describe("段階 7 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "制約一覧の CST が非機能要件で参照されていない",
      (r) =>
        edit(
          r,
          REQ,
          "円以内に収めること。 | CST-5 |",
          "円以内に収めること。 | 人の指示（2026-12-01） |",
        ),
      ["id.coverage"],
    ],
    [
      "要件の文が EARS の型に合わない",
      (r) => edit(r, REQ, "BE は、アクセスのログを", "BE が、アクセスのログを"),
      ["table.cell.ears"],
    ],
    [
      "出所が CST・人の指示・入力のどれでもない",
      (r) => edit(r, REQ, "| 人の指示（2026-12-01） |\n\n### 復旧", "| 一般的な目安 |\n\n### 復旧"),
      ["table.cell.kind"],
    ],
    [
      "人の指示の日付が無い",
      (r) => edit(r, REQ, "| 人の指示（2026-12-01） |\n\n### 復旧", "| 人の指示 |\n\n### 復旧"),
      ["table.cell.kind"],
    ],
    [
      "表の列が空欄",
      (r) =>
        edit(
          r,
          REQ,
          "| NFR-3 | 計画停止の時間帯の間、FE は、停止中であることを表示すること。 |",
          "| NFR-3 | |",
        ),
      ["table.cell.empty"],
    ],
    [
      "9 項目の節が無い",
      (r) => edit(r, REQ, /### 運用制約\n\n\| ID[\s\S]*?\n\n(?=### コスト上限)/, ""),
      ["section.missing"],
    ],
    [
      "項目の節に表も「該当なし」も「未決定」も無い",
      (r) => edit(r, REQ, /該当なし（CST-7 で[^\n]*/, "環境は 1 つ（CST-7）"),
      ["table.missing"],
    ],
    ["NFR の ID の重複", (r) => edit(r, REQ, "| NFR-11 |", "| NFR-10 |"), ["id.duplicate"]],
    [
      "段階 7 の必須の入力が無い",
      (r) => edit(r, INPUTS7, /\| 5-7 実行環境要件 \|.*\n/, ""),
      // 参照元の（入力）5-7 実行環境要件と、出所の（入力）5-7 も、入力記録に無くなる
      ["inputs.required.missing", "source.input.unknown"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 7);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  describe("人の指示の決めた人（L315）", () => {
    const at = "| 人の指示（2026-12-01） |\n\n### 復旧";
    const withSource = (source: string) => (r: string) =>
      edit(r, REQ, at, `| ${source} |\n\n### 復旧`);

    it.each([
      ["決めた人の GitHub アカウント", "人の指示（2026-12-01、example-owner）"],
      ["事前承認の範囲で代行", "人の指示（2026-12-01、example-owner（事前承認の範囲で代行））"],
      ["決めた人の無い古い形", "人の指示（2026-12-14）"],
      ["CST と並べる", "CST-1、人の指示（2026-12-14、example-owner）"],
    ])("合格: %s", (_name, source) => {
      const root = infra();
      withSource(source)(root);
      expect(errorCodes(gate(root, 7).result)).toEqual([]);
      expect(sub(root, "7-3").passed).toBe(true);
    });

    it.each([
      ["@ を付けた", "人の指示（2026-12-01、@example-owner）"],
      ["ハイフンで始まる", "人の指示（2026-12-01、-owner）"],
      ["GitHub アカウントの形でない", "人の指示（2026-12-01、所有者）"],
      ["決めた人が空", "人の指示（2026-12-01、）"],
      ["代行の書き方が違う", "人の指示（2026-12-01、example-owner（代行））"],
      ["日付が無い", "人の指示（example-owner）"],
    ])("不合格: %s", (_name, source) => {
      const root = infra();
      withSource(source)(root);
      expect(errorCodes(gate(root, 7).result)).toEqual(["table.cell.kind"]);
    });
  });

  it("「未決定」の節は、小項目 7-3 では合格、判定では不合格", () => {
    const root = infra();
    edit(
      root,
      REQ,
      /(### 可用性\n\n)\| ID[\s\S]*?\n\n(?=### 復旧)/,
      "$1未決定（稼働率の目標、計画停止の可否）\n\n",
    );
    expect(sub(root, "7-3").passed).toBe(true);
    const { result } = gate(root, 7);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["table.pending"]);
  });

  it("表の節の最後の、負荷の上限と対応時間の「未決定」の行は、小項目 7-3 でも判定でも合格", () => {
    const root = infra();
    edit(
      root,
      REQ,
      "| CST-4 |\n\n### 可用性",
      "| CST-4 |\n\n未決定（負荷の上限の同時数、時間、総リクエスト数）\n\n### 可用性",
    );
    edit(
      root,
      REQ,
      "| 人の指示（2026-12-01） |\n\n### コスト上限",
      "| 人の指示（2026-12-01） |\n\n未決定（対応時間）\n\n### コスト上限",
    );
    expect(sub(root, "7-3").passed).toBe(true);
    expect(errorCodes(gate(root, 7).result)).toEqual([]);
  });

  it("「該当なし」の節の最後の、対応時間の「未決定」の行は、小項目 7-3 でも判定でも合格", () => {
    const root = infra();
    edit(
      root,
      REQ,
      /### 運用制約\n[\s\S]*?\n### コスト上限/,
      "### 運用制約\n\n該当なし（運用の要件の値が入力に無いと所有者が決めた）\n\n未決定（対応時間）\n\n### コスト上限",
    );
    expect(sub(root, "7-3").passed).toBe(true);
    expect(errorCodes(gate(root, 7).result)).toEqual([]);
  });
});
