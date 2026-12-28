// 段階 9（GATE-9 可観測性承認）の完了条件（docs/reference/process/gates.md の「段階 9 の完了条件」）。

import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadRules, runGate } from "../src/run.ts";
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
const OPS = "docs/09-observability/operations.md";
const SLI = "docs/09-observability/sli.md";
const ALERTS = "docs/09-observability/alerts.md";
const REQ = "docs/09-observability/requests.md";
const RUNBOOK = "docs/09-observability/runbook.md";
const TESTS = "docs/09-observability/alert-tests.md";
const sub = (root: string, subitem: string) =>
  runGate({ stage: 9, root, rulesDir: RULES_DIR, subitem, write: false }).result;

describe("段階 9 の合格例（todo-infra-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(infra(), 9, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids.SLI).toEqual(["SLI-1", "SLI-2", "SLI-3"]);
    expect(result.ids.ALT).toEqual(["ALT-1", "ALT-2", "ALT-3"]);
  });

  it("前の段階、入力記録、9-1〜9-7 の成果物を順に検査し、ID の対応の検査を行う", () => {
    const ids = gate(infra(), 9).result.checks.map((c) => c.id);
    expect(ids.slice(0, 8)).toEqual([
      "previous",
      "inputs:7-2",
      "artifact:operations",
      "artifact:sli",
      "artifact:alerts",
      "artifact:requests",
      "artifact:runbook",
      "artifact:alert-tests",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "coverage:nfr-category",
        "coverage:target-sli",
        "coverage:sli-alert",
        "coverage:alert-runbook",
        "coverage:alert-test",
      ]),
    );
  });

  it("小項目の機械チェックは前の段階を検査しない", () => {
    const root = infra();
    rmSync(join(root, "gates/gate-8.md"));
    const r = sub(root, "9-1");
    expect(r.passed).toBe(true);
    expect(r.checks.map((c) => c.id)).not.toContain("previous");
  });

  it("エスカレーションは「なし（理由）」、計装の依頼は「なし（理由）」でもよい", () => {
    const root = infra();
    edit(root, REQ, /\| 依頼先[\s\S]*$/, "なし（計装に be と fe の変更が要らない）\n");
    expect(errorCodes(gate(root, 9).result)).toEqual([]);
  });

  it("「未決定」の節は小項目では合格、判定では不合格", () => {
    const root = infra();
    edit(root, OPS, /\| 時間帯 \|[\s\S]*?(?=## 通知の受け方)/, "未決定（対応する時間帯）\n\n");
    expect(sub(root, "9-1").passed).toBe(true);
    expect(errorCodes(gate(root, 9).result)).toEqual(["table.pending"]);
  });

  it("小項目 9-2 では、監視のモジュールのディレクトリを検査しない（9-6 の前に作るため）", () => {
    const root = infra();
    rmSync(join(root, "observability/synthetics"), { recursive: true });
    expect(sub(root, "9-2").passed).toBe(true);
    expect(errorCodes(gate(root, 9).result)).toEqual(["table.dir.missing", "table.dir.missing"]);
  });

  it("ping の宛先は 8-2 の疎通の確認の「確認」のどれでもよく、インラインコードでもよい。ping でない行は宛先を求めない（L406）", () => {
    for (const to of ["宛先: 代表 API", "宛先: `代表画面`", "宛先：ヘルスチェック"]) {
      const root = infra();
      edit(root, SLI, "宛先: ヘルスチェック", to);
      expect(errorCodes(sub(root, "9-2"))).toEqual([]);
      expect(errorCodes(gate(root, 9).result)).toEqual([]);
    }
    const root = infra();
    edit(root, SLI, "宛先: ヘルスチェック", "宛先: ルート");
    expect(errorCodes(sub(root, "9-2"))).toEqual(["table.cell.unknown"]);
  });

  it("observability/ のモジュールは、アラート一覧にだけあっても一覧にあるとみなす", () => {
    const root = infra();
    write(root, "observability/dashboards/main.tf", "# dashboards\n");
    edit(
      root,
      ALERTS,
      "| 所有者のメール | `observability/apm/` |\n",
      "| 所有者のメール | `observability/dashboards/` |\n",
    );
    expect(errorCodes(gate(root, 9).result)).toEqual([]);
  });

  it("Runbook の見出しの外（本文）にだけあるアラートは、Runbook にあるとみなさない", () => {
    const root = infra();
    edit(
      root,
      RUNBOOK,
      "### 初動: ALT-3 BE のホストのメモリの逼迫",
      "### 初動: メモリの逼迫（ALT-3）",
    );
    expect(errorCodes(gate(root, 9).result)).toEqual(["id.coverage"]);
  });
});

