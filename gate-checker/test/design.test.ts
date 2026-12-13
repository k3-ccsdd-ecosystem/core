// 小項目 3-3 のデザインの成果物（デザイン指示書、画面仕様の「見た目」、デザイン方針、デザイントークン）の検査
// （docs/reference/process/gates.md の「段階 3 の完了条件」の追加の検査と配色の組、L133〜L140）。

import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  CONTRAST_COLOR_SPACES,
  checkTokenFile,
  contrastRatio,
  relativeLuminance,
} from "../src/dtcg.ts";
import { loadRules, runGate } from "../src/run.ts";
import type { TokensRule } from "../src/types.ts";
import { cleanup, edit, errorCodes, RULES_DIR, read, tempDir, write } from "./helpers.ts";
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

const fe = () => productRoot("todo-fe-pass", remotes);
const sub = (root: string) =>
  runGate({ stage: 3, root, rulesDir: RULES_DIR, subitem: "3-3", write: false }).result;
const BRIEF = "docs/03-ui/design-brief.md";
const DESIGN = "docs/03-ui/design.md";
const SCR1 = "docs/03-ui/screens/SCR-1.md";
const ADOPTED = "docs/03-ui/design.dtcg.json";
const OPTIONS = [1, 2, 3].map((n) => `docs/03-ui/design-options/option-${n}.dtcg.json`);
const tokenRule = (): TokensRule => {
  const rule = loadRules(RULES_DIR, 3).rules.tokens?.[0];
  if (!rule) throw new Error("tokens の規則がありません");
  return rule;
};

type Json = Record<string, unknown>;
const readJson = (root: string, rel: string) => JSON.parse(read(root, rel)) as Json;
const writeJson = (root: string, rel: string, data: unknown) =>
  write(root, rel, `${JSON.stringify(data, null, 2)}\n`);
/** トークンのファイルの JSON を変える */
function editTokens(root: string, rel: string, change: (d: Json & { color: Json }) => void) {
  const data = readJson(root, rel) as Json & { color: Json };
  change(data);
  writeJson(root, rel, data);
}
const srgb = (hex: string) => ({
  colorSpace: "srgb",
  components: [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255),
  hex,
});
/** 色のトークンだけのダークモードのファイル */
function darkTokens(overrides: Record<string, unknown> = {}): Json {
  const colors: Record<string, unknown> = {
    background: srgb("#121212"),
    text: srgb("#f5f5f5"),
    "text-subtle": srgb("#bdbdbd"),
    primary: srgb("#93c5fd"),
    "on-primary": srgb("#0b1b33"),
    danger: srgb("#fca5a5"),
    "on-danger": srgb("#3b0a0a"),
    border: srgb("#8a8a8a"),
    focus: srgb("#93c5fd"),
    ...overrides,
  };
  return {
    color: {
      $type: "color",
      ...Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, { $value: v }])),
    },
  };
}
const setDarkMode = (root: string, value: string) =>
  edit(root, BRIEF, "| ダークモード | 不要 |", `| ダークモード | ${value} |`);

