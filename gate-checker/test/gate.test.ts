import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadRules, runGate } from "../src/run.ts";
import { ConfigError } from "../src/types.ts";
import {
  cleanup,
  copyFixture,
  edit,
  errorCodes,
  gate,
  omittedRecord,
  RULES_DIR,
  read,
  tempDir,
  write,
} from "./helpers.ts";

afterEach(cleanup);

describe("合格例（todo-pass）", () => {
  it.each([1, 2])("段階 %i の完了条件を満たす", (stage) => {
    const root = copyFixture("todo-pass");
    const { result } = gate(root, stage);
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("結果 JSON を gates/gate-<n>.result.json に書く", () => {
    const root = copyFixture("todo-pass");
    const { written } = runGate({ stage: 2, root, rulesDir: RULES_DIR });
    expect(written).toBe("gates/gate-2.result.json");
    const json = JSON.parse(read(root, "gates/gate-2.result.json"));
    expect(json).toMatchObject({
      schemaVersion: 1,
      stage: 2,
      gate: "GATE-2",
      mode: "artifacts",
      passed: true,
      commit: null,
      rules: "stage-2.json",
    });
    expect(json.ids).toMatchObject({
      CST: ["CST-1", "CST-2", "CST-3", "CST-4", "CST-5", "CST-6", "CST-7"],
      PER: ["PER-1"],
      US: ["US-1", "US-2", "US-3"],
      "US-AC": ["US-1-AC1", "US-1-AC2", "US-2-AC1", "US-2-AC2", "US-3-AC1"],
      SCR: ["SCR-1", "SCR-2"],
    });
  });

  it("既存システムの更改では現状調査報告が必須、新規では対象外", () => {
    const root = copyFixture("todo-pass");
    const asIs = gate(root, 1).result.checks.find((c) => c.id === "artifact:as-is");
    expect(asIs?.status).toBe("skip");
    edit(root, "docs/01-planning/plan-path.md", "開発パターン: 新規", "開発パターン: 既存");
    const { result } = gate(root, 1);
    expect(result.checks.find((c) => c.id === "artifact:as-is")?.status).toBe("fail");
    expect(errorCodes(result)).toEqual(["file.missing"]);
  });

  it("現状調査報告も参照元のパスを検査する", () => {
    const root = copyFixture("todo-pass");
    edit(root, "docs/01-planning/plan-path.md", "開発パターン: 新規", "開発パターン: 既存");
    const section = (name: string, body: string) => `## ${name}\n\n${body}\n`;
    write(
      root,
      "docs/01-planning/as-is.md",
      [
        "# 現状調査報告: 旧 ToDo\n",
        section("参照元", "- （既存）既存文書: `legacy/README.md`"),
        section("調査範囲と方法", "リポジトリの構造と依存関係を読んだ。"),
        section("構成", "単一の Web アプリ。"),
        section(
          "技術スタック",
          "| 層 | 技術 | バージョン | 備考 |\n|---|---|---|---|\n| BE | Node.js | 18 | なし |",
        ),
        section(
          "設計書の有無",
          "| 文書 | 所在 | 状態 | 備考 |\n|---|---|---|---|\n| 画面仕様 | なし | 無い | なし |",
        ),
        section("開発の実践", "main への直接 push（聞き取りは未確定）。"),
        section(
          "制約に当たる事実",
          "認証はメールアドレスとパスワード（`legacy/README.md` に記載）。",
        ),
      ].join("\n"),
    );
    expect(errorCodes(gate(root, 1).result)).toEqual(["path.unresolved"]);
    write(root, "legacy/README.md", "# 旧 ToDo\n");
    expect(errorCodes(gate(root, 1).result)).toEqual([]);
  });
});

describe("段階 1 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "成果物が無い",
      // 企画書の参照元も research.md を指している
      (r) => rmSync(join(r, "docs/01-planning/research.md")),
      ["file.missing", "path.unresolved"],
    ],
    [
      "成果物が空",
      (r) => write(r, "docs/01-planning/research.md", ""),
      Array(5).fill("section.missing"),
    ],
    [
      "必須節が無い",
      (r) => edit(r, "docs/01-planning/concept.md", "## スコープ外", "## 範囲外"),
      ["section.missing"],
    ],
    [
      "必須節が空（コメントだけ）",
      (r) =>
        edit(r, "docs/01-planning/concept.md", "共有リスト、期限、通知。", "<!-- 後で書く -->"),
      ["section.empty"],
    ],
    [
      "記入欄が残っている",
      (r) => edit(r, "docs/01-planning/brainstorm.md", "案 1 を", "{{持ち込む案}}を"),
      ["placeholder.remaining"],
    ],
    [
      "ツール呼び出しの記法のタグだけの行が残っている（L404）",
      (r) =>
        edit(
          r,
          "docs/01-planning/concept.md",
          "共有リスト、期限、通知。",
          [
            "共有リスト、期限、通知。",
            "</content>",
            '  <parameter name="file_path">docs/01-planning/concept.md</parameter>',
            "</invoke>",
            "<function_calls>",
            '<invoke name="Write">',
          ].join("\n"),
        ),
      ["toolcall.remaining", "toolcall.remaining", "toolcall.remaining", "toolcall.remaining"],
    ],
    [
      "制約一覧の観点が欠けている",
      (r) => edit(r, "docs/01-planning/constraints.md", /\| CST-6 \| 法規 .*\n/, ""),
      ["table.rows.min", "table.coverage.missing"],
    ],
    [
      "表の必須列が空欄",
      (r) => edit(r, "docs/01-planning/constraints.md", "| 月額 3,000 円以内 |", "|  |"),
      ["table.cell.empty"],
    ],
    [
      "計画パスの適用に許されない値",
      (r) =>
        edit(
          r,
          "docs/01-planning/plan-path.md",
          "| 9 | 可観測性導入 | 縮小 |",
          "| 9 | 可観測性導入 | 少し |",
        ),
      ["table.cell.invalid"],
    ],
    [
      "計画パスの基準の出典が無い",
      (r) =>
        edit(
          r,
          "docs/01-planning/plan-path.md",
          "`.ccsdd/docs/reference/process/plan-path-criteria.md`",
          "skill の既定",
        ),
      ["field.invalid"],
    ],
    [
      "開発パターンが不正",
      (r) => edit(r, "docs/01-planning/plan-path.md", "開発パターン: 新規", "開発パターン: 未定"),
      ["field.invalid"],
    ],
    [
      "参照元のパスが存在しない",
      (r) => edit(r, "docs/01-planning/concept.md", "brainstorm.md", "idea.md"),
      ["path.unresolved"],
    ],
    [
      "ブレスト記録の参照元のパスが存在しない",
      (r) =>
        edit(
          r,
          "docs/01-planning/brainstorm.md",
          "プロンプトで受領（2026-11-09）",
          "`memo/idea.md`",
        ),
      ["path.unresolved"],
    ],
    [
      "ID の形式が不正",
      (r) => edit(r, "docs/01-planning/constraints.md", "| CST-6 |", "| CST-06 |"),
      ["id.format"],
    ],
    [
      "ID の重複",
      (r) => edit(r, "docs/01-planning/constraints.md", "| CST-6 |", "| CST-5 |"),
      ["id.duplicate"],
    ],
    [
      "未定義の ID を参照",
      (r) => edit(r, "docs/01-planning/concept.md", "共有リスト、期限、通知。", "CST-9 を参照。"),
      ["id.unresolved"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = copyFixture("todo-pass");
    mutate(root);
    const { result } = gate(root, 1);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });
});

