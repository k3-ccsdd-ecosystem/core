// 段階 3（GATE-3 モック承認）の完了条件（docs/reference/process/gates.md の「段階 3〜6 に共通の検査」と「段階 3 の完了条件」）。固定先は試験の中で作るローカルの git リポジトリ。

import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { valueShape } from "../src/json.ts";
import { loadRules, runGate } from "../src/run.ts";
import { ConfigError } from "../src/types.ts";
import { cleanup, edit, errorCodes, gate, RULES_DIR, read, tempDir, write } from "./helpers.ts";
import {
  createRemotes,
  productRoot,
  REPOS,
  type Remotes,
  removeRemotes,
  useRemotes,
  variantCommit,
} from "./remotes.ts";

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

const fe = () => productRoot("todo-fe-pass", remotes);
const sub = (root: string, subitem: string) =>
  runGate({ stage: 3, root, rulesDir: RULES_DIR, subitem, write: false }).result;
const INPUTS = "docs/03-ui/inputs.md";
const SCR1 = "docs/03-ui/screens/SCR-1.md";
const SCR2 = "docs/03-ui/screens/SCR-2.md";
const MOCK1 = "docs/03-ui/mock-data/SCR-1.json";
const EVAL = "docs/03-ui/evaluation.md";
const DRQ = "docs/03-ui/data-requirements.md";

describe("段階 3 の合格例（todo-fe-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(fe(), 3, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go", mode: "record" });
    expect(result.summary.warnings).toBe(0);
  });

  it("定義した ID は、このリポジトリの DRQ だけ（固定先の ID を含めない）", () => {
    const { result } = gate(fe(), 3);
    expect(result.ids).toEqual({ DRQ: ["DRQ-1", "DRQ-2", "DRQ-3", "DRQ-4"] });
  });

  it("検査の一覧（小項目の順、ID の検査、MVP の範囲の対応）", () => {
    const { result } = gate(fe(), 3);
    expect(result.checks.map((c) => c.id)).toEqual([
      "inputs:3-2",
      "artifact:design-brief",
      "artifact:screens",
      "artifact:design",
      "tokens:design-tokens",
      "artifact:components",
      "json:mock-data",
      "artifact:evaluation",
      "artifact:data-requirements",
      "ids:format",
      "ids:duplicate",
      "ids:unresolved",
      "coverage:mvp-screen-spec",
      "coverage:mvp-ac-spec",
      "coverage:mvp-screen-component",
      "coverage:mvp-screen-mock",
      "coverage:mvp-ac-evaluation",
      "coverage:mvp-screen-drq",
    ]);
  });
});