describe("段階 9 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    // 前の段階
    [
      "前の段階: 段階 8 の判定記録が無い",
      (r) => rmSync(join(r, "gates/gate-8.md")),
      ["previous.record.missing", "previous.failed"],
    ],
    [
      "前の段階: 段階 8 の判定が保留",
      (r) => edit(r, "gates/gate-8.md", "- 判定: Go", "- 判定: 保留"),
      ["previous.record.decision"],
    ],
    [
      "前の段階: 段階 8 の判定が省略（L468）",
      (r) => edit(r, "gates/gate-8.md", "- 判定: Go", "- 判定: 省略"),
      ["previous.record.decision"],
    ],
    [
      "前の段階: 段階 8 の完了条件が不合格（再判定が要る）",
      (r) => edit(r, "docs/08-infra/requests.md", "| 取り込み済み |", "| 依頼中 |"),
      ["previous.failed"],
    ],
    [
      "前の段階: 段階 7 の完了条件が不合格（再判定が要る）",
      (r) => edit(r, "gates/gate-7.md", "- 判定者: ", "- 判定者: @"),
      ["previous.failed"],
    ],
    // 9-1 運用設計書
    [
      "9-1: 必須節が無い",
      (r) => edit(r, OPS, /## エスカレーション[\s\S]*$/, ""),
      ["section.missing"],
    ],
    [
      "9-1: 表も「未決定」も無い",
      (r) => edit(r, OPS, /\| 役割 \|[\s\S]*?(?=## 対応時間)/, "担当を決めていない。\n\n"),
      ["table.missing"],
    ],
    [
      "9-1: エスカレーションに表も「なし」も無い",
      (r) => edit(r, OPS, "なし（体制が 1 人で、連絡先が無い）", "連絡先は無い。"),
      ["table.missing"],
    ],
    [
      "9-1: 表の列が空欄",
      (r) => edit(r, OPS, "| 初動をする人 | owner-account |", "| 初動をする人 | |"),
      ["table.cell.empty"],
    ],
    // 9-2 SLI 定義
    [
      "9-2: 区分が 目標値・段階 <n>（理由）・対象外（理由）のどれでもない",
      (r) => edit(r, SLI, "| NFR-2 | 対象外（構成の制約） |", "| NFR-2 | 対象外 |"),
      ["table.cell.invalid"],
    ],
    [
      "9-2: 非機能要件が目標値の表に無い（全非機能要件に区分）",
      (r) => edit(r, SLI, /\| NFR-11 \|.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "9-2: 区分が目標値の非機能要件が SLI の根拠に無い（全目標値に SLI）",
      (r) => edit(r, SLI, "| NFR-9 | 対象外（保持の期間の設定） |", "| NFR-9 | 目標値 |"),
      ["id.coverage"],
    ],
    [
      "9-2: 計測方法に NRQL のインラインコードが無い",
      (r) =>
        edit(r, SLI, "`SELECT max(memoryUsedPercent) FROM SystemSample`", "メモリの使用率の最大値"),
      ["table.cell.invalid"],
    ],
    [
      "9-2: モジュールが observability/<モジュール>/ か modules/<モジュール>/ の形でない",
      (r) => edit(r, SLI, "| `modules/be-host/` |", "| `be-host` |"),
      ["table.cell.invalid", "table.dir.missing"],
    ],
    [
      "9-2: 計測元が Synthetics（ping）の行に宛先が無い（L406）",
      (r) => edit(r, SLI, " 宛先: ヘルスチェック |", " |"),
      ["table.cell.invalid"],
    ],
    [
      "9-2: ping の宛先が 8-2 の疎通の確認に無い（L406）",
      (r) => edit(r, SLI, "宛先: ヘルスチェック", "宛先: ルート"),
      ["table.cell.unknown"],
    ],
    [
      "9-2: 根拠の NFR が定義されていない",
      (r) => edit(r, SLI, "| 一覧の応答時間 | NFR-1 |", "| 一覧の応答時間 | NFR-99 |"),
      ["id.unresolved", "id.coverage"],
    ],
    [
      "9-2: SLI の ID の重複",
      (r) =>
        edit(
          r,
          SLI,
          /(\| SLI-3 .*\n)/,
          "$1| SLI-1 | 予備 | （運用設計）体制 | APM エージェント | `SELECT count(*) FROM Transaction` | なし（検知だけ） | `observability/apm/` |\n",
        ),
      ["id.duplicate"],
    ],
    [
      "9-2: observability/ の直下のディレクトリが一覧に無い（全監視モジュールが一覧にある）",
      (r) => write(r, "observability/extra/main.tf", "# extra\n"),
      ["table.dir.unlisted"],
    ],
    // 9-3 アラート一覧
    [
      "9-3: SLI にアラートが無い（全 SLI にアラート）",
      (r) => {
        edit(r, ALERTS, /\| ALT-3 .*\n/, "");
        edit(r, RUNBOOK, /### 初動: ALT-3[\s\S]*$/, "");
        edit(r, TESTS, /\| ALT-3 .*\n/, "");
      },
      ["id.coverage"],
    ],
    [
      "9-3: SLI の列に SLI が 2 つある",
      (r) => edit(r, ALERTS, "| BE の停止 | SLI-2 |", "| BE の停止 | SLI-2、SLI-1 |"),
      ["table.cell.invalid"],
    ],
    [
      "9-3: モジュールが observability/<モジュール>/ の形でない",
      (r) =>
        edit(
          r,
          ALERTS,
          "| 所有者のメール | `observability/synthetics/` |",
          "| 所有者のメール | `modules/be-host/` |",
        ),
      ["table.cell.invalid"],
    ],
    [
      "9-3: アラート一覧のモジュールがリポジトリに無い（一覧のモジュールがある）",
      (r) =>
        edit(
          r,
          ALERTS,
          "| 所有者のメール | `observability/synthetics/` |",
          "| 所有者のメール | `observability/spare/` |",
        ),
      ["table.dir.missing"],
    ],
    [
      "9-3: 通知の表の列が空欄",
      (r) => edit(r, ALERTS, "| 所有者のメール | メール |", "| 所有者のメール | |"),
      ["table.cell.empty"],
    ],
    // 9-4 計装の依頼の一覧
    [
      "9-4: 依頼に表も「なし」も無い",
      (r) => edit(r, REQ, /\| 依頼先[\s\S]*$/, "依頼は無い。\n"),
      ["table.missing"],
    ],
    [
      "9-4: 根拠に SLI が無い",
      (r) => edit(r, REQ, "| SLI-1 | 取り込み済み |", "| NFR-1 | 取り込み済み |"),
      ["table.cell.kind"],
    ],
    [
      "9-4: 状態が 依頼中 / 取り込み済み でない",
      (r) => edit(r, REQ, "| 取り込み済み |", "| 対応中 |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    // 9-7 Runbook と発報試験結果
    [
      "9-7: Runbook の初動の下に「初動: ALT-<n>」の節が無い",
      (r) => edit(r, RUNBOOK, /### 初動: /g, "### 対応: "),
      ["section.heading.missing", "id.coverage", "id.coverage", "id.coverage"],
    ],
    [
      "9-7: アラートに Runbook の節が無い（全アラートに Runbook）",
      (r) => edit(r, RUNBOOK, /### 初動: ALT-3[\s\S]*$/, ""),
      ["id.coverage"],
    ],
    [
      "9-7: アラートに試験の行が無い（全アラートに発報試験）",
      (r) => edit(r, TESTS, /\| ALT-3 .*\n/, ""),
      ["id.coverage"],
    ],
    [
      "9-7: 方法が BE の停止 / しきい値の一時変更 でない",
      (r) => edit(r, TESTS, "| ALT-2 | BE の停止 |", "| ALT-2 | 試験送信 |"),
      ["table.cell.invalid"],
    ],
    [
      "9-7: 結果が 合格 / 不合格 / 未実施 でない",
      (r) => edit(r, TESTS, "SLI-2 が回復 | 合格 |", "SLI-2 が回復 | OK |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "9-7: 試験の表の列が空欄",
      (r) => edit(r, TESTS, "| 2026-12-12T02:12:00Z、owner-account |", "| |"),
      ["table.cell.empty"],
    ],
    [
      "9-7: 試験のアラートが定義されていない",
      (r) => edit(r, TESTS, "| ALT-3 | しきい値の一時変更 |", "| ALT-9 | しきい値の一時変更 |"),
      ["id.unresolved", "id.coverage"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 9);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it.each([
    ["9-4", "依頼中", REQ, "| 取り込み済み |", "| 依頼中 |"],
    ["9-7", "試験の不合格", TESTS, "SLI-2 が回復 | 合格 |", "SLI-2 が回復 | 不合格 |"],
    ["9-7", "試験の未実施", TESTS, "SLI-2 が回復 | 合格 |", "SLI-2 が回復 | 未実施 |"],
  ] as const)("小項目 %s では合格、判定では不合格: %s", (subitem, _name, file, from, to) => {
    const root = infra();
    edit(root, file, from, to);
    expect(sub(root, subitem).passed).toBe(true);
    const { result } = gate(root, 9);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["table.cell.gate"]);
  });

  it("小項目 9-7 は、全アラートの Runbook と試験の行の対応を検査しない（判定で検査する）", () => {
    const root = infra();
    edit(root, TESTS, /\| ALT-3 .*\n/, "");
    expect(sub(root, "9-7").passed).toBe(true);
  });

  it("段階 8 の構成図のリソースと非機能要件を、段階 9 の成果物から参照できる", () => {
    const root = infra();
    edit(root, SLI, "| BE のホストのメモリの使用率 |", "| RES-3 のメモリの使用率 |");
    expect(errorCodes(gate(root, 9).result)).toEqual([]);
    edit(root, SLI, "| RES-3 のメモリの使用率 |", "| RES-9 のメモリの使用率 |");
    expect(errorCodes(gate(root, 9).result)).toEqual(["id.unresolved"]);
  });

  it("判定記録の引き渡し物に observability/ が無い", () => {
    const root = infra();
    edit(root, "gates/gate-9.md", /\| IaC コード（監視の設定） .*\n/, "");
    const { result } = gate(root, 9, true);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["record.handoff.missing"]);
  });
});

describe("段階 9 の規則の形", () => {
  it("previous に、この段階より後の段階を書くと読み込みの誤り", () => {
    const dir = tempDir();
    const rules = loadRules(RULES_DIR, 9).rules;
    write(dir, "ids.json", JSON.stringify(loadRules(RULES_DIR, 9).ids));
    write(
      dir,
      "stage-9.json",
      JSON.stringify({
        ...rules,
        previous: { record: { stage: 9, decisions: ["Go"] }, passing: [10] },
      }),
    );
    expect(() => loadRules(dir, 9)).toThrow(/previous\.record[\s\S]*previous\.passing/);
  });

  it("inHeading と headings の正規表現が読めなければ読み込みの誤り", () => {
    const dir = tempDir();
    const rules = loadRules(RULES_DIR, 9).rules;
    write(dir, "ids.json", JSON.stringify(loadRules(RULES_DIR, 9).ids));
    const broken = {
      ...rules,
      artifacts: rules.artifacts.map((a) =>
        a.headings ? { ...a, headings: [{ section: "初動", pattern: "(" }] } : a,
      ),
      coverage: (rules.coverage ?? []).map((c) => (c.inHeading ? { ...c, inHeading: "(" } : c)),
    };
    write(dir, "stage-9.json", JSON.stringify(broken));
    expect(() => loadRules(dir, 9)).toThrow(/headings\[\]\.pattern[\s\S]*inHeading/);
  });
});