describe("段階 2 の不合格例", () => {
  const story = "docs/02-ux/stories/US-3.feature";
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "Gherkin の構文エラー",
      (r) => edit(r, story, "  @US-3-AC1\n  Scenario:", "  @US-3-AC1\n  Scenari:"),
      // 構文エラーのファイルは ID を定義できないため、他の文書からの参照（screens.md と mvp.md）が未解決になる
      [...Array(5).fill("gherkin.syntax"), "id.unresolved", "id.unresolved"],
    ],
    ["Then が無い", (r) => edit(r, story, /\n\s+Then 一覧から.*/, ""), ["gherkin.scenario.steps"]],
    [
      "Scenario に受け入れ条件の ID が無い",
      (r) => edit(r, story, "  @US-3-AC1\n", ""),
      ["gherkin.scenario.tag"],
    ],
    [
      "受け入れ条件の ID がストーリーと対応しない",
      (r) => edit(r, story, "@US-3-AC1", "@US-2-AC3"),
      ["gherkin.scenario.tag"],
    ],
    [
      "ファイル名と ID が一致しない",
      (r) => edit(r, story, "@US-3 @PER-1", "@US-4 @PER-1"),
      // US-3 が消え（screens.md と mvp.md の参照が未解決）、US-4 は画面と MVP に無い
      [
        "gherkin.filename",
        "gherkin.scenario.tag",
        "id.unresolved",
        "id.unresolved",
        "id.coverage",
        "id.coverage",
      ],
    ],
    [
      "受け入れ条件の ID の重複",
      (r) => edit(r, "docs/02-ux/stories/US-2.feature", "@US-2-AC2", "@US-2-AC1"),
      ["id.duplicate"],
    ],
    [
      "ストーリーがペルソナを参照しない",
      (r) => edit(r, story, "@US-3 @PER-1", "@US-3"),
      ["id.context"],
    ],
    [
      "画面の無いストーリー",
      (r) => edit(r, "docs/02-ux/screens.md", "| US-2, US-3 |", "| US-2 |"),
      ["id.coverage"],
    ],
    [
      "MVP で分類していないストーリー",
      (r) => edit(r, "docs/02-ux/mvp.md", /\| US-3 \| Should .*\n/, ""),
      ["id.coverage"],
    ],
    [
      "MVP スライスの関係する制約がストーリーに無い",
      (r) =>
        edit(
          r,
          "docs/02-ux/mvp.md",
          "| US-2 | Must | 含む | 仮説 1 | なし |",
          "| US-2 | Must | 含む | 仮説 1 | CST-1 |",
        ),
      ["id.consistency"],
    ],
    [
      "ストーリーを参照しない画面",
      // SCR-1 がストーリーを参照せず、US-1 は画面一覧に無くなる
      (r) => edit(r, "docs/02-ux/screens.md", "| 本人確認 | US-1 |", "| 本人確認 | なし |"),
      ["id.coverage", "id.context"],
    ],
    [
      "ジャーニーの「考え・感情」が空欄",
      (r) => edit(r, "docs/02-ux/personas.md", "| 手早く済ませたい |", "|  |"),
      ["table.cell.empty"],
    ],
    [
      "MVP の値が不正",
      (r) => edit(r, "docs/02-ux/mvp.md", "| US-3 | Should | 含む |", "| US-3 | 中 | 含む |"),
      ["table.cell.invalid"],
    ],
    [
      "未定義の画面を参照",
      (r) =>
        edit(
          r,
          "docs/02-ux/screens.md",
          "| SCR-1 | SCR-2 | ログイン成功 |",
          "| SCR-1 | SCR-3 | ログイン成功 |",
        ),
      ["id.unresolved"],
    ],
    [
      "ストーリーが 1 件も無い",
      (r) => {
        for (const n of [1, 2, 3]) write(r, `docs/02-ux/stories/US-${n}.feature`, "");
      },
      // screens.md の 5 か所と mvp.md の 3 か所の US 参照が未解決になる
      [...Array(3).fill("gherkin.feature.missing"), ...Array(8).fill("id.unresolved")],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = copyFixture("todo-pass");
    mutate(root);
    const { result } = gate(root, 2);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("使われていないペルソナは警告に留める", () => {
    const root = copyFixture("todo-pass");
    edit(
      root,
      "docs/02-ux/personas.md",
      "## ジャーニー\n",
      "### PER-2: 鈴木さん\n\n- 対象ユーザー: 個人の利用者\n\n## ジャーニー\n\n### ジャーニー: PER-2\n\n| 段階 | 行動 | 考え・感情 | 接点 | 課題・機会 |\n|---|---|---|---|---|\n| 利用開始 | 見る | なし | 一覧 | なし |\n",
    );
    const { result } = gate(root, 2);
    expect(result.passed).toBe(true);
    expect(result.summary.warnings).toBe(1);
  });
});

