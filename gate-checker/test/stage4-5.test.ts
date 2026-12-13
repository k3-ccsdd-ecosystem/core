// 段階 4（GATE-4 契約承認）と段階 5（GATE-5 BE 完了）の完了条件（docs/reference/process/gates.md の「段階 4 の完了条件」と「段階 5 の完了条件」）。

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runGate } from "../src/run.ts";
import { cleanup, edit, errorCodes, gate, RULES_DIR } from "./helpers.ts";
import { createRemotes, productRoot, type Remotes, removeRemotes, useRemotes } from "./remotes.ts";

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

const be = () => productRoot("todo-be-pass", remotes);
const sub = (root: string, stage: number, subitem: string) =>
  runGate({ stage, root, rulesDir: RULES_DIR, subitem, write: false }).result;
const OPENAPI = "docs/04-api/openapi.yaml";
const MODEL = "docs/04-api/data-model.md";
const CONTRACT = "docs/04-api/contract-check.md";
const SEQ = "docs/05-backend/sequences.md";
const TESTS = "docs/05-backend/api-test-results.md";

describe("合格例（todo-be-pass）", () => {
  it.each([4, 5])("段階 %i の成果物と判定記録が完了条件を満たす", (stage) => {
    const { result } = gate(be(), stage, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.summary.warnings).toBe(0);
  });

  it("段階 4 は ENT と API（openapi.yaml の x-ccsdd-id）を定義する", () => {
    expect(gate(be(), 4).result.ids).toEqual({
      ENT: ["ENT-1", "ENT-2"],
      API: ["API-1", "API-2", "API-3", "API-4"],
    });
  });

  it("段階 5 は SEQ を定義し、API と ENT は段階 4 の成果物から読む", () => {
    const { result } = gate(be(), 5);
    expect(result.ids).toEqual({
      SEQ: ["SEQ-1", "SEQ-2", "SEQ-3", "SEQ-4"],
      API: ["API-1", "API-2", "API-3", "API-4"],
      ENT: ["ENT-1", "ENT-2"],
    });
    expect(result.checks.map((c) => c.id)).toContain("inputs:4-2");
  });
});