describe("デザインの合格例（todo-fe-pass）", () => {
  it("3 案、ダークモード不要、参照（{…} と $ref）と hsl の色を含むトークンで合格", () => {
    const s = sub(fe());
    expect(errorCodes(s)).toEqual([]);
    expect(s.passed).toBe(true);
  });

  it("案が 1 つ（見せる案の数が 1）でも合格", () => {
    const root = fe();
    edit(root, BRIEF, "| 見せる案の数 | 3 | core の既定 |", "| 見せる案の数 | 1 | 人の指示 |");
    edit(root, DESIGN, /\| 案 2 \|.*\n\| 案 3 \|.*\n/, "");
    expect(errorCodes(sub(root))).toEqual([]);
  });

  it("要望と調整が無ければ「なし」で合格", () => {
    const root = fe();
    edit(root, DESIGN, /\| 日付 \| 要望 \| 調整 \|\n\|---\|---\|---\|\n\|.*\n/, "なし\n");
    expect(errorCodes(sub(root))).toEqual([]);
  });

  it("ダークモードが要で、案ごとと採用したものにダークモードのファイルがあれば合格", () => {
    const root = fe();
    setDarkMode(root, "要");
    for (const f of [ADOPTED, ...OPTIONS]) {
      writeJson(root, f.replace(".dtcg.json", ".dark.dtcg.json"), darkTokens());
    }
    expect(errorCodes(sub(root))).toEqual([]);
  });

  it("ダークモードが不要なら、ダークモードのファイルを検査しない（残っていても）", () => {
    const root = fe();
    write(root, "docs/03-ui/design.dark.dtcg.json", "{ 壊れた JSON");
    expect(errorCodes(sub(root))).toEqual([]);
  });

  it("「案」の表に無い案のファイル（前の要件で作ったもの）は検査しない", () => {
    const root = fe();
    write(root, "docs/03-ui/design-options/option-4.dtcg.json", "{ 壊れた JSON");
    expect(errorCodes(sub(root))).toEqual([]);
  });

  it("要件だけを伝えた後（デザイン指示書だけがある）は、デザイン指示書への指摘が無い（「デザインの選択」の 4）", () => {
    const root = fe();
    for (const f of [DESIGN, ADOPTED, "docs/03-ui/design-options", "docs/03-ui/screens"]) {
      rmSync(join(root, f), { recursive: true });
    }
    const s = sub(root);
    expect(s.passed).toBe(false);
    const findings = s.checks.flatMap((c) => c.findings);
    expect(findings.filter((f) => f.file === BRIEF)).toEqual([]);
  });
});

describe("デザイン指示書の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "要件の項目が欠けている",
      (r) => edit(r, BRIEF, /\| 書体 \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "要件の列が空欄",
      (r) =>
        edit(
          r,
          BRIEF,
          "| 与えたい印象 | 落ち着いた印象 | 人の指示 |",
          "| 与えたい印象 |  | 人の指示 |",
        ),
      ["table.cell.empty"],
    ],
    [
      "ダークモードが要 / 不要のどちらでもない",
      (r) => setDarkMode(r, "指定なし（AI の案に任せる）"),
      ["table.cell.invalid"],
    ],
    [
      "読みやすさの基準が「指定なし」",
      (r) =>
        edit(
          r,
          BRIEF,
          /\| 読みやすさの基準 \| [^|]+ \|/,
          "| 読みやすさの基準 | 指定なし（AI の案に任せる） |",
        ),
      ["table.cell.invalid"],
    ],
    [
      "見せる案の数が 3 / 1 のどちらでもない（デザイン方針の案の数とも合わない）",
      (r) => edit(r, BRIEF, "| 見せる案の数 | 3 |", "| 見せる案の数 | 2 |"),
      ["table.cell.invalid", "table.rows.count"],
    ],
    [
      "確かめた人と日付が記入欄のまま（確かめる前）",
      (r) => {
        edit(r, BRIEF, "- 確かめた人: octocat", "- 確かめた人: {{GitHub アカウント}}");
        edit(r, BRIEF, "- 日付: 2026-11-30", "- 日付: {{YYYY-MM-DD}}");
      },
      ["placeholder.remaining", "placeholder.remaining", "field.invalid"],
    ],
    [
      "確認の記録の節が無い",
      (r) => edit(r, BRIEF, /## 確認の記録\n[\s\S]*$/, ""),
      ["section.missing", "field.missing", "field.missing"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    expect(errorCodes(sub(root))).toEqual(expected);
  });
});

describe("画面仕様の「見た目」の不合格例", () => {
  it("部品の型のどれでもない", () => {
    const root = fe();
    edit(
      root,
      SCR1,
      "| ログインボタン | 操作 | 主な操作 |",
      "| ログインボタン | 操作 | 青いボタン |",
    );
    expect(errorCodes(sub(root))).toEqual(["table.cell.invalid"]);
  });

  it("空欄", () => {
    const root = fe();
    edit(root, SCR1, "| ログインボタン | 操作 | 主な操作 |", "| ログインボタン | 操作 |  |");
    expect(errorCodes(sub(root))).toEqual(["table.cell.empty"]);
  });

  it("「見た目」の列の無い表（列を足す前の画面仕様）", () => {
    const root = fe();
    edit(root, SCR1, "| 要素 | 種類 | 見た目 | 内容 | 出所 |", "| 要素 | 種類 | 内容 | 出所 |");
    expect(errorCodes(sub(root))).toEqual(["table.missing"]);
  });
});