describe("不合格例（todo-fail）", () => {
  it("段階 1・2 とも不合格で、主な指摘を返す", () => {
    const root = copyFixture("todo-fail");
    const s1 = errorCodes(gate(root, 1).result);
    const s2 = errorCodes(gate(root, 2).result);
    for (const code of [
      "file.missing",
      "placeholder.remaining",
      "table.coverage.missing",
      "id.format",
    ]) {
      expect(s1).toContain(code);
    }
    for (const code of [
      "gherkin.syntax",
      "gherkin.scenario.steps",
      "id.duplicate",
      "id.coverage",
    ]) {
      expect(s2).toContain(code);
    }
  });
});

describe("判定記録（--record）", () => {
  it.each([1, 2])("合格例の判定記録（gates/gate-%i.md）は合格", (stage) => {
    const root = copyFixture("todo-pass");
    const { result } = gate(root, stage, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result.mode).toBe("record");
  });

  it("判定記録が無い", () => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "gates/gate-1.md"));
    expect(errorCodes(gate(root, 1, true).result)).toEqual(["file.missing"]);
  });

  it("所見のコードの中にある記入欄の記法は、記入欄の残りにしない", () => {
    const root = copyFixture("todo-pass");
    edit(
      root,
      "gates/gate-1.md",
      "### AI レビューの所見\n\nなし",
      "### AI レビューの所見\n\n記入欄 `{{...}}` の残りは無い。\n\n```text\n{{例}}\n```",
    );
    expect(errorCodes(gate(root, 1, true).result)).toEqual([]);
  });

  it("記入欄が残る・題の ID が違う・判定の値が不正", () => {
    const root = copyFixture("todo-pass");
    edit(root, "gates/gate-1.md", "# GATE-1:", "# GATE-2:");
    edit(root, "gates/gate-1.md", "- 判定: Go", "- 判定: {{Go / No-Go}}");
    expect(errorCodes(gate(root, 1, true).result)).toEqual([
      "placeholder.remaining",
      "field.invalid",
      "record.gate.id",
    ]);
  });

  it.each([
    ["判定者", /- 判定者: .*\n/],
    ["日付", /- 日付: .*\n/],
    ["条件", /- 条件: .*\n/],
    ["理由", /- 理由: .*\n/],
  ])("人の判定の「%s」が無い", (_key, line) => {
    const root = copyFixture("todo-pass");
    edit(root, "gates/gate-1.md", line, "");
    expect(errorCodes(gate(root, 1, true).result)).toEqual(["field.missing"]);
  });

  it("日付の形式が不正", () => {
    const root = copyFixture("todo-pass");
    edit(root, "gates/gate-1.md", "- 日付: 2026-11-09", "- 日付: 2026/11/09");
    expect(errorCodes(gate(root, 1, true).result)).toEqual(["field.invalid"]);
  });

  it.each([
    ["@ を付けた", "@example-judge"],
    ["ハイフンで始まる", "-judge"],
    ["ハイフンで終わる", "judge-"],
    ["ハイフンが続く", "example--judge"],
    ["40 文字", "a".repeat(40)],
    ["英数字とハイフン以外の文字", "判定者名"],
    ["2 語", "example-judge（代行）"],
  ])("判定者が GitHub アカウントの形でない: %s（L321）", (_name, judge) => {
    const root = copyFixture("todo-pass");
    edit(root, "gates/gate-1.md", "- 判定者: example-judge", `- 判定者: ${judge}`);
    expect(errorCodes(gate(root, 1, true).result)).toEqual(["field.invalid"]);
  });

  it.each(["a", "Example-Judge-1", "a".repeat(39)])(
    "判定者が GitHub アカウントの形なら合格: %s（L321）",
    (judge) => {
      const root = copyFixture("todo-pass");
      edit(root, "gates/gate-1.md", "- 判定者: example-judge", `- 判定者: ${judge}`);
      expect(errorCodes(gate(root, 1, true).result)).toEqual([]);
    },
  );

  it("「引き渡し物」に段階の文書の表のパスが無い（L190）。末尾の / と ` の有無は問わない", () => {
    const root = copyFixture("todo-pass");
    edit(
      root,
      "gates/gate-2.md",
      "| ペルソナ、ジャーニー | `docs/02-ux/personas.md` | 3-2 |\n",
      "",
    );
    edit(root, "gates/gate-2.md", "`docs/02-ux/stories/`", "docs/02-ux/stories");
    const { result } = gate(root, 2, true);
    expect(errorCodes(result)).toEqual(["record.handoff.missing"]);
    expect(result.checks.at(-1)?.findings[0]?.message).toContain("docs/02-ux/personas.md");
  });

  it("所見の地の文の記入欄の記法は、「人の判定」の節の外の行で placeholder.remaining になり、インラインコードに入れると消える（L211、L212）", () => {
    const root = copyFixture("todo-pass");
    const file = "gates/gate-2.md";
    // 判定の PR を作る前の形: 「人の判定」はテンプレートの記入欄のまま
    edit(
      root,
      file,
      /## 人の判定\n\n[\s\S]*?\n\n## 引き渡し物/,
      [
        "## 人の判定",
        "",
        "- 判定: {{Go / 条件付き Go / 保留 / No-Go}}",
        "- 判定者: {{GitHub アカウント}}",
        "- 日付: {{YYYY-MM-DD}}",
        "- 条件: {{条件付き Go の条件、なければ「なし」}}",
        "- 理由: {{判定の理由}}",
        "",
        "## 引き渡し物",
      ].join("\n"),
    );
    const quote = "見出しが「# ペルソナ、ジャーニー: {{プロダクト名}}」のまま";
    edit(
      root,
      file,
      /(### AI レビューの所見\n\n)/,
      `$1- 低: ${quote}（\`docs/02-ux/personas.md:1\`）\n`,
    );
    const lines = read(root, file).split("\n");
    // 「人の判定」の節: 見出しの行から次の ## の見出しの前まで（行番号は 1 始まり）
    const start = lines.indexOf("## 人の判定") + 1;
    const end = lines.findIndex((l, i) => i >= start && l.startsWith("## ")) + 1;
    const placeholders = () =>
      gate(root, 2, true)
        .result.checks.flatMap((c) => c.findings)
        .filter((f) => f.code === "placeholder.remaining" && f.file === file)
        .map((f) => ({ inside: (f.line ?? 0) > start && (f.line ?? 0) < end, line: f.line }));

    const before = placeholders();
    expect(before.filter((p) => !p.inside)).toEqual([
      { inside: false, line: lines.findIndex((l) => l.includes(quote)) + 1 },
    ]);
    expect(before.filter((p) => p.inside)).toHaveLength(5);

    // 引用をインラインコードに入れて書き直すと、「人の判定」の節の中の記入欄だけが残る
    edit(root, file, quote, "見出しが `# ペルソナ、ジャーニー: {{プロダクト名}}` のまま");
    const after = placeholders();
    expect(after.filter((p) => !p.inside)).toEqual([]);
    expect(after).toHaveLength(5);
  });

  it("成果物が不合格なのに Go は矛盾、No-Go は記録できる", () => {
    const root = copyFixture("todo-pass");
    edit(root, "docs/01-planning/concept.md", "## スコープ外", "## 範囲外");
    const go = gate(root, 1, true).result;
    expect(errorCodes(go)).toEqual(["section.missing", "record.decision.inconsistent"]);
    expect(go).toMatchObject({ passed: false, artifactsPassed: false, decision: "Go" });
    edit(root, "gates/gate-1.md", "- 判定: Go", "- 判定: No-Go");
    const noGo = gate(root, 1, true).result;
    expect(errorCodes(noGo)).toEqual(["section.missing"]);
    expect(noGo).toMatchObject({ passed: true, artifactsPassed: false, decision: "No-Go" });
  });

  it.each([
    ["Go", false],
    ["条件付き Go", false],
    ["保留", true],
    ["No-Go", true],
  ])("成果物が不合格のとき、判定「%s」の合否は %s", (decision, passed) => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "docs/01-planning/plan-path.md"));
    if (decision !== "Go") edit(root, "gates/gate-1.md", "- 判定: Go", `- 判定: ${decision}`);
    expect(gate(root, 1, true).result).toMatchObject({ passed, artifactsPassed: false, decision });
  });

  it("保留・No-Go でも判定記録の不備は不合格", () => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "docs/01-planning/plan-path.md"));
    edit(root, "gates/gate-1.md", "- 判定: Go", "- 判定: No-Go");
    edit(root, "gates/gate-1.md", /- 理由: .*\n/, "");
    const { result } = gate(root, 1, true);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["file.missing", "field.missing"]);
  });

  it("成果物だけの検査では判定を読まない", () => {
    const { result } = gate(copyFixture("todo-pass"), 1);
    expect(result).toMatchObject({ passed: true, artifactsPassed: true, decision: null });
  });

  it.each(["省略", "保留", "Go"])(
    "「判定」の箇条が 2 つ（「人の判定」の節の外に「判定: %s」）は不合格で、判定は最初の箇条で読む（L476）",
    (value) => {
      const root = copyFixture("todo-pass");
      edit(root, "gates/gate-1.md", "## 人の判定", `- 判定: ${value}\n\n## 人の判定`);
      const { result } = gate(root, 1, true);
      expect(errorCodes(result)).toEqual(["record.decision.multiple"]);
      expect(result).toMatchObject({ passed: false, decision: value });
      const found = result.checks
        .flatMap((c) => c.findings)
        .find((f) => f.code === "record.decision.multiple");
      const line = read(root, "gates/gate-1.md").split("\n").lastIndexOf("- 判定: Go") + 1;
      expect(found).toMatchObject({ file: "gates/gate-1.md", line });
    },
  );

  it("コードブロックと HTML コメントの中の「判定」の箇条は数えない（L476）", () => {
    const root = copyFixture("todo-pass");
    edit(
      root,
      "gates/gate-1.md",
      "### AI レビューの所見\n\nなし",
      "### AI レビューの所見\n\nなし\n\n```text\n- 判定: 省略\n```\n\n<!--\n- 判定: 省略\n-->",
    );
    expect(errorCodes(gate(root, 1, true).result)).toEqual([]);
  });
});