describe("段階 4 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "操作に x-ccsdd-id が無い",
      (r) => edit(r, OPENAPI, "      x-ccsdd-id: API-4\n", ""),
      // 検証結果の対応表の API-4 が未解決になる
      ["openapi.id.missing", "id.unresolved"],
    ],
    [
      "x-ccsdd-id に ID が 2 つ",
      (r) => edit(r, OPENAPI, "x-ccsdd-id: API-4", "x-ccsdd-id: [API-4, API-5]"),
      ["openapi.id.count"],
    ],
    [
      "x-ccsdd-id の ID の重複",
      (r) => edit(r, OPENAPI, "x-ccsdd-id: API-4", "x-ccsdd-id: API-3"),
      // 対応表の API-4 は未解決になる（API-3 の行は最初の定義と照らす）
      ["id.duplicate", "id.unresolved"],
    ],
    [
      "x-ccsdd-refs にデータ要求が無い",
      (r) => edit(r, OPENAPI, "x-ccsdd-refs: [DRQ-4]", "x-ccsdd-refs: []"),
      // DRQ-4 の API が無くなり、対応表の API-4 の行も openapi.yaml と食い違う
      ["openapi.refs.missing", "id.coverage", "id.consistency"],
    ],
    [
      "x-ccsdd-refs の ID が未定義",
      (r) => edit(r, OPENAPI, "x-ccsdd-refs: [DRQ-4]", "x-ccsdd-refs: [DRQ-4, DRQ-9]"),
      ["id.unresolved"],
    ],
    [
      "対応表の API が openapi.yaml の参照と食い違う",
      (r) => edit(r, CONTRACT, "| DRQ-2 | SCR-2 | API-2 |", "| DRQ-2 | SCR-2 | API-3 |"),
      ["id.consistency"],
    ],
    ["データ要求が対応表に無い", (r) => edit(r, CONTRACT, /\| DRQ-4 \|.*\n/, ""), ["id.coverage"]],
    [
      "データ要求にエンティティが無い",
      (r) => edit(r, MODEL, /\| DRQ-1 \| ENT-1 \|\n/, ""),
      // ENT-1 もデータ要求に対応しなくなる
      ["id.coverage", "id.coverage"],
    ],
    [
      "エンティティの ID の形式が不正",
      (r) => edit(r, MODEL, "| ENT-2 | ToDo |", "| ENT-02 | ToDo |"),
      ["id.format", "id.unresolved", "id.unresolved", "id.unresolved", "id.unresolved"],
    ],
    [
      "関係の表も「該当なし」も無い",
      (r) =>
        edit(
          r,
          MODEL,
          /## 関係\n[\s\S]*?## データ要求との対応/,
          "## 関係\n\n後で書く\n\n## データ要求との対応",
        ),
      ["table.missing"],
    ],
    [
      "認証方式がテンプレートの選択肢に無い・根拠の制約が CST でない",
      (r) => {
        edit(r, "docs/04-api/auth-errors.md", "- 方式: セッション Cookie", "- 方式: Cookie");
        edit(r, "docs/04-api/auth-errors.md", "- 根拠の制約: CST-1", "- 根拠の制約: 外部条件");
      },
      ["field.invalid", "field.invalid"],
    ],
    [
      "検証結果の対象コミットが 40 桁でない・結果の値が不正",
      (r) => {
        edit(
          r,
          CONTRACT,
          "- 対象コミット: 0123456789abcdef0123456789abcdef01234567",
          "- 対象コミット: HEAD",
        );
        edit(r, CONTRACT, "- モックサーバの結果: 合格", "- モックサーバの結果: 起動した");
      },
      // 判定でだけ行う「モックサーバの結果が合格」も報告する
      ["field.invalid", "field.invalid", "field.gate"],
    ],
    [
      "参照する ID に、このリポジトリで定義した ID",
      (r) => edit(r, "docs/04-api/inputs.md", "| CST-1 |", "| CST-1, ENT-1 |"),
      ["inputs.ids.unresolved"],
    ],
    [
      "固定先に無い画面を対応表に書いた",
      (r) => edit(r, CONTRACT, "| DRQ-1 | SCR-1 | API-1 |", "| DRQ-1 | SCR-9 | API-1 |"),
      ["id.unresolved"],
    ],
    [
      "エラー規約に想定外のエラー（500）の行が無い",
      (r) => edit(r, "docs/04-api/auth-errors.md", "| 想定外のエラー | 500 | core の既定 |\n", ""),
      ["table.coverage.missing"],
    ],
    [
      "一部の操作の応答に 500 が無い",
      (r) =>
        edit(
          r,
          OPENAPI,
          '          description: 追加した ToDo\n        "500":\n          $ref: "#/components/responses/UnexpectedError"\n',
          "          description: 追加した ToDo\n",
        ),
      ["openapi.response.missing"],
    ],
    [
      "lint の警告が空欄（警告が無ければ「なし」と書く）",
      (r) => edit(r, CONTRACT, "- lint の警告: なし", "- lint の警告:"),
      ["field.missing"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = be();
    mutate(root);
    const { result } = gate(root, 4);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("openapi.yaml の構文エラーでは API を定義できず、x-ccsdd-refs も読めない", () => {
    const root = be();
    edit(root, OPENAPI, "x-ccsdd-refs: [DRQ-2]", "x-ccsdd-refs: [DRQ-2");
    const codes = errorCodes(gate(root, 4).result);
    // 構文エラーの件数は YAML の読み込みの報告による
    expect(codes[0]).toBe("yaml.syntax");
    // 認証方式と対応表の API-1〜4 が未解決、全データ要求に API が無い
    expect(codes.filter((c) => c !== "yaml.syntax")).toEqual([
      ...Array(5).fill("id.unresolved"),
      ...Array(4).fill("id.coverage"),
    ]);
  });

  it("関係が無ければ表を置かずに「該当なし（理由）」と書ける", () => {
    const root = be();
    edit(
      root,
      MODEL,
      /## 関係\n[\s\S]*?## データ要求との対応/,
      "## 関係\n\n該当なし（エンティティの間に関係が無い）\n\n## データ要求との対応",
    );
    expect(errorCodes(gate(root, 4).result)).toEqual([]);
  });

  it("openapi.yaml の description とコメントの ID は検査しない", () => {
    const root = be();
    edit(
      root,
      OPENAPI,
      "summary: ログインする",
      "summary: ログインする（DRQ-01、API-99 は検査しない）",
    );
    expect(errorCodes(gate(root, 4).result)).toEqual([]);
  });

  it("全操作の応答に 500 が無ければ、操作ごとに報告する", () => {
    const root = be();
    edit(
      root,
      OPENAPI,
      / {8}"500":\n {10}\$ref: "#\/components\/responses\/UnexpectedError"\n/g,
      "",
    );
    const codes = errorCodes(gate(root, 4).result);
    expect(codes).toEqual(Array(4).fill("openapi.response.missing"));
    expect(errorCodes(sub(root, 4, "4-5"))).toEqual(Array(4).fill("openapi.response.missing"));
  });

  it("500 の応答のキーは、引用符の無い数でもよい。default は 500 の代わりにならない", () => {
    const root = be();
    edit(
      root,
      OPENAPI,
      '          description: ログインした\n        "500":',
      "          description: ログインした\n        500:",
    );
    expect(errorCodes(gate(root, 4).result)).toEqual([]);
    edit(root, OPENAPI, "        500:", "        default:");
    expect(errorCodes(gate(root, 4).result)).toEqual(["openapi.response.missing"]);
  });

  it("lint の警告は、合格でも要約を書ける", () => {
    const root = be();
    edit(
      root,
      CONTRACT,
      "- lint の警告: なし",
      "- lint の警告: operation-4xx-response 1 件（GET /todos）",
    );
    expect(errorCodes(gate(root, 4).result)).toEqual([]);
  });

  it("lint とモックサーバの不合格は、判定では不合格、小項目 4-6 では合格", () => {
    const root = be();
    edit(root, CONTRACT, "- lint の結果: 合格", "- lint の結果: 不合格");
    expect(errorCodes(gate(root, 4).result)).toEqual(["field.gate"]);
    expect(sub(root, 4, "4-6").passed).toBe(true);
  });

  it("小項目 4-5 は openapi.yaml の検査と、その中の ID の指摘だけ", () => {
    const root = be();
    edit(root, OPENAPI, "x-ccsdd-refs: [DRQ-4]", "x-ccsdd-refs: [DRQ-04]");
    const s = sub(root, 4, "4-5");
    expect(s.checks.map((c) => c.id)).toEqual([
      "openapi:openapi",
      "ids:format",
      "ids:duplicate",
      "ids:unresolved",
    ]);
    expect(errorCodes(s)).toEqual(["openapi.refs.missing", "id.format"]);
    expect(sub(root, 4, "4-3").passed).toBe(true);
  });
});