describe("デザイン方針の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "案の行の数が見せる案の数と違う",
      (r) => edit(r, DESIGN, /\| 案 3 \|.*\n/, ""),
      ["table.rows.count"],
    ],
    ["案のトークンのファイルが無い", (r) => rmSync(join(r, OPTIONS[1] ?? "")), ["path.unresolved"]],
    [
      "選んだ案が「案」の表に無い",
      (r) => edit(r, DESIGN, "- 選んだ案: 案 1", "- 選んだ案: 案 4"),
      ["field.invalid"],
    ],
    [
      "採用した案と要望と調整が記入欄のまま（選ぶ前。採用したトークンも無い）",
      (r) => {
        edit(
          r,
          DESIGN,
          /## 採用した案\n[\s\S]*$/,
          [
            "## 採用した案",
            "",
            "- 選んだ人: {{GitHub アカウント}}",
            "- 日付: {{YYYY-MM-DD}}",
            "- 選んだ案: {{「案」の表の案}}",
            "",
            "## 要望と調整",
            "",
            "| 日付 | 要望 | 調整 |",
            "|---|---|---|",
            "| {{YYYY-MM-DD}} | {{人が伝えた要望}} | {{変えたトークンの名前と、変える前と後の値}} |",
            "",
          ].join("\n"),
        );
        rmSync(join(r, ADOPTED));
      },
      [...Array(6).fill("placeholder.remaining"), "field.invalid", "file.missing"],
    ],
    [
      "案を切り替える欄と開く URL が無い",
      (r) => {
        edit(r, DESIGN, /- 開く URL: .*\n/, "");
        edit(r, DESIGN, /- 案を切り替える欄: .*\n/, "");
      },
      ["field.missing", "field.missing"],
    ],
    [
      "選び方に Claude Code を起動するコードブロックが無い",
      (r) => edit(r, DESIGN, /```bash\nclaude\n```\n/, ""),
      ["block.missing"],
    ],
    [
      "手順の表のコマンドが空欄",
      (r) => edit(r, DESIGN, "| 見本を起動する | `npm run dev` |", "| 見本を起動する |  |"),
      ["table.cell.empty"],
    ],
    [
      "要望と調整に表も「なし」も無い",
      (r) => edit(r, DESIGN, /\| 日付 \| 要望 \| 調整 \|\n\|---\|---\|---\|\n\|.*\n/, "後で書く\n"),
      ["table.missing"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    expect(errorCodes(sub(root))).toEqual(expected);
  });
});