describe("段階 3 の成果物の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    ["画面仕様の必須節が無い", (r) => edit(r, SCR1, "## 目的", "## 目標"), ["section.missing"]],
    [
      "画面仕様の「出所」に US も受け入れ条件も無い",
      (r) =>
        edit(
          r,
          SCR1,
          "| 表示 | 違反時の表示 | ログインできなかったこと | US-1-AC2 |",
          "| 表示 | 違反時の表示 | ログインできなかったこと | 評価で追加 |",
        ),
      ["table.cell.kind"],
    ],
    [
      "画面仕様の要素の種類が許されない値",
      (r) => edit(r, SCR1, "| ログインボタン | 操作 |", "| ログインボタン | ボタン |"),
      ["table.cell.invalid"],
    ],
    [
      "入力検証の表も「該当なし」も無い",
      (r) => edit(r, SCR1, "該当なし（受け入れ条件に入力の規則が無い）", "後で書く"),
      ["table.missing"],
    ],
    [
      "画面仕様に「通信のエラー」の節が無い",
      (r) => edit(r, SCR2, /## 通信のエラー\n[\s\S]*?(?=## 表示データ)/, ""),
      ["section.missing"],
    ],
    [
      "通信のエラーの表も「該当なし」も無い",
      (r) => edit(r, SCR2, /(## 通信のエラー\n)[\s\S]*?(?=## 表示データ)/, "$1\n後で書く\n\n"),
      ["table.missing"],
    ],
    [
      "通信のエラーの出所が ID でも「core の既定」でもない",
      (r) =>
        edit(r, SCR2, "完了ボタンの近くに出す | core の既定 |", "完了ボタンの近くに出す | 既定 |"),
      ["table.cell.kind"],
    ],
    [
      "「core の既定」は通信のエラーの節でだけ出所に書ける",
      (r) => edit(r, SCR2, "| 一覧を変えない | US-2-AC2 |", "| 一覧を変えない | core の既定 |"),
      // MVP の受け入れ条件 US-2-AC2 も、どの画面仕様の出所にも無くなる
      ["table.cell.kind", "id.coverage"],
    ],
    [
      "画面仕様の表の出所が空欄",
      (r) => edit(r, SCR2, "| 一覧を変えない | US-2-AC2 |", "| 一覧を変えない |  |"),
      // MVP の受け入れ条件 US-2-AC2 も、どの画面仕様の出所にも無くなる
      ["table.cell.empty", "id.coverage"],
    ],
    [
      "ファイル名の画面 ID が定義されていない（画面遷移に無い）",
      (r) => write(r, "docs/03-ui/screens/SCR-9.md", read(r, SCR1)),
      ["artifact.filename"],
    ],
    [
      "ファイル名が画面 ID ではない",
      (r) => write(r, "docs/03-ui/screens/login.md", read(r, SCR1)),
      ["artifact.filename"],
    ],
    [
      "参照元の（入力）の名前が入力記録に無い",
      (r) => edit(r, SCR1, "（入力）2-3 画面遷移", "（入力）2-3 画面遷移図"),
      ["source.input.unknown"],
    ],
    [
      "未定義の受け入れ条件を出所に書いた",
      (r) =>
        edit(
          r,
          SCR1,
          "| エラー表示 | 表示 | 違反時の表示 | ログインできなかったこと | US-1-AC2 |",
          "| エラー表示 | 表示 | 違反時の表示 | ログインできなかったこと | US-1-AC2, US-1-AC9 |",
        ),
      ["id.unresolved"],
    ],
    [
      "MVP の画面に画面仕様が無い",
      (r) => rmSync(join(r, SCR2)),
      // 他の成果物の参照元、モックデータの sources、states と各状態の値の照合先も無くなる。SCR-2 の受け入れ条件は出所に無くなる
      [
        "path.unresolved",
        "path.unresolved",
        "json.keys.source",
        "json.values.source",
        "path.unresolved",
        "path.unresolved",
        "id.file",
        "id.coverage",
        "id.coverage",
        "id.coverage",
      ],
    ],
    [
      "MVP の画面がコンポーネント一覧に無い",
      (r) => edit(r, "docs/03-ui/components.md", /\| SCR-1 \|/, "| SCR-2 |"),
      ["id.coverage"],
    ],
    ["MVP の画面にモックデータが無い", (r) => rmSync(join(r, MOCK1)), ["id.file"]],
    [
      "モックデータの states が画面仕様の状態とそろわない",
      (r) => edit(r, MOCK1, '"失敗":', '"エラー":'),
      ["json.keys.mismatch", "json.keys.mismatch"],
    ],
    [
      "モックデータの状態の値がオブジェクトではない（表示データの識別名のキーが無い）",
      (r) => edit(r, MOCK1, '"入力前": { "errorMessage": "" }', '"入力前": ["メッセージ"]'),
      ["json.values.type"],
    ],
    [
      "モックデータの状態の値に表示データの識別名が無く、画面仕様に無いキーがある",
      (r) => edit(r, MOCK1, '"入力前": { "errorMessage": "" }', '"入力前": { "message": "" }'),
      ["json.values.mismatch", "json.values.mismatch"],
    ],
    [
      "一覧の行の並び（todos[].title）が配列ではない",
      (r) =>
        edit(
          r,
          "docs/03-ui/mock-data/SCR-2.json",
          '"空": { "todos": [] }',
          '"空": { "todos": {} }',
        ),
      ["json.values.type"],
    ],
    [
      "一覧の行のキーが表示データの項目とそろわない",
      (r) =>
        edit(
          r,
          "docs/03-ui/mock-data/SCR-2.json",
          '{ "title": "牛乳を買う" }',
          '{ "name": "牛乳を買う" }',
        ),
      ["json.values.mismatch", "json.values.mismatch"],
    ],
    [
      "モックデータの screen がファイル名と違う",
      (r) => edit(r, MOCK1, '"screen": "SCR-1"', '"screen": "SCR-2"'),
      ["json.name"],
    ],
    [
      "モックデータの JSON の構文エラー",
      (r) => edit(r, MOCK1, '"screen": "SCR-1",', '"screen": "SCR-1"'),
      ["json.syntax"],
    ],
    [
      "モックデータの記入欄が残っている",
      (r) => edit(r, MOCK1, '"errorMessage": ""', '"errorMessage": "{{メッセージ}}"'),
      ["placeholder.remaining"],
    ],
    [
      "モックデータの sources のパスが無い",
      (r) => edit(r, MOCK1, "docs/03-ui/screens/SCR-1.md", "docs/03-ui/screens/login.md"),
      ["path.unresolved"],
    ],
    [
      "モックデータの sources の（入力）が入力記録に無い",
      (r) =>
        edit(
          r,
          "docs/03-ui/mock-data/SCR-2.json",
          "（入力）2-2 ストーリー群",
          "（入力）2-2 ストーリー",
        ),
      ["source.input.unknown"],
    ],
    [
      "評価の日付と対象コミットの形式が不正",
      (r) => {
        edit(r, EVAL, "- 日付: 2026-11-30", "- 日付: 2026/11/30");
        edit(
          r,
          EVAL,
          "- 対象コミット: 0123456789abcdef0123456789abcdef01234567",
          "- 対象コミット: 0123456",
        );
      },
      ["field.invalid", "field.invalid"],
    ],
    [
      "結果を渡した人に渡し方（対話 / 代行）が無い",
      (r) => edit(r, EVAL, "- 結果を渡した人: evaluator（対話）", "- 結果を渡した人: evaluator"),
      ["field.invalid"],
    ],
    [
      "結果を渡した人の欄が無い（L197 の前の評価結果）",
      (r) => edit(r, EVAL, "- 結果を渡した人: evaluator（対話）\n", ""),
      ["field.missing"],
    ],
    [
      "評価の結果が許されない値",
      (r) => edit(r, EVAL, "| 充足 | 反応が速い |", "| 概ね充足 | 反応が速い |"),
      // 判定でだけ行う「全受け入れ条件が充足」の検査も、充足でない値として報告する
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "MVP の受け入れ条件を評価していない",
      (r) => edit(r, EVAL, /\| US-3-AC1 \|.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "データ要求の種別が許されない値",
      (r) => edit(r, DRQ, "| DRQ-4 | SCR-2 | 更新 |", "| DRQ-4 | SCR-2 | 変更 |"),
      ["table.cell.invalid"],
    ],
    [
      "データ要求の画面に SCR が無い・出所に受け入れ条件が無い",
      (r) =>
        edit(
          r,
          DRQ,
          "| DRQ-4 | SCR-2 | 更新 | ToDo の完了 | `todos[].title` | US-3-AC1 |",
          "| DRQ-4 | 一覧 | 更新 | ToDo の完了 | `todos[].title` | US-3 |",
        ),
      ["table.cell.kind", "table.cell.kind"],
    ],
    ["データ要求の ID の重複", (r) => edit(r, DRQ, "| DRQ-4 |", "| DRQ-3 |"), ["id.duplicate"]],
    [
      "MVP の画面にデータ要求が無い",
      (r) => edit(r, DRQ, "| DRQ-1 | SCR-1 |", "| DRQ-1 | SCR-2 |"),
      ["id.coverage"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    const { result } = gate(root, 3);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("修正点が無ければ表を置かずに「なし」と書ける", () => {
    const root = fe();
    edit(root, EVAL, /## 修正点\n[\s\S]*$/, "## 修正点\n\nなし\n");
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
  });

  it("読み書きの無い画面は、通信のエラーの表を置かずに「該当なし（理由）」と書ける", () => {
    const root = fe();
    edit(
      root,
      SCR2,
      /(## 通信のエラー\n)[\s\S]*?(?=## 表示データ)/,
      "$1\n該当なし（表示データを読まず、データを作る・変える・消す操作も無い）\n\n",
    );
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
  });

  it("通信のエラーの出所は、受け入れ条件でも「core の既定」でもよい", () => {
    const { result } = gate(fe(), 3);
    expect(errorCodes(result)).toEqual([]);
  });
});

describe("画面仕様の「状態ごとの見え方」（L240、L241）", () => {
  /** SCR-2 の「状態」の節の後に「状態ごとの見え方」の節を置く */
  const addSection = (root: string, body: string) =>
    edit(root, SCR2, "## 入力検証", `## 状態ごとの見え方\n\n${body}\n\n## 入力検証`);
  const table = (source: string, look = "タスク名に取り消し線を引く") =>
    `| 要素 | 条件 | 見え方 | 出所 |\n|---|---|---|---|\n| ToDo 一覧 | ToDo が完了 | ${look} | ${source} |`;

  it("節が無い画面仕様は合格のまま（必須節にしない）", () => {
    const root = fe();
    expect(read(root, SCR2)).not.toContain("## 状態ごとの見え方");
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
    expect(sub(root, "3-3").passed).toBe(true);
  });

  it.each([
    ["人の指示（#18）"],
    ["US-3-AC1"],
    ["US-3"],
    ["US-3-AC1, 人の指示（#18）"],
    ["人の指示（#18）, 人の指示（#20）"],
  ])("出所が「%s」の行は合格", (source) => {
    const root = fe();
    addSection(root, table(source));
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
    expect(sub(root, "3-3").passed).toBe(true);
  });

  it("行が無ければ、表を置かずに「該当なし（理由）」と書ける", () => {
    const root = fe();
    addSection(root, "該当なし（所有者の決定が無い）");
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
  });

  it.each([
    ["人の指示"],
    ["人の指示（#0）"],
    ["人の指示（#018）"],
    ["人の指示（18）"],
    ["人の指示(#18)"],
    ["評価で追加"],
  ])("出所が「%s」の行は不合格（ID も「人の指示（#<1 以上の番号>）」も無い）", (source) => {
    const root = fe();
    addSection(root, table(source));
    expect(errorCodes(gate(root, 3).result)).toEqual(["table.cell.kind"]);
    expect(errorCodes(sub(root, "3-3"))).toEqual(["table.cell.kind"]);
  });

  it("空欄の列があれば不合格", () => {
    const root = fe();
    addSection(root, table("人の指示（#18）", ""));
    expect(errorCodes(gate(root, 3).result)).toEqual(["table.cell.empty"]);
  });

  it("節があって、表も「該当なし」も無ければ不合格", () => {
    const root = fe();
    addSection(root, "後で書く");
    expect(errorCodes(gate(root, 3).result)).toEqual(["table.missing"]);
  });

  it("「要素」の見た目を選び直した行は、受け入れ条件の出所を残せば合格し、人の指示だけなら不合格（要素の出所の検査は変えない）", () => {
    const kept = fe();
    edit(
      kept,
      SCR2,
      "| 完了ボタン | 操作 | ほかの操作 | ToDo を完了にする | US-3-AC1 |",
      "| 完了ボタン | 操作 | 選ぶ入力 | ToDo を完了にする | US-3-AC1, 人の指示（#18） |",
    );
    expect(errorCodes(gate(kept, 3).result)).toEqual([]);
    const only = fe();
    edit(
      only,
      SCR2,
      "| 完了ボタン | 操作 | ほかの操作 | ToDo を完了にする | US-3-AC1 |",
      "| 完了ボタン | 操作 | ほかの操作 | ToDo を完了にする | US-3-AC1 |\n| 未完了に戻すボタン | 操作 | ほかの操作 | ToDo を未完了に戻す | 人の指示（#18） |",
    );
    expect(errorCodes(gate(only, 3).result)).toEqual(["table.cell.kind"]);
  });

  it("kindsOrPatterns が正規表現として読めなければ設定の誤り", () => {
    const dir = tempDir();
    cpSync(RULES_DIR, dir, { recursive: true });
    edit(dir, "stage-3.json", "人の指示（#[1-9][0-9]*）", "人の指示（#[1-9");
    expect(() => loadRules(dir, 3)).toThrow(ConfigError);
  });
});

describe("判定でだけ行う検査（gateOnly）", () => {
  it("評価の不充足と修正点の未解消は、判定では不合格、小項目 3-8 では合格", () => {
    const root = fe();
    edit(root, EVAL, "| 充足 | 反応が速い |", "| 不充足 | 完了しても消えない |");
    edit(root, EVAL, "| #3 | 解消 |", "| #3 | 未解消 |");
    const { result } = gate(root, 3);
    expect(errorCodes(result)).toEqual(["table.cell.gate", "table.cell.gate"]);
    expect(
      result.checks.find((c) => c.id === "artifact:evaluation")?.findings[0]?.message,
    ).toContain("判定には 充足 が必要");
    const s = sub(root, "3-8");
    expect(s.passed).toBe(true);
    expect(s.checks.map((c) => c.id)).toEqual([
      "artifact:evaluation",
      "ids:format",
      "ids:duplicate",
      "ids:unresolved",
    ]);
  });

  describe("修正点の状態と Issue（L247）", () => {
    const URL = "https://github.com/k3-ccsdd-ecosystem/todo-spec/issues/2";
    const warnings = (result: ReturnType<typeof sub>) =>
      result.checks.flatMap((c) => c.findings.filter((f) => f.severity === "warning"));
    const row = (issue: string, state: string) => `| ${issue} | ${state} |`;

    it("見送りの行は、判定でも合格し、修正点と Issue を警告に出す。小項目 3-8 では警告を出さない", () => {
      const root = fe();
      edit(root, EVAL, row("#3", "解消"), row(URL, "見送り"));
      const { result } = gate(root, 3);
      expect(errorCodes(result)).toEqual([]);
      expect(result.passed).toBe(true);
      const w = warnings(result);
      expect(w.map((f) => f.code)).toEqual(["table.row.warning"]);
      expect(w[0]?.message).toContain("見送った修正点");
      expect(w[0]?.message).toContain("エラー表示を入力欄の下に移す");
      expect(w[0]?.message).toContain(URL);
      expect(result.summary.warnings).toBe(1);
      const s = sub(root, "3-8");
      expect(s.passed).toBe(true);
      expect(warnings(s)).toEqual([]);
    });

    it("見送りの行の Issue が #<番号> なら、判定でも小項目 3-8 でも不合格", () => {
      const root = fe();
      edit(root, EVAL, row("#3", "解消"), row("#2", "見送り"));
      expect(errorCodes(gate(root, 3).result)).toEqual(["table.cell.invalid"]);
      expect(errorCodes(sub(root, "3-8"))).toEqual(["table.cell.invalid"]);
    });

    it("未解消の行は Issue の URL でも小項目 3-8 では合格し、判定では不合格", () => {
      const root = fe();
      edit(root, EVAL, row("#3", "解消"), row(URL, "未解消"));
      expect(errorCodes(sub(root, "3-8"))).toEqual([]);
      expect(errorCodes(gate(root, 3).result)).toEqual(["table.cell.gate"]);
    });

    it("画面仕様への依頼の Issue の番号（#<番号>）の未解消の行は、小項目 3-8 では合格し、判定では不合格（L270）", () => {
      const root = fe();
      edit(root, EVAL, row("#3", "解消"), row("#7", "未解消"));
      expect(errorCodes(sub(root, "3-8"))).toEqual([]);
      expect(errorCodes(gate(root, 3).result)).toEqual(["table.cell.gate"]);
    });

    it.each([
      ["状態が未解消 / 解消 / 見送りのどれでもない", row("#3", "保留"), ["table.cell.invalid"]],
      ["Issue が #<番号> でも Issue の URL でもない", row("3", "解消"), ["table.cell.invalid"]],
      [
        "Issue が Issue の URL でない GitHub の URL",
        row("https://github.com/k3-ccsdd-ecosystem/todo-spec/pull/2", "解消"),
        ["table.cell.invalid"],
      ],
    ])("%s なら、小項目 3-8 で不合格", (_name, replacement, codes) => {
      const root = fe();
      edit(root, EVAL, row("#3", "解消"), replacement);
      expect(errorCodes(sub(root, "3-8"))).toEqual(codes);
    });

    it("修正点が「なし」なら、判定で合格し、警告を出さない", () => {
      const root = fe();
      edit(root, EVAL, /\| 修正点 \| 受け入れ条件[\s\S]*?\| 解消 \|\n/, "なし\n");
      const { result } = gate(root, 3);
      expect(errorCodes(result)).toEqual([]);
      expect(warnings(result)).toEqual([]);
    });

    it.each([
      ["patterns", '"^#[1-9][0-9]*$"', '"^#[1-9"'],
      ["rowValues[].pattern", '"pattern": "^https', '"pattern": "^https(://'],
    ])("%s が正規表現として読めなければ設定の誤り", (_key, from, to) => {
      const dir = tempDir();
      cpSync(RULES_DIR, dir, { recursive: true });
      edit(dir, "stage-3.json", from, to);
      expect(() => loadRules(dir, 3)).toThrow(ConfigError);
    });
  });

  it("評価の結果が記入欄のまま（評価者が伝える前）なら、小項目 3-8 も不合格", () => {
    const root = fe();
    edit(root, EVAL, "| 充足 | 反応が速い |", "| {{充足 / 不充足}} | {{メモ}} |");
    expect(errorCodes(sub(root, "3-8"))).toEqual([
      "placeholder.remaining",
      "placeholder.remaining",
      "table.cell.invalid",
    ]);
  });

  it("評価結果の「モックの状態」が空欄なら、小項目 3-8 も不合格（L120）", () => {
    const root = fe();
    edit(root, EVAL, "開いている | 一覧あり |", "開いている |  |");
    expect(errorCodes(sub(root, "3-8"))).toEqual(["table.cell.empty"]);
  });

  it("評価結果の「前提」が空欄なら、小項目 3-8 も不合格（L122）", () => {
    const root = fe();
    edit(root, EVAL, "| SCR-2 | 一覧に「牛乳を買う」がある |", "| SCR-2 |  |");
    expect(errorCodes(sub(root, "3-8"))).toEqual(["table.cell.empty"]);
  });

  it("評価の手順のコマンド、開く URL、モックの状態の選び方、対話を始めるコマンドが無ければ、小項目 3-8 も不合格（L124）", () => {
    const root = fe();
    edit(root, EVAL, "| 依存を導入する | `npm ci` |", "| 依存を導入する | |");
    edit(root, EVAL, /- 開く URL: .*\n/, "");
    edit(root, EVAL, /- モックの状態の選び方: .*\n/, "");
    edit(root, EVAL, /```bash\n[\s\S]*?```\n/, "");
    expect(errorCodes(sub(root, "3-8"))).toEqual([
      "table.cell.empty",
      "field.missing",
      "field.missing",
      "block.missing",
    ]);
  });

  it("「カラーモードの切り替え方」が無いか空なら、小項目 3-8 で不合格（L170）", () => {
    const root = fe();
    edit(root, EVAL, /- カラーモードの切り替え方: .*\n/, "");
    expect(errorCodes(sub(root, "3-8"))).toEqual(["field.missing"]);
    const empty = fe();
    edit(empty, EVAL, /- カラーモードの切り替え方: .*\n/, "- カラーモードの切り替え方: \n");
    expect(errorCodes(sub(empty, "3-8"))).toEqual(["field.missing"]);
  });

  it("「結果の渡し方」のコードブロックが Claude Code の起動でない（引数で結果を渡す変更の前の形）なら、小項目 3-8 で不合格（L124）", () => {
    const root = fe();
    edit(
      root,
      EVAL,
      "```bash\nclaude\n```",
      '```bash\nbash .ccsdd/scripts/run-stage.sh 3 3-8 "評価者: <GitHub アカウント>"\n```',
    );
    expect(errorCodes(sub(root, "3-8"))).toEqual(["block.missing"]);
  });

  it("前提の列、評価の手順、結果の渡し方の無い構成（テンプレートの変更の前）は、小項目 3-8 で不合格（L125）", () => {
    const root = fe();
    edit(root, EVAL, /\| 手順 \| コマンド \|[\s\S]*?\| モックを起動する \|.*\n/, "");
    edit(root, EVAL, /- 開く URL: .*\n/, "");
    edit(root, EVAL, /- モックの状態の選び方: .*\n/, "");
    edit(root, EVAL, "| 画面 | 前提 | モックの状態 |", "| 画面 | モックの状態 |");
    edit(root, EVAL, /## 結果の渡し方\n[\s\S]*?(?=## 修正点)/, "");
    expect(errorCodes(sub(root, "3-8"))).toEqual([
      "section.missing",
      "table.missing",
      "table.missing",
      "field.missing",
      "field.missing",
    ]);
  });
});

describe("小項目の検査（--subitem）", () => {
  it("3-3 は画面仕様とデザインの成果物だけで決め、後の小項目の成果物が無くても合格", () => {
    const root = fe();
    for (const f of ["components.md", "evaluation.md", "data-requirements.md", "mock-data"]) {
      rmSync(join(root, "docs/03-ui", f), { recursive: true });
    }
    expect(gate(root, 3).result.passed).toBe(false);
    const s = sub(root, "3-3");
    expect(s.passed).toBe(true);
    expect(s.checks.map((c) => c.id)).toEqual([
      "artifact:design-brief",
      "artifact:screens",
      "artifact:design",
      "tokens:design-tokens",
      "ids:format",
      "ids:duplicate",
      "ids:unresolved",
    ]);
  });

  it("3-3 の ID の指摘は画面仕様の中のものだけ", () => {
    const root = fe();
    edit(
      root,
      SCR1,
      "| エラー表示 | 表示 | 違反時の表示 | ログインできなかったこと | US-1-AC2 |",
      "| エラー表示 | 表示 | 違反時の表示 | ログインできなかったこと | US-1-AC02 |",
    );
    edit(root, DRQ, "| DRQ-4 |", "| DRQ-04 |");
    // 形式の誤った ID は「出所」の受け入れ条件にも数えない
    expect(errorCodes(sub(root, "3-3"))).toEqual(["table.cell.kind", "id.format"]);
    expect(errorCodes(sub(root, "3-9"))).toEqual(["id.format"]);
    expect(sub(root, "3-4").passed).toBe(true);
  });

  it("3-6 はモックデータの検査を含める", () => {
    const root = fe();
    edit(root, MOCK1, '"screen": "SCR-1"', '"screen": "SCR-2"');
    expect(errorCodes(sub(root, "3-6"))).toEqual(["json.name"]);
    expect(sub(root, "3-3").passed).toBe(true);
  });

  it("3-2 は入力記録の検査", () => {
    const s = sub(fe(), "3-2");
    expect(s.passed).toBe(true);
    expect(s.checks[0]?.id).toBe("inputs:3-2");
  });
});

describe("MVP の範囲（docs/reference/process/gates.md の「MVP の範囲」）", () => {
  it("MVP に含まないストーリーの画面と受け入れ条件は、網羅の検査の対象外", () => {
    // spec の MVP スライスで US-2、US-3 を「含まない」にしたコミットを固定する（SCR-2 は MVP の画面でなくなる）
    const commit = variantCommit(remotes, REPOS.spec, {
      "docs/02-ux/mvp.md": (t) =>
        t
          .replace("| US-2 | Must | 含む |", "| US-2 | Could | 含まない |")
          .replace("| US-3 | Should | 含む |", "| US-3 | Could | 含まない |"),
    });
    const root = fe();
    edit(root, INPUTS, new RegExp(remotes.spec, "g"), commit);
    for (const f of [SCR2, "docs/03-ui/mock-data/SCR-2.json"]) rmSync(join(root, f));
    for (const f of ["docs/03-ui/components.md", EVAL, DRQ]) {
      edit(root, f, `\`${SCR2}\``, "（削除）");
    }
    edit(root, EVAL, /\| US-2-AC1 \|.*\n\| US-2-AC2 \|.*\n\| US-3-AC1 \|.*\n/, "");
    edit(root, "docs/03-ui/components.md", /\| TodoInput .*\n\| TodoList .*\n/, "");
    edit(root, DRQ, /\| DRQ-2 \|.*\n\| DRQ-3 \|.*\n\| DRQ-4 \|.*\n/, "");
    const { result } = gate(root, 3);
    expect(errorCodes(result)).toEqual([]);
    // 固定先を更新した記録が無いことは機械チェックの対象外（更新履歴は空欄でなければよい）
    expect(result.passed).toBe(true);
  });

  it("MVP スライスを固定していなければ、範囲を決められず網羅の検査が不合格", () => {
    const root = fe();
    edit(root, INPUTS, /\| 2-4 MVP スライス \|.*\n/, "");
    const { result } = gate(root, 3);
    expect(errorCodes(result)).toEqual([
      "inputs.required.missing",
      // 画面仕様の参照元の（入力）2-4 MVP スライスも入力記録に無くなる
      "source.input.unknown",
      "source.input.unknown",
      ...Array(6).fill("scope.unresolved"),
    ]);
  });
});

describe("モックデータの値の形（json[].valuesMatch。docs/reference/process/gates.md の「段階 3 の完了条件」、L110）", () => {
  it("表示データの識別名から、状態の値のキーと行の並びのキーを作る", () => {
    const shape = valueShape(["errorMessage", "todos[].title", "todos[].done", "count"]);
    expect(shape.keys.sort()).toEqual(["count", "errorMessage", "todos"]);
    expect(Object.fromEntries(shape.rows)).toEqual({ todos: ["title", "done"] });
  });

  it("項目の無い行の並び（todos[]）は、キーだけを求め、行のキーを検査しない", () => {
    const shape = valueShape(["todos[]"]);
    expect(shape.keys).toEqual(["todos"]);
    expect(shape.rows.size).toBe(0);
  });
});