describe("省略の判定記録（--record。L468、L469）", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    "段階 %i: 成果物も前の段階の判定記録も無いリポジトリで合格し、判定記録の検査だけを返す",
    (stage) => {
      const root = tempDir();
      write(root, `gates/gate-${stage}.md`, omittedRecord(stage));
      const { result, written } = runGate({ stage, root, rulesDir: RULES_DIR, record: true });
      expect(errorCodes(result)).toEqual([]);
      expect(result).toMatchObject({
        mode: "record",
        passed: true,
        artifactsPassed: true,
        decision: "省略",
        ids: {},
      });
      expect(result.checks.map((c) => c.id)).toEqual([`record:gate-${stage}`]);
      expect(written).toBe(`gates/gate-${stage}.result.json`);
    },
  );

  it.each([
    ["判定者が無い", { 判定者: "" }, ["field.missing"]],
    ["理由が無い", { 理由: "" }, ["field.missing"]],
    ["日付が無い", { 日付: "" }, ["field.missing"]],
    ["条件が無い", { 条件: "" }, ["field.missing"]],
    ["判定者が GitHub アカウントの形でない", { 判定者: "@example-judge" }, ["field.invalid"]],
    ["日付の形式が不正", { 日付: "2026/12/28" }, ["field.invalid"]],
    ["記入欄が残る", { 理由: "{{判定の理由}}" }, ["placeholder.remaining"]],
  ])("%s は不合格", (_name, lines, codes) => {
    const root = tempDir();
    write(root, "gates/gate-9.md", omittedRecord(9, lines));
    const { result } = gate(root, 9, true);
    expect(errorCodes(result)).toEqual(codes);
    expect(result).toMatchObject({ passed: false, decision: "省略" });
  });

  it("題の ID が違えば不合格", () => {
    const root = tempDir();
    write(root, "gates/gate-9.md", omittedRecord(9).replace("# GATE-9:", "# GATE-8:"));
    expect(errorCodes(gate(root, 9, true).result)).toEqual(["record.gate.id"]);
  });

  it.each(["省略", "Go"])("「判定」の箇条が 2 つ（2 つ目が「%s」）は不合格（L476）", (second) => {
    const root = tempDir();
    write(root, "gates/gate-9.md", `${omittedRecord(9)}\n- 判定: ${second}\n`);
    const { result } = gate(root, 9, true);
    expect(errorCodes(result)).toEqual(["record.decision.multiple"]);
    expect(result).toMatchObject({ passed: false, decision: "省略" });
  });

  it.each(["Go", "条件付き Go", "保留", "No-Go"])(
    "判定「%s」で、題と「人の判定」だけの判定記録は、今までどおり節と成果物を検査して不合格",
    (decision) => {
      const root = tempDir();
      write(root, "gates/gate-1.md", omittedRecord(1, { 判定: decision }));
      const { result } = gate(root, 1, true);
      expect(result.passed).toBe(false);
      expect(result.artifactsPassed).toBe(false);
      expect(errorCodes(result)).toContain("file.missing");
      expect(errorCodes(result)).toContain("section.missing");
    },
  );

  it("--record を付けない検査は、判定記録が省略でも成果物を検査する", () => {
    const root = tempDir();
    write(root, "gates/gate-1.md", omittedRecord(1));
    const { result } = gate(root, 1);
    expect(result).toMatchObject({ mode: "artifacts", passed: false, decision: null });
    expect(errorCodes(result)).toContain("file.missing");
  });

  it("規則の record.decisionsOmitted が無いか、decisionsRequiringPass と重なれば読み込みの誤り", () => {
    const loaded = loadRules(RULES_DIR, 1);
    const dir = tempDir();
    write(dir, "ids.json", JSON.stringify(loaded.ids));
    const { decisionsOmitted: _omit, ...withoutOmitted } = loaded.rules.record;
    write(dir, "stage-1.json", JSON.stringify({ ...loaded.rules, record: withoutOmitted }));
    expect(() => loadRules(dir, 1)).toThrow(/record\.decisionsOmitted/);
    write(
      dir,
      "stage-1.json",
      JSON.stringify({
        ...loaded.rules,
        record: { ...loaded.rules.record, decisionsOmitted: ["省略", "Go"] },
      }),
    );
    expect(() => loadRules(dir, 1)).toThrow(/decisionsRequiringPass にもあります/);
  });
});