describe("デザイントークンの不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    ["JSON の構文の誤り", (r) => write(r, ADOPTED, '{ "color": '), ["json.syntax"]],
    [
      "必須の名前が無い",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          delete d.color.focus;
        }),
      ["tokens.required.missing"],
    ],
    [
      "必須の名前の型がテンプレートと違う",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.radius = { $type: "number", $value: 4 };
        }),
      ["tokens.required.type"],
    ],
    [
      "型が無い（トークンにも親のグループにも）",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          delete (d.space as Json).$type;
        }),
      Array(5).fill("tokens.type"),
    ],
    [
      "Format Module に無い型",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.extra = { $type: "colour", $value: "#fff" };
        }),
      ["tokens.type"],
    ],
    [
      "参照先のトークンが無い",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: "{color.accent}" };
        }),
      ["tokens.reference"],
    ],
    [
      "参照がグループを指す",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: "{font.size}" };
        }),
      ["tokens.reference"],
    ],
    [
      "参照が循環する（関わる各トークンを報告する）",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: "{color.border}" };
          d.color.border = { $value: { $ref: "#/color/focus" } };
        }),
      ["tokens.reference", "tokens.reference"],
    ],
    [
      "$ref の指す場所が無い",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: { $ref: "#/color/accent" } };
        }),
      ["tokens.reference"],
    ],
    [
      "色の成分が範囲外",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: { colorSpace: "srgb", components: [0, 0, 1.5] } };
        }),
      ["tokens.value"],
    ],
    [
      "寸法の単位が px / rem でない",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.radius = { $type: "dimension", $value: { value: 4, unit: "pt" } };
        }),
      ["tokens.value"],
    ],
    [
      "名前に . がある",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d["space.2xl"] = { $type: "dimension", $value: { value: 48, unit: "px" } };
        }),
      ["tokens.structure"],
    ],
    [
      "グループの $extends（対応していない）",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.brand = { $extends: "{color}" };
        }),
      ["tokens.structure"],
    ],
    [
      "記入欄が残っている（値の検査はしない）",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.focus = { $value: "{{フォーカスの枠の色}}" };
        }),
      ["placeholder.remaining"],
    ],
    [
      "配色の組のコントラスト比が基準未満（本文の文字と画面の背景）",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.text = { $value: srgb("#777777") };
        }),
      ["tokens.contrast"],
    ],
    [
      "比を計算できない色空間",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.text = { $value: { colorSpace: "oklch", components: [0.2, 0, 0] } };
        }),
      ["tokens.color.unsupported"],
    ],
    [
      "alpha が 1 未満の色",
      (r) =>
        editTokens(r, ADOPTED, (d) => {
          d.color.border = { $value: { ...srgb("#000000"), alpha: 0.5 } };
        }),
      ["tokens.color.unsupported"],
    ],
    [
      "案のファイルの誤りも検査する",
      (r) =>
        editTokens(r, OPTIONS[2] ?? "", (d) => {
          d.color["on-primary"] = { $value: srgb("#3b82f6") };
        }),
      // 案 3 の on-danger は $ref で on-primary を指すため、注意の色の組も下回る
      ["tokens.contrast", "tokens.contrast"],
    ],
    ["採用したファイルが無い", (r) => rmSync(join(r, ADOPTED)), ["file.missing"]],
    [
      "ダークモードが要なのに、ダークモードのファイルが無い",
      (r) => setDarkMode(r, "要"),
      Array(4).fill("file.missing"),
    ],
    [
      "ダークモードのファイルの色の必須の名前の欠けとコントラスト比",
      (r) => {
        setDarkMode(r, "要");
        for (const f of OPTIONS) {
          writeJson(r, f.replace(".dtcg.json", ".dark.dtcg.json"), darkTokens());
        }
        const dark = darkTokens({ "text-subtle": srgb("#3a3a3a") }) as { color: Json };
        delete dark.color.focus;
        writeJson(r, "docs/03-ui/design.dark.dtcg.json", dark);
      },
      ["tokens.required.missing", "tokens.contrast"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    expect(errorCodes(sub(root))).toEqual(expected);
  });

  it("指摘に、トークンの名前、比、基準を書く", () => {
    const root = fe();
    editTokens(root, ADOPTED, (d) => {
      d.color.text = { $value: srgb("#777777") };
    });
    const f = sub(root)
      .checks.flatMap((c) => c.findings)
      .find((x) => x.code === "tokens.contrast");
    expect(f?.file).toBe(ADOPTED);
    expect(f?.message).toBe(
      "color.text と color.background のコントラスト比 4.47:1 が基準 4.5:1 未満です",
    );
  });

  it("比を計算できない色空間は、理由と使える色空間を書く", () => {
    const root = fe();
    editTokens(root, ADOPTED, (d) => {
      d.color.text = { $value: { colorSpace: "display-p3", components: [0, 0, 0] } };
    });
    const f = sub(root)
      .checks.flatMap((c) => c.findings)
      .find((x) => x.code === "tokens.color.unsupported");
    expect(f?.message).toContain("色空間 display-p3 の比の計算に対応していません");
    expect(f?.message).toContain(CONTRAST_COLOR_SPACES.join("、"));
  });
});

