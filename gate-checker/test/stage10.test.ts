// 段階 10（GATE-10 試験完了）の完了条件（docs/reference/process/gates.md の「段階 10 の完了条件」）。

import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadRules, runGate } from "../src/run.ts";
import type { StageRules } from "../src/types.ts";
import { cleanup, edit, errorCodes, gate, RULES_DIR, tempDir, write } from "./helpers.ts";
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

const infra = () => productRoot("todo-infra-pass", remotes);
const INPUTS = "docs/10-system-test/inputs.md";
const INT = "docs/10-system-test/integration.md";
const LOAD = "docs/10-system-test/load.md";
const INT_RES = "docs/10-system-test/integration-results.md";
const LOAD_RES = "docs/10-system-test/load-results.md";
const DEFECTS = "docs/10-system-test/defects.md";
const SLI = "docs/09-observability/sli.md";
const OPERATION = "docs/08-infra/operation.md";
const RUN_203 = "https://github.com/example-org/todo-infra/actions/runs/203";
const sub = (root: string, subitem: string) =>
  runGate({ stage: 10, root, rulesDir: RULES_DIR, subitem, write: false }).result;
const checkOf = (root: string, id: string) => {
  const c = gate(root, 10).result.checks.find((x) => x.id === id);
  if (!c) throw new Error(`検査 ${id} がありません`);
  return c;
};