describe("小項目の検査（--subitem）", () => {
  const sub = (root: string, stage: number, subitem: string) =>
    runGate({ stage, root, rulesDir: RULES_DIR, subitem, write: false }).result;

  it("その小項目の成果物の検査と ID の検査だけを返す", () => {
    const result = sub(copyFixture("todo-pass"), 1, "1-6");
    expect(result.subitem).toBe("1-6");
    expect(result.passed).toBe(true);
    expect(result.checks.map((c) => c.id)).toEqual([
      "artifact:constraints",
      "ids:format",
      "ids:duplicate",
      "ids:unresolved",
    ]);
  });

  it("まだ作っていない後の小項目の成果物は合否に含めない", () => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "docs/01-planning/plan-path.md"));
    expect(gate(root, 1).result.passed).toBe(false);
    expect(sub(root, 1, "1-6").passed).toBe(true);
    // 2-2 の時点では画面遷移と MVP スライスが無い（対応の検査は含めない）
    rmSync(join(root, "docs/02-ux/screens.md"));
    rmSync(join(root, "docs/02-ux/mvp.md"));
    expect(sub(root, 2, "2-2").passed).toBe(true);
  });

  it("ID の指摘は、その小項目の成果物の中のものだけを含める", () => {
    const root = copyFixture("todo-pass");
    edit(root, "docs/01-planning/constraints.md", "| CST-7 |", "| CST-07 |");
    expect(errorCodes(sub(root, 1, "1-6"))).toEqual(["id.format"]);
    expect(sub(root, 1, "1-4").passed).toBe(true);
    edit(root, "docs/02-ux/stories/US-3.feature", "@US-3 @PER-1", "@US-3 @PER-9");
    expect(errorCodes(sub(root, 2, "2-2"))).toEqual(["id.unresolved"]);
    expect(errorCodes(sub(root, 2, "2-1"))).toEqual([]);
  });

  it("MVP スライスの小項目には、関係する制約の整合の検査を含める", () => {
    const root = copyFixture("todo-pass");
    edit(
      root,
      "docs/02-ux/mvp.md",
      "| US-2 | Must | 含む | 仮説 1 | なし |",
      "| US-2 | Must | 含む | 仮説 1 | CST-1 |",
    );
    expect(errorCodes(sub(root, 2, "2-4"))).toEqual(["id.consistency"]);
    expect(sub(root, 2, "2-2").passed).toBe(true);
  });

  it("対象外の成果物（新規の 1-5）は合格として返す", () => {
    const result = sub(copyFixture("todo-pass"), 1, "1-5");
    expect(result.passed).toBe(true);
    expect(result.checks[0]?.status).toBe("skip");
  });

  it.each(["1-1", "1-8", "2-2"])("段階 1 の成果物の小項目でない %s は設定の誤り", (subitem) => {
    expect(() => sub(copyFixture("todo-pass"), 1, subitem)).toThrow(ConfigError);
  });

  it("--record とは同時に使えず、結果 JSON を書かない", () => {
    const root = copyFixture("todo-pass");
    expect(() =>
      runGate({ stage: 1, root, rulesDir: RULES_DIR, subitem: "1-6", record: true }),
    ).toThrow(ConfigError);
    const { written } = runGate({ stage: 1, root, rulesDir: RULES_DIR, subitem: "1-6" });
    expect(written).toBeUndefined();
    expect(existsSync(join(root, "gates/gate-1.result.json"))).toBe(false);
  });
});

describe("dist の同梱物", () => {
  it("dist/gate-check.mjs と依存のライセンス表示がある", () => {
    const dist = join(RULES_DIR, "..", "dist");
    expect(existsSync(join(dist, "gate-check.mjs"))).toBe(true);
    expect(readFileSync(join(dist, "THIRD_PARTY_LICENSES.md"), "utf8")).toContain(
      "@cucumber/gherkin",
    );
  });
});