describe("コントラスト比（WCAG 2.2 の相対輝度）", () => {
  const lum = (v: unknown) => relativeLuminance(v as never) as number;

  it("白と黒の比は 21:1、同じ色は 1:1", () => {
    expect(lum(srgb("#ffffff"))).toBe(1);
    expect(lum(srgb("#000000"))).toBe(0);
    expect(contrastRatio(1, 0)).toBe(21);
    expect(contrastRatio(0.3, 0.3)).toBe(1);
  });

  it("sRGB の値を WCAG 2.2 の式（しきい値 0.04045）で線形にする", () => {
    // 0.04045 以下は 12.92 で割る
    expect(lum({ colorSpace: "srgb", components: [0.04, 0.04, 0.04] })).toBeCloseTo(
      0.04 / 12.92,
      12,
    );
    expect(lum({ colorSpace: "srgb", components: [0.5, 0.5, 0.5] })).toBeCloseTo(
      ((0.5 + 0.055) / 1.055) ** 2.4,
      12,
    );
  });

  it("srgb-linear、hsl、hwb を sRGB と同じ色として計算する。成分の none は 0", () => {
    const red = lum(srgb("#ff0000"));
    expect(red).toBeCloseTo(0.2126, 12);
    expect(lum({ colorSpace: "srgb-linear", components: [1, 0, 0] })).toBeCloseTo(red, 12);
    expect(lum({ colorSpace: "hsl", components: [0, 100, 50] })).toBeCloseTo(red, 12);
    expect(lum({ colorSpace: "hwb", components: [0, 0, 0] })).toBeCloseTo(red, 12);
    expect(lum({ colorSpace: "hwb", components: [0, 50, 50] })).toBeCloseTo(
      lum(srgb("#808080")),
      2,
    );
    expect(lum({ colorSpace: "hsl", components: ["none", 0, 100] })).toBe(1);
  });

  it("基準の境界: 白の上の #767676 は 4.5:1 以上、#777777 は未満。#949494 は 3:1 以上、#959595 は未満", () => {
    const onWhite = (hex: string) => contrastRatio(lum(srgb(hex)), 1);
    expect(onWhite("#767676")).toBeGreaterThanOrEqual(4.5);
    expect(onWhite("#777777")).toBeLessThan(4.5);
    expect(onWhite("#949494")).toBeGreaterThanOrEqual(3);
    expect(onWhite("#959595")).toBeLessThan(3);
  });

  it("比が基準と等しければ合格、わずかでも下回れば不合格（丸めない）", () => {
    const root = tempDir();
    const file = "t.dtcg.json";
    writeJson(root, file, {
      color: { $type: "color", fg: { $value: srgb("#767676") }, bg: { $value: srgb("#ffffff") } },
    });
    const ratio = contrastRatio(lum(srgb("#767676")), 1);
    const pair = (min: number) => [{ foreground: "color.fg", background: "color.bg", min }];
    expect(checkTokenFile(root, file, [], pair(ratio))).toEqual([]);
    expect(checkTokenFile(root, file, [], pair(ratio + 1e-9)).map((f) => f.code)).toEqual([
      "tokens.contrast",
    ]);
  });
});

describe("完了条件の配色の組と必須の名前（docs/reference/process/gates.md の「配色の組」、L137）", () => {
  it("配色の組の表の 7 組と基準", () => {
    expect(tokenRule().contrast).toEqual([
      { foreground: "color.text", background: "color.background", min: 4.5 },
      { foreground: "color.text-subtle", background: "color.background", min: 4.5 },
      { foreground: "color.on-primary", background: "color.primary", min: 4.5 },
      { foreground: "color.on-danger", background: "color.danger", min: 4.5 },
      { foreground: "color.danger", background: "color.background", min: 4.5 },
      { foreground: "color.border", background: "color.background", min: 3 },
      { foreground: "color.focus", background: "color.background", min: 3 },
    ]);
  });

  it("ダークモードのファイルの必須の名前は、色の必須の名前のすべて", () => {
    const rule = tokenRule();
    const colors = rule.required.filter((r) => r.type === "color").map((r) => r.name);
    expect(rule.dark?.required).toEqual(colors);
    expect(colors).toHaveLength(9);
  });
});