describe("段階 5 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "シーケンスの節に sequenceDiagram のコードブロックが無い",
      (r) =>
        edit(
          r,
          SEQ,
          "```mermaid\nsequenceDiagram\n  C->>H: GET /todos",
          "```mermaid\nflowchart LR\n  C->>H: GET /todos",
        ),
      ["block.missing"],
    ],
    [
      "シーケンスの節にデータフローの表が無い",
      (r) => edit(r, SEQ, "| エンティティ | 操作 |\n|---|---|\n| ENT-2 | 作成 |\n", ""),
      ["table.missing"],
    ],
    [
      "データフローの操作が許されない値",
      (r) => edit(r, SEQ, "| ENT-2 | 更新 |", "| ENT-2 | 完了 |"),
      ["table.cell.invalid"],
    ],
    [
      "シーケンスが API を参照しない（API にシーケンスが無い）",
      (r) => edit(r, SEQ, "- API: API-4\n", ""),
      ["id.coverage", "id.context"],
    ],
    [
      "エンティティにスキーマが無い",
      (r) => edit(r, "docs/05-backend/persistence.md", /\| ENT-2 \| todos .*\n/, ""),
      ["id.coverage"],
    ],
    ["API に試験の結果が無い", (r) => edit(r, TESTS, /\| API-3 \|.*\n/, ""), ["id.coverage"]],
    [
      "試験の対象コミットが 40 桁でない",
      (r) =>
        edit(
          r,
          TESTS,
          "- 対象コミット: 0123456789abcdef0123456789abcdef01234567",
          "- 対象コミット: main",
        ),
      ["field.invalid"],
    ],
    [
      "実行環境要件の項目がそろわない",
      (r) => edit(r, "docs/05-backend/runtime-requirements.md", /\| データ管理 \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "設定値の秘密情報が許されない値",
      (r) => edit(r, "docs/05-backend/local-run.md", "| — | はい |", "| — | 秘密 |"),
      ["table.cell.invalid"],
    ],
    [
      "ローカル実行手順に API の呼び出しの例が無い操作がある",
      (r) => edit(r, "docs/05-backend/local-run.md", /\| API-3 \| POST \/todos .*\n/, ""),
      ["id.coverage"],
    ],
    [
      "ローカル実行手順に実行する場所が無い",
      (r) => edit(r, "docs/05-backend/local-run.md", /- 実行する場所: .*\n/, ""),
      ["field.missing"],
    ],
    [
      "ローカル実行手順に設定値の変え方が無い",
      (r) => edit(r, "docs/05-backend/local-run.md", /- 変え方: .*\n/, ""),
      ["field.missing"],
    ],
    [
      "依存ミドルウェアの表も「該当なし」も無い",
      (r) =>
        edit(
          r,
          "docs/05-backend/local-run.md",
          "該当なし（保存は Node.js の組み込みの SQLite）",
          "SQLite",
        ),
      ["table.missing"],
    ],
    [
      "未定義のシーケンスを参照",
      (r) => edit(r, TESTS, "| API-1 ログインできる |", "| API-1 ログインできる（SEQ-9） |"),
      ["id.unresolved"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = be();
    mutate(root);
    const { result } = gate(root, 5);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("試験の不合格は、判定では不合格、小項目 5-5 では合格", () => {
    const root = be();
    edit(root, TESTS, "| API-4 完了にできる | 合格 |", "| API-4 完了にできる | 不合格 |");
    expect(errorCodes(gate(root, 5).result)).toEqual(["table.cell.gate"]);
    expect(sub(root, 5, "5-5").passed).toBe(true);
  });

  it("どのシーケンスでも読み書きしないエンティティは警告に留める", () => {
    const root = be();
    edit(
      root,
      MODEL,
      "| ENT-2 | ToDo |",
      "| ENT-3 | タグ | id（識別子、必須） | ToDo の分類 |\n| ENT-2 | ToDo |",
    );
    edit(
      root,
      "docs/05-backend/persistence.md",
      "| ENT-2 | todos |",
      "| ENT-3 | tags | id | INTEGER | 主キー |\n| ENT-2 | todos |",
    );
    const { result } = gate(root, 5);
    expect(result.passed).toBe(true);
    expect(result.summary.warnings).toBe(1);
  });

  it("段階 4 の成果物の ID の形式の誤りは、段階 5 では検査しない（定義だけを読む）", () => {
    const root = be();
    edit(root, MODEL, "| ログインする本人 |", "| ログインする本人（ENT-01 は誤記） |");
    expect(errorCodes(gate(root, 4).result)).toEqual(["id.format"]);
    expect(errorCodes(gate(root, 5).result)).toEqual([]);
  });
});