describe("段階 10 の合格例（todo-infra-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(infra(), 10, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids.TST).toEqual(["TST-1", "TST-2", "TST-3", "TST-4"]);
  });

  it("前の段階、試験の対象、入力記録、10-2〜10-6 の成果物を順に検査し、ID の対応の検査を行う", () => {
    const ids = gate(infra(), 10).result.checks.map((c) => c.id);
    // 同じ小項目（10-1）の中では、成果物の検査が入力記録の検査より前に並ぶ
    expect(ids.slice(0, 8)).toEqual([
      "previous",
      "artifact:deployed",
      "inputs:10-1",
      "artifact:integration",
      "artifact:load",
      "artifact:integration-results",
      "artifact:load-results",
      "artifact:defects",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "coverage:mvp-story-integration",
        "coverage:perf-target-load",
        "coverage:integration-result",
        "coverage:load-result",
        "coverage:integration-failed-defect",
        "coverage:load-failed-defect",
        "coverage:load-unmeasured-defect",
        "coverage:resolved-passed",
        "consistency:integration-story-ac",
        "consistency:load-sli-requirement",
      ]),
    );
  });

  it("小項目の機械チェックは、前の段階と試験の版を検査しない", () => {
    const root = infra();
    rmSync(join(root, "gates/gate-9.md"));
    edit(root, OPERATION, `| ${remotes.be} |`, `| ${"5".repeat(40)} |`);
    for (const subitem of ["10-1", "10-2", "10-3", "10-4", "10-5", "10-6"]) {
      const r = sub(root, subitem);
      expect(errorCodes(r), subitem).toEqual([]);
      expect(r.checks.map((c) => c.id)).not.toContain("previous");
      // 試験の対象の検査は、10-1 では「判定でだけ行う検査」として skip になり、ほかの小項目には出ない
      const deployed = r.checks.filter((c) => c.id === "artifact:deployed");
      expect(deployed.map((c) => c.status)).toEqual(subitem === "10-1" ? ["skip"] : []);
    }
  });

  it("連携先は表でもよい（出所に CST）", () => {
    const root = infra();
    edit(
      root,
      INT,
      /なし（CST-7 .*\n/,
      "| 連携先 | 試験環境 | 接続情報の所在 | 出所 |\n|---|---|---|---|\n| 決済 | サンドボックス | BE の設定値 PAYMENT_URL | CST-7 |\n",
    );
    expect(errorCodes(gate(root, 10).result)).toEqual([]);
  });

  it("不具合が無ければ「なし（理由）」でよい", () => {
    const root = infra();
    edit(root, DEFECTS, /\| シナリオ \|[\s\S]*$/, "なし（最新の結果がすべて合格）\n");
    expect(errorCodes(gate(root, 10).result)).toEqual([]);
  });

  it("実行が無ければ、実行の欄は「—」、実行の履歴は見出しだけでよい（小項目 10-4・10-5）", () => {
    const root = infra();
    edit(root, INT_RES, /- 実行の URL: .*\n/, "- 実行の URL: —\n");
    edit(root, INT_RES, /- fe のコミット: .*\n/, "- fe のコミット: —\n");
    edit(root, INT_RES, /- be のコミット: .*\n/, "- be のコミット: —\n");
    edit(root, INT_RES, /- 実行日時: .*\n/, "- 実行日時: —\n");
    edit(root, INT_RES, /\| 合格 \| — \|/g, "| 未実施 | — |");
    edit(root, INT_RES, /(## 実行の履歴\n\n[^\n]*\n[^\n]*\n)[\s\S]*$/, "$1");
    edit(
      root,
      LOAD_RES,
      /\| TST-4 \| SLI-1 \|.*\n/,
      "| TST-4 | SLI-1 | — | `<= 1` | — | — | — | 未実施 |\n",
    );
    edit(root, LOAD_RES, /(## リソース使用量\n\n[^\n]*\n[^\n]*\n)[^#]*/, "$1\n");
    edit(root, LOAD_RES, /(## 実行の履歴\n\n[^\n]*\n[^\n]*\n)[\s\S]*$/, "$1");
    expect(errorCodes(sub(root, "10-4"))).toEqual([]);
    expect(errorCodes(sub(root, "10-5"))).toEqual([]);
    const codes = errorCodes(gate(root, 10).result);
    expect(codes).toContain("field.gate");
    expect(codes).toContain("table.cell.gate");
  });

  it("不合格の行は不具合の行があれば、小項目では合格し、判定では不合格", () => {
    const root = infra();
    edit(
      root,
      INT_RES,
      "| TST-2 | US-2 | 合格 | — |",
      "| TST-2 | US-2 | 不合格 | CORS が FE_URL を許可する |",
    );
    edit(root, DEFECTS, "| 解消 |", "| 依頼中 |");
    expect(errorCodes(sub(root, "10-4"))).toEqual([]);
    expect(errorCodes(sub(root, "10-6"))).toEqual([]);
    expect(errorCodes(gate(root, 10).result).sort()).toEqual([
      "table.cell.gate",
      "table.cell.gate",
    ]);
  });
});

describe("段階 10 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    // 前の段階
    [
      "前の段階: 段階 9 の判定記録が無い",
      (r) => rmSync(join(r, "gates/gate-9.md")),
      ["previous.record.missing", "previous.failed"],
    ],
    [
      "前の段階: 段階 9 の判定が保留",
      (r) => edit(r, "gates/gate-9.md", "- 判定: Go", "- 判定: 保留"),
      ["previous.record.decision"],
    ],
    [
      "前の段階: 段階 9 の完了条件が不合格（再判定が要る）",
      (r) =>
        edit(
          r,
          "docs/09-observability/alert-tests.md",
          "SLI-2 が回復 | 合格 |",
          "SLI-2 が回復 | 不合格 |",
        ),
      ["previous.failed"],
    ],
    // 10-1
    [
      "10-1: 必須の入力（2-4 MVP スライス）が無い",
      (r) => edit(r, INPUTS, /\| 2-4 MVP スライス .*\n/, ""),
      ["inputs.required.missing", "scope.unresolved", "source.input.unknown"],
    ],
    [
      // 段階 8 の稼働記録と 7-2 の一致の検査も不合格になり、段階 8・9 の再判定が要る
      "10-1: 8-8 のデプロイの be が 10-1 の固定先と違う（試験の対象が稼働中の版でない）",
      (r) => edit(r, OPERATION, `| ${remotes.be} |`, `| ${"5".repeat(40)} |`),
      ["previous.failed", "previous.failed", "table.cell.input"],
    ],
    // 10-2
    [
      "10-2: 連携先の「なし」の理由に CST が無い",
      (r) => edit(r, INT, "なし（CST-7 で外部連携先が無い。", "なし（外部連携先が無い。"),
      ["table.none.kind"],
    ],
    [
      "10-2: 連携先の表の出所に CST が無い",
      (r) =>
        edit(
          r,
          INT,
          /なし（CST-7 .*\n/,
          "| 連携先 | 試験環境 | 接続情報の所在 | 出所 |\n|---|---|---|---|\n| 決済 | サンドボックス | BE の設定値 PAYMENT_URL | 人の指示 |\n",
        ),
      ["table.cell.kind"],
    ],
    [
      "10-2: ストーリーが 2 つ",
      (r) => edit(r, INT, "| TST-1 | US-1 |", "| TST-1 | US-1、US-2 |"),
      // US-1 の受け入れ条件は US-2 の定義に無い
      ["table.cell.invalid", "id.consistency", "id.consistency"],
    ],
    [
      "10-2: 確かめる受け入れ条件が別のストーリーのもの",
      (r) => edit(r, INT, "| US-1-AC1、US-1-AC2 |", "| US-1-AC1、US-2-AC1 |"),
      ["id.consistency"],
    ],
    [
      "10-2: スクリプト integration.js が無い",
      (r) => rmSync(join(r, "docs/10-system-test/integration.js")),
      ["file.companion.missing"],
    ],
    [
      "10-2: MVP のストーリーにシナリオが無い（全 MVP ストーリーに外部結合試験）",
      (r) => {
        edit(r, INT, /\| TST-3 .*\n/, "");
        edit(r, INT_RES, /\| TST-3 .*\n/, "");
      },
      ["id.coverage"],
    ],
    // 10-3
    [
      "10-3: 上限の行が足りない",
      (r) => edit(r, LOAD, /\| 総リクエスト数 .*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "10-3: 上限が数値と単位でない",
      (r) => edit(r, LOAD, "| 5 VU |", "| 少し |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "10-3: 合格の条件がインラインコードの比較と数値でない",
      (r) => edit(r, LOAD, "| `<= 1` |", "| 1 秒以内 |"),
      ["table.cell.invalid"],
    ],
    [
      "10-3: 計測の NRQL がインラインコードでない",
      (r) =>
        edit(r, LOAD, /\| `SELECT percentile[^|]*\|/, "| 一覧の応答時間の 95 パーセンタイル |"),
      ["table.cell.invalid"],
    ],
    [
      "10-3: 操作に API が無い",
      (r) => edit(r, LOAD, "| API-2 |", "| 一覧の取得 |"),
      ["table.cell.kind"],
    ],
    [
      "10-3: SLI の根拠が行の要件でない（負荷試験の SLI が要件の SLI）",
      (r) => edit(r, LOAD, "| NFR-1 | SLI-1 |", "| NFR-1 | SLI-3 |"),
      ["id.consistency"],
    ],
    [
      "10-3: シナリオのスクリプトが無い",
      (r) => rmSync(join(r, "docs/10-system-test/load/TST-4.js")),
      ["file.companion.missing"],
    ],
    [
      "10-3: 性能目標に負荷試験が無い（全性能目標に負荷試験）",
      (r) => edit(r, SLI, "| NFR-2 | 対象外（構成の制約） |", "| NFR-2 | 目標値 |"),
      ["previous.failed", "id.coverage"],
    ],
    // 10-4
    [
      "10-4: 結果が 合格 / 不合格 / 未実施 でない",
      (r) => edit(r, INT_RES, "| TST-1 | US-1 | 合格 |", "| TST-1 | US-1 | OK |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "10-4: シナリオに結果の行が無い（全シナリオに結果）",
      (r) => edit(r, INT_RES, /\| TST-3 \| US-3 .*\n/, ""),
      ["id.coverage"],
    ],
    [
      "10-4: 実行の fe が 10-1 の固定先と違う",
      (r) =>
        edit(r, INT_RES, `- fe のコミット: ${remotes.fe6}`, `- fe のコミット: ${"5".repeat(40)}`),
      ["field.input"],
    ],
    [
      "10-4: 実行の履歴の be が 40 桁でない",
      (r) => edit(r, INT_RES, `| ${remotes.be} | 不合格 |`, "| 4444 | 不合格 |"),
      ["table.cell.invalid"],
    ],
    // 10-5
    [
      "10-5: 結果の実行の URL が実行の履歴に無い",
      (r) =>
        edit(
          r,
          LOAD_RES,
          `| ${RUN_203} | 合格 |`,
          "| https://github.com/example-org/todo-infra/actions/runs/299 | 合格 |",
        ),
      ["table.lookup.missing"],
    ],
    [
      "10-5: 結果の実行の fe が 10-1 の固定先と違う",
      (r) =>
        edit(
          r,
          LOAD_RES,
          `| ${remotes.fe6} | ${remotes.be} | 合格 |`,
          `| ${"5".repeat(40)} | ${remotes.be} | 合格 |`,
        ),
      ["table.cell.input"],
    ],
    [
      "10-5: 結果が未計測で、不具合の行が無い",
      (r) => edit(r, LOAD_RES, `| ${RUN_203} | 合格 |`, `| ${RUN_203} | 未計測 |`),
      ["table.cell.gate", "id.coverage"],
    ],
    // 10-6
    [
      "10-6: 不合格に不具合の行が無い（全不合格に不具合の行）",
      (r) =>
        edit(
          r,
          INT_RES,
          "| TST-1 | US-1 | 合格 | — |",
          "| TST-1 | US-1 | 不合格 | ログインが 200 |",
        ),
      ["table.cell.gate", "id.coverage"],
    ],
    [
      "10-6: 解消の行の最新の結果が合格でない",
      (r) => {
        edit(r, INT_RES, "| TST-2 | US-2 | 合格 | — |", "| TST-2 | US-2 | 不合格 | CORS |");
      },
      ["table.cell.gate", "id.coverage"],
    ],
    [
      "10-6: 原因が fe で Issue の URL が無い",
      (r) =>
        edit(
          r,
          DEFECTS,
          "| infra | https://github.com/example-org/todo-infra/issues/12 |",
          "| fe | — |",
        ),
      ["table.cell.invalid"],
    ],
    [
      "10-6: 原因が未決定で状態が依頼中",
      (r) =>
        edit(
          r,
          DEFECTS,
          "| infra | https://github.com/example-org/todo-infra/issues/12 | 解消 |",
          "| 未決定 | — | 依頼中 |",
        ),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "10-6: 原因が fe / be / infra / シナリオ / 未決定 でない",
      (r) => edit(r, DEFECTS, "| infra |", "| ネットワーク |"),
      ["table.cell.invalid"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 10);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it.each([
    ["10-3", "上限が未決定", LOAD, "| 600 件 | CST-5 |", "| 未決定（総リクエスト数） | — |"],
    ["10-6", "不具合が依頼中", DEFECTS, "| 解消 |", "| 依頼中 |"],
  ] as const)("小項目 %s では合格、判定では不合格: %s", (subitem, _name, file, from, to) => {
    const root = infra();
    edit(root, file, from, to);
    expect(errorCodes(sub(root, subitem))).toEqual([]);
    const { result } = gate(root, 10);
    expect(result.passed).toBe(false);
    expect(
      errorCodes(result).every((c) => c === "table.cell.gate" || c === "table.cell.kind"),
    ).toBe(true);
  });

  it("7-3 の性能の節が「該当なし」なら、性能目標は無い（範囲を決められないとしない）", () => {
    const root = infra();
    edit(
      root,
      "docs/07-nfr/requirements.md",
      /(### 性能\n\n)[\s\S]*?(?=### 可用性)/,
      "$1該当なし（性能の要件が無い）\n\n",
    );
    const c = checkOf(root, "coverage:perf-target-load");
    expect(c.findings).toEqual([]);
  });

  it("7-3 の性能の節が無ければ、性能目標を決められない", () => {
    const root = infra();
    edit(root, "docs/07-nfr/requirements.md", /### 性能\n\n[\s\S]*?(?=### 可用性)/, "");
    const c = checkOf(root, "coverage:perf-target-load");
    expect(c.findings.map((f) => f.code)).toContain("scope.unresolved");
  });

  it("性能の節に無い要件の目標値は、性能目標に含めない", () => {
    const root = infra();
    edit(root, SLI, "| NFR-3 | 対象外（画面の表示の要件） |", "| NFR-3 | 目標値 |");
    expect(checkOf(root, "coverage:perf-target-load").findings).toEqual([]);
  });
});

describe("段階 10 の規則の形", () => {
  const withRules = (change: (r: StageRules) => StageRules) => {
    const dir = tempDir();
    const loaded = loadRules(RULES_DIR, 10);
    write(dir, "ids.json", JSON.stringify(loaded.ids));
    write(dir, "stage-10.json", JSON.stringify(change(loaded.rules)));
    return dir;
  };

  it("lookup、companions、inRow、noneKinds、emptyWithoutTable の形が違えば読み込みの誤り", () => {
    const dir = withRules((r) => ({
      ...r,
      artifacts: r.artifacts.map((a) => {
        if (a.id === "load") {
          return {
            ...a,
            companions: [{ path: "docs/10-system-test/load/{id}.js" }],
            tables: (a.tables ?? []).map((t) =>
              t.lookup ? t : { ...t, lookup: { column: "ID", section: "", key: "ID" } },
            ),
          };
        }
        if (a.id === "defects") {
          return {
            ...a,
            tables: (a.tables ?? []).map((t) => ({ ...t, none: undefined, noneKinds: ["CST"] })),
          };
        }
        return a;
      }),
      coverage: (r.coverage ?? []).map((c) => (c.inRow ? { ...c, referencedIn: undefined } : c)),
      scopes: {
        ...r.scopes,
        "mvp-ac": { kind: "US-AC", childrenOf: "mvp-story", emptyWithoutTable: true },
      },
    }));
    expect(() => loadRules(dir, 10)).toThrow(
      /lookup に column、section、key[\s\S]*companions\[\] の path の \{id\}[\s\S]*noneKinds には none[\s\S]*emptyWithoutTable は childrenOf[\s\S]*inRow には column、equals と referencedIn/,
    );
  });

  it("lookup の inputs を使うとき、inputs[] が必要", () => {
    const dir = withRules((r) => ({
      ...r,
      inputs: [],
      artifacts: r.artifacts.filter((a) => a.id !== "integration-results" && a.id !== "deployed"),
    }));
    expect(() => loadRules(dir, 10)).toThrow(/lookup\.inputs を使うとき、inputs\[\] が必要/);
  });
});
