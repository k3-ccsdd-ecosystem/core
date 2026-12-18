// 段階 11（GATE-11 評価承認）の完了条件（docs/reference/process/gates.md の「段階 11 の完了条件」）。

import { mkdirSync, rmSync } from "node:fs";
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
const THREATS = "docs/11-security-cost/threats.md";
const MEASURES = "docs/11-security-cost/countermeasures.md";
const COST = "docs/11-security-cost/cost.md";
const DECISIONS = "docs/11-security-cost/decisions.md";
const REQUESTS = "docs/11-security-cost/requests.md";
const RETEST = "docs/11-security-cost/retest.md";
const EVALUATION = "docs/11-security-cost/evaluation.md";
const IGNORE = ".trivyignore.yaml";
const SUBITEMS = ["11-1", "11-2", "11-3", "11-4", "11-5", "11-7"];
const sub = (root: string, subitem: string) =>
  runGate({ stage: 11, root, rulesDir: RULES_DIR, subitem, write: false }).result;
const checkOf = (root: string, id: string) => {
  const c = gate(root, 11).result.checks.find((x) => x.id === id);
  if (!c) throw new Error(`検査 ${id} がありません`);
  return c;
};

describe("段階 11 の合格例（todo-infra-pass）", () => {
  // 段階 7〜10 の検査（previous）と判定記録の書き出しを含み、ほかの試験と並ぶと 30 秒を超えうる
  it("成果物と判定記録が完了条件を満たす", { timeout: 120_000 }, () => {
    const { result } = gate(infra(), 11, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids.THR).toEqual(["THR-1", "THR-2", "THR-3", "THR-4"]);
  });

  it("前の段階、入力記録、11-1〜11-8 の成果物と対策の検査を小項目の順に並べ、ID の対応の検査を行う", () => {
    const ids = gate(infra(), 11).result.checks.map((c) => c.id);
    expect(ids.slice(0, 15)).toEqual([
      "previous",
      "inputs:7-2",
      "inputs:10-1",
      "artifact:threats",
      "artifact:countermeasures",
      "countermeasures:finding",
      "artifact:cost",
      "artifact:decisions",
      "countermeasures:choice",
      "ignore:trivyignore",
      "artifact:requests",
      "countermeasures:modules",
      "artifact:retest",
      "artifact:evaluation",
      "countermeasures:report",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "coverage:resource-element",
        "coverage:threat-examined",
        "coverage:scan-threat",
        "coverage:threat-countermeasure",
        "coverage:resource-cost",
        "coverage:cost-limit",
        "coverage:threat-decision",
        "coverage:scenario-retest",
        "coverage:threat-evaluation",
      ]),
    );
  });

  it("小項目の機械チェックは、前の段階と対策のモジュールを検査しない", () => {
    const root = infra();
    edit(root, "gates/gate-10.md", "- 判定: Go", "- 判定: 保留");
    rmSync(join(root, "controls/waf"), { recursive: true });
    for (const subitem of SUBITEMS) {
      const r = sub(root, subitem);
      expect(errorCodes(r), subitem).toEqual([]);
      expect(r.checks.map((c) => c.id)).not.toContain("previous");
      expect(r.checks.map((c) => c.id)).not.toContain("countermeasures:modules");
    }
  });

  it("小項目 11-8 の機械チェックは、評価レポートを検査する", () => {
    const r = sub(infra(), "11-8");
    expect(errorCodes(r)).toEqual([]);
    expect(r.checks.map((c) => c.id)).toEqual(
      expect.arrayContaining(["artifact:evaluation", "countermeasures:report"]),
    );
  });

  it("スキャンの指摘・依頼・不具合が無ければ「なし（理由）」でよい", () => {
    const root = infra();
    edit(root, THREATS, /(## スキャンの指摘\n\n)[\s\S]*$/, "$1なし（最新の実行に指摘が無い）\n");
    edit(root, REQUESTS, /(## 依頼\n\n)[\s\S]*$/, "$1なし（置き場が fe・be の対策が無い）\n");
    expect(errorCodes(sub(root, "11-1"))).toEqual([]);
    expect(errorCodes(sub(root, "11-5"))).toEqual([]);
    expect(errorCodes(sub(root, "11-7"))).toEqual([]);
  });

  it("除外のファイルが無ければ、除外の検査をしない", () => {
    const root = infra();
    rmSync(join(root, IGNORE));
    const r = sub(root, "11-4");
    expect(errorCodes(r)).toEqual([]);
    expect(r.checks.find((c) => c.id === "ignore:trivyignore")?.status).toBe("skip");
  });

  it("除外の statement の値が YAML として読めなければ形の誤り（「: 」を含む値は引用符で囲む）", () => {
    const root = infra();
    edit(root, IGNORE, "（決めた人 example-owner）", "（決めた人: example-owner）");
    expect(errorCodes(sub(root, "11-4"))).toEqual(["ignore.format"]);
  });

  it("「: 」を含む statement は引用符で囲めば読める", () => {
    const root = infra();
    edit(
      root,
      IGNORE,
      "statement: THR-2 受容（決めた人 example-owner）",
      'statement: "THR-2 受容（決めた人: example-owner）"',
    );
    expect(errorCodes(sub(root, "11-4"))).toEqual([]);
  });

  it("除外の expired_at が引用符付きなら形の誤り（trivy-scan は引用符なしの日付を求める）", () => {
    const root = infra();
    edit(root, IGNORE, "expired_at: 2027-03-15", 'expired_at: "2027-03-15"');
    expect(errorCodes(sub(root, "11-4"))).toEqual(["ignore.format"]);
  });

  it("従量の課金が無ければ、前提は「なし（理由）」でよい", () => {
    const root = infra();
    edit(root, COST, /(## 前提\n\n)[\s\S]*?(?=## 見積)/, "$1なし（従量の課金が無い）\n\n");
    expect(errorCodes(sub(root, "11-3"))).toEqual([]);
  });
});

describe("対策一覧の「指摘」（L410）", () => {
  const SCAN_ROW = "| THR-2 | 案 1 | 追加しない | なし | 0.00 | 残る |";
  /** THR-2 に、置き場のある案 2 を足す */
  const withOption2 = (root: string, finding: string) =>
    edit(
      root,
      MEASURES,
      SCAN_ROW,
      `${SCAN_ROW} 複製からの読み出し |\n| THR-2 | 案 2 | ボリュームを暗号化する | modules/be-host/ | 0.00 | ${finding} |`,
    );

  it("スキャンの指摘にある脅威の案は 消える か 残る、ほかの案は —", () => {
    const root = infra();
    withOption2(root, "消える");
    expect(errorCodes(sub(root, "11-2"))).toEqual([]);
    expect(sub(root, "11-2").checks.map((c) => c.id)).toContain("countermeasures:finding");
  });

  it.each([
    [
      "スキャンの指摘にある脅威の案が —",
      (r: string) => edit(r, MEASURES, SCAN_ROW, SCAN_ROW.replace("残る", "—")),
    ],
    [
      "スキャンの指摘に無い脅威の案が 消える",
      (r: string) =>
        edit(r, MEASURES, "| controls/waf/ | 5.00 | — |", "| controls/waf/ | 5.00 | 消える |"),
    ],
    [
      "スキャンの指摘が「なし」のときに 残る の案がある",
      (r: string) =>
        edit(r, THREATS, /(## スキャンの指摘\n\n)[\s\S]*$/, "$1なし（最新の実行に指摘が無い）\n"),
    ],
  ])("%s は不合格", (_name, mutate) => {
    const root = infra();
    mutate(root);
    expect(errorCodes(sub(root, "11-2"))).toEqual(["countermeasure.finding"]);
  });

  it("指摘が 消える / 残る / — でなければ値の誤りだけを報告する", () => {
    const root = infra();
    edit(root, MEASURES, SCAN_ROW, SCAN_ROW.replace("残る", "不明"));
    expect(errorCodes(sub(root, "11-2"))).toEqual(["table.cell.invalid"]);
  });

  it("判断が対策の行で、指摘が 残る の案は選べない。消える の案は選べる", () => {
    const root = infra();
    withOption2(root, "残る");
    edit(
      root,
      DECISIONS,
      /\| THR-2 \| 受容 \| — \|[^\n]*/,
      "| THR-2 | 対策 | 案 2 | — | example-owner | 2026-12-15 |",
    );
    rmSync(join(root, IGNORE));
    expect(errorCodes(sub(root, "11-4"))).toEqual(["choice.finding"]);
    edit(
      root,
      MEASURES,
      "| modules/be-host/ | 0.00 | 残る |",
      "| modules/be-host/ | 0.00 | 消える |",
    );
    expect(errorCodes(sub(root, "11-4"))).toEqual([]);
  });

  it("列「指摘」が無い古い対策一覧は、列「指摘」を持つ表が無いと報告し、案の選択の検査は続ける", () => {
    const root = infra();
    edit(root, MEASURES, /\| 月額（USD） \| 指摘 \|/, "| 月額（USD） |");
    edit(root, MEASURES, "|---|---|---|---|---|---|---|", "|---|---|---|---|---|---|");
    edit(root, MEASURES, /\| (0\.00|5\.00) \| (—|残る) \|/g, "| $1 |");
    expect(errorCodes(sub(root, "11-2"))).toEqual(["table.missing"]);
    expect(errorCodes(sub(root, "11-4"))).toEqual([]);
    edit(root, DECISIONS, "| THR-1 | 対策 | 案 2 |", "| THR-1 | 対策 | 案 1 |");
    expect(errorCodes(sub(root, "11-4"))).toEqual(["choice.unselectable"]);
  });
});

describe("再試験の要否（L412）", () => {
  const NONE_ALL = (r: string) =>
    edit(
      r,
      RETEST,
      /## 対策の適用\n[\s\S]*$/,
      [
        "## 対策の適用",
        "",
        "なし（段階 10 の試験の後に稼働環境を変えた apply とデプロイが無い）",
        "",
        "## 結果",
        "",
        "なし（再試験をしない）",
        "",
        "## 実行の履歴",
        "",
        "なし（再試験をしない）",
        "",
        "## 不具合",
        "",
        "なし（再試験をしない）",
        "",
      ].join("\n"),
    );

  it("稼働環境を変えた実行が無ければ 4 節を「なし（理由）」にでき、全シナリオに再試験と全再試験が合格を行わない", {
    timeout: 120_000,
  }, () => {
    const root = infra();
    NONE_ALL(root);
    expect(errorCodes(sub(root, "11-7"))).toEqual([]);
    const result = gate(root, 11).result;
    expect(errorCodes(result)).toEqual([]);
    expect(result.checks.find((c) => c.id === "coverage:scenario-retest")?.status).toBe("skip");
  });

  it("対策の適用が「なし」で、ほかの節に表があれば不合格", () => {
    const root = infra();
    edit(
      root,
      RETEST,
      /(## 対策の適用\n\n)[\s\S]*?(?=## 結果)/,
      "$1なし（段階 10 の試験の後に稼働環境を変えた実行が無い）\n\n",
    );
    expect(errorCodes(sub(root, "11-7"))).toEqual(["table.none.required", "table.none.required"]);
  });

  it("対策の適用が表なら、結果の表は要る", () => {
    const root = infra();
    edit(root, RETEST, /(## 結果\n\n)[\s\S]*?(?=## 実行の履歴)/, "$1なし（再試験をしない）\n\n");
    expect(errorCodes(sub(root, "11-7"))).toEqual(["table.missing"]);
  });

  it("対策の適用は apply の行が無くてもよい（デプロイだけ）。全シナリオに再試験は行う", {
    timeout: 120_000,
  }, () => {
    const root = infra();
    edit(root, RETEST, "| apply | https", "| デプロイ | https");
    expect(errorCodes(sub(root, "11-7"))).toEqual([]);
    edit(root, RETEST, /\| TST-4 \| 負荷 .*\n/, "");
    expect(errorCodes(gate(root, 11).result)).toEqual(["id.coverage"]);
  });
});

describe("小項目 11-3 の全コスト上限に比較（L414）", () => {
  const NFR = "docs/07-nfr/requirements.md";
  const LIMIT = "| NFR-10 | 運用者は、月額の費用を 3,000 円以内に収めること。 | CST-5 |";

  it("小項目 11-3 でも、7-3 のコスト上限の各 NFR が予算との比較か予算アラートにあることを確かめる", () => {
    const root = infra();
    expect(sub(root, "11-3").checks.map((c) => c.id)).toContain("coverage:cost-limit");
    edit(root, COST, "| 3,000 円（20.00 USD） | NFR-10 |", "| 3,000 円（20.00 USD） | CST-5 |");
    edit(root, COST, /\| NFR-10 \| (アカウント全体|製品のタグのリソース) \|/g, "| CST-5 | $1 |");
    expect(errorCodes(sub(root, "11-3"))).toEqual([
      "table.cell.kind",
      "table.cell.kind",
      "table.cell.kind",
      "id.coverage",
    ]);
  });

  it("金額でない上限は、予算との比較に量と単位の行を置けば合格（見積の合計は未決定でもよい）", () => {
    const root = infra();
    edit(
      root,
      NFR,
      LIMIT,
      `$&\n| NFR-12 | 運用者は、監視のデータの取り込み量を月 100 GB 以内に収めること。 | CST-5 |`,
    );
    expect(errorCodes(sub(root, "11-3"))).toEqual(["id.coverage"]);
    edit(
      root,
      COST,
      "| 3,000 円（20.00 USD） | NFR-10 | 10.84 | 以内 |",
      "$&\n| 100 GB/月 | NFR-12 | 未決定 | 未決定 |",
    );
    expect(errorCodes(sub(root, "11-3"))).toEqual([]);
  });
});

describe("段階 11 の小項目の不合格例", () => {
  const cases: [string, string, (root: string) => void, string[]][] = [
    // 11-1
    [
      "11-1",
      "データフロー図に mermaid の flowchart が無い",
      (r) => edit(r, THREATS, "```mermaid\nflowchart LR", "```mermaid\nsequenceDiagram"),
      ["block.missing"],
    ],
    [
      "11-1",
      "要素の名前がデータフロー図に無い",
      (r) => edit(r, THREATS, "db[(データベース)]", "db[(DB)]"),
      ["table.block.missing"],
    ],
    [
      "11-1",
      "データフローの名前がデータフロー図に無い",
      (r) => edit(r, THREATS, "-->|データの読み書き|", "-->|読み書き|"),
      ["table.block.missing"],
    ],
    [
      "11-1",
      "要素の種類が外部実体 / プロセス / データストアでない",
      (r) => edit(r, THREATS, "| データベース | データストア |", "| データベース | 記憶 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-1",
      "構成要素が RES でも（外部）でもない",
      (r) =>
        edit(
          r,
          THREATS,
          "| （外部）利用者のブラウザ | インターネット |",
          "| ブラウザ | インターネット |",
        ),
      ["table.cell.kind"],
    ],
    [
      "11-1",
      "データフローの送り手が要素に無い",
      (r) => edit(r, THREATS, "| 利用者 | 配信と BE | 認証情報", "| 攻撃者 | 配信と BE | 認証情報"),
      ["table.cell.unknown"],
    ],
    [
      "11-1",
      "データフローの参照が SEQ・API・（入力）8-2 でない",
      (r) => edit(r, THREATS, "| API-2 | はい |", "| 画面 | はい |"),
      ["table.cell.kind"],
    ],
    [
      "11-1",
      "境界を越えるが はい / いいえ でない",
      (r) => edit(r, THREATS, "| API-2 | はい |", "| API-2 | 越える |"),
      ["table.cell.invalid"],
    ],
    [
      "11-1",
      "要素の検討の行が足りない（データストアの D）",
      (r) => edit(r, THREATS, /\| データベース \| D \|.*\n/, ""),
      ["table.row.missing"],
    ],
    [
      "11-1",
      "データフローの検討の行が足りない（T）",
      (r) => edit(r, THREATS, /\| API の要求 \| T \|.*\n/, ""),
      ["table.row.missing"],
    ],
    [
      "11-1",
      "検討の結果の THR の種類がその行と違う",
      (r) =>
        edit(
          r,
          THREATS,
          "| 利用者 | S | THR-3 |\n| 利用者 | R | 該当なし（操作の記録を BE のログに残す） |",
          "| 利用者 | S | 該当なし（BE が認証する） |\n| 利用者 | R | THR-3 |",
        ),
      ["table.cell.mismatch"],
    ],
    [
      "11-1",
      "検討の結果が THR でも「該当なし（理由）」でもない",
      (r) =>
        edit(
          r,
          THREATS,
          "| データベース | T | 該当なし（BE だけが書く） |",
          "| データベース | T | 問題なし |",
        ),
      ["table.cell.kind"],
    ],
    [
      "11-1",
      "検討の行が重なる",
      (r) => edit(r, THREATS, "| 利用者 | R | 該当なし", "| 利用者 | S | 該当なし"),
      ["table.row.duplicate", "table.row.missing"],
    ],
    [
      "11-1",
      "脅威の対象が要素にもデータフローにも無い",
      (r) => edit(r, THREATS, "| THR-2 | データベース |", "| THR-2 | バックアップ |"),
      ["table.cell.unknown", "table.cell.mismatch"],
    ],
    [
      "11-1",
      "脅威の種類が S / T / R / I / D / E でない",
      (r) => edit(r, THREATS, "| THR-2 | データベース | I |", "| THR-2 | データベース | 漏えい |"),
      ["table.cell.invalid", "table.cell.mismatch"],
    ],
    [
      "11-1",
      "既存の対策が NFR・RES か「なし」でない",
      (r) => edit(r, THREATS, "| RES-4 | NFR-6 | なし |", "| RES-4 | 暗号化 | なし |"),
      ["table.cell.kind"],
    ],
    [
      "11-1",
      "検知が ALT か「なし」でない",
      (r) => edit(r, THREATS, "| なし | ALT-2 |", "| なし | 監視 |"),
      ["table.cell.kind"],
    ],
    [
      "11-1",
      "スキャンの指摘の脅威が THR でない",
      (r) => edit(r, THREATS, "| HIGH | THR-2 |", "| HIGH | 受容 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-1",
      "未定義の THR を参照する",
      (r) => edit(r, THREATS, "| HIGH | THR-2 |", "| HIGH | THR-9 |"),
      ["id.unresolved"],
    ],
    // 11-2
    [
      "11-2",
      "案が「案 <m>」の形でない",
      (r) => edit(r, MEASURES, "| THR-2 | 案 1 |", "| THR-2 | A |"),
      ["table.cell.invalid"],
    ],
    [
      "11-2",
      "同じ脅威の中で案が重なる",
      (r) => edit(r, MEASURES, "| THR-3 | 案 2 |", "| THR-3 | 案 1 |"),
      ["table.row.duplicate"],
    ],
    [
      "11-2",
      "置き場が決まった形でない",
      (r) => edit(r, MEASURES, "| controls/waf/ |", "| waf |"),
      ["table.cell.invalid"],
    ],
    [
      "11-2",
      "月額が数値か「未決定」でない",
      (r) => edit(r, MEASURES, "| controls/waf/ | 5.00 |", "| controls/waf/ | 5 ドル |"),
      ["table.cell.invalid"],
    ],
    [
      "11-2",
      "単価の出所が https の URL でない",
      (r) => edit(r, MEASURES, "| https://pricing.us-east-1", "| pricing.us-east-1"),
      ["table.cell.invalid"],
    ],
    [
      "11-2",
      "単価の取得日が日付でない",
      (r) => edit(r, MEASURES, "| 2026-12-15 |", "| 今日 |"),
      ["table.cell.invalid"],
    ],
    // 11-3
    [
      "11-3",
      "使用量の出所が 構成 / 前提 / NFR / 未決定 でない",
      (r) => edit(r, COST, "| 1 GB | 前提 | 0.025", "| 1 GB | 推測 | 0.025"),
      ["table.cell.invalid"],
    ],
    [
      "11-3",
      "見積のリソースが RES でない",
      (r) => edit(r, COST, "| RES-4 | gp3 |", "| ボリューム | gp3 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-3",
      "予算との比較の出所に NFR が無い",
      (r) => edit(r, COST, "| NFR-10 | 10.84 |", "| 所有者 | 10.84 |"),
      ["table.cell.kind"],
    ],
    [
      "11-3",
      "予算との比較の判定が 以内 / 超過 / 未決定 でない",
      (r) => edit(r, COST, "| 10.84 | 以内 |", "| 10.84 | 大丈夫 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-3",
      "予算アラートの置き場が bootstrap/budget.tf か controls/<モジュール>/ でない",
      (r) => edit(r, COST, "| controls/budget/ |", "| modules/budget/ |"),
      ["table.cell.invalid"],
    ],
    [
      "11-3",
      "予算アラートの根拠に NFR が無い",
      (r) =>
        edit(r, COST, "| アカウントの月額の予算 | NFR-10 |", "| アカウントの月額の予算 | 所有者 |"),
      ["table.cell.kind"],
    ],
    // 11-4
    [
      "11-4",
      "判断が 対策 / 受容 / 見送り / 未決定 でない（除外の判断も合わない）",
      (r) => edit(r, DECISIONS, "| THR-2 | 受容 |", "| THR-2 | 保留 |"),
      ["table.cell.invalid", "ignore.decision"],
    ],
    [
      "11-4",
      "判断が対策の行の案が対策一覧に無い",
      (r) => edit(r, DECISIONS, "| THR-1 | 対策 | 案 2 |", "| THR-1 | 対策 | 案 3 |"),
      ["choice.missing"],
    ],
    [
      "11-4",
      "判断が対策の行の案の置き場が「なし」",
      (r) => edit(r, DECISIONS, "| THR-3 | 対策 | 案 1 |", "| THR-3 | 対策 | 案 2 |"),
      ["choice.unselectable"],
    ],
    [
      "11-4",
      "判断が対策の行の案が「—」",
      (r) => edit(r, DECISIONS, "| THR-3 | 対策 | 案 1 |", "| THR-3 | 対策 | — |"),
      ["table.cell.invalid", "choice.missing"],
    ],
    [
      "11-4",
      "判断が受容の行に案がある",
      (r) => edit(r, DECISIONS, "| THR-2 | 受容 | — |", "| THR-2 | 受容 | 案 1 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-4",
      "決めた人が GitHub アカウントの形でない",
      (r) =>
        edit(
          r,
          DECISIONS,
          "| THR-1 | 対策 | 案 2 | — | example-owner |",
          "| THR-1 | 対策 | 案 2 | — | 所有者 |",
        ),
      ["table.cell.invalid"],
    ],
    [
      "11-4",
      "見直しに次の見直しの行が無い",
      (r) => edit(r, DECISIONS, /\| 次の見直し \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "11-4",
      "見直しの周期が月か日の数でない",
      (r) => edit(r, DECISIONS, "| 周期 | 3 か月 |", "| 周期 | ときどき |"),
      ["table.cell.invalid"],
    ],
    [
      "11-4",
      "除外の statement が THR で始まらない",
      (r) => edit(r, IGNORE, "statement: THR-2 受容", "statement: 受容 THR-2"),
      ["ignore.statement"],
    ],
    [
      "11-4",
      "除外の THR の判断が受容でも見送りでもない",
      (r) => edit(r, IGNORE, "statement: THR-2 受容", "statement: THR-1 受容"),
      ["ignore.decision"],
    ],
    [
      "11-4",
      "除外の expired_at が次の見直しの日と違う",
      (r) => edit(r, IGNORE, "expired_at: 2027-03-15", "expired_at: 2027-06-15"),
      ["ignore.expiry"],
    ],
    [
      "11-4",
      "除外の expired_at が無い",
      (r) => edit(r, IGNORE, /\s+expired_at: .*\n/, "\n"),
      ["ignore.expiry"],
    ],
    [
      "11-4",
      "除外の指摘の種類が Trivy のものでない",
      (r) => edit(r, IGNORE, "misconfigurations:", "findings:"),
      ["ignore.format"],
    ],
    [
      "11-4",
      "除外の指摘の種類が設定の検査と脆弱性の検査のどちらでもない（secrets）",
      (r) => edit(r, IGNORE, "misconfigurations:", "secrets:"),
      ["ignore.format"],
    ],
    [
      "11-4",
      "除外に id が無い",
      (r) => edit(r, IGNORE, "  - id: AWS-0132\n    paths:", "  - paths:"),
      ["ignore.format"],
    ],
    // 11-5
    [
      "11-5",
      "依頼の状態が 依頼中 / 取り込み済み でない",
      (r) => edit(r, REQUESTS, "| 取り込み済み |", "| 完了 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-5",
      "依頼の根拠に THR が無い",
      (r) => edit(r, REQUESTS, "| THR-3 |", "| 認証 |"),
      ["table.cell.kind"],
    ],
    [
      "11-5",
      "依頼の Issue が URL でない",
      (r) => edit(r, REQUESTS, "| https://github.com/example-org/todo-be/issues/30 |", "| #30 |"),
      ["table.cell.invalid"],
    ],
    // 11-7
    [
      "11-7",
      "対策の適用の種類が apply / デプロイ でない（apply の行は求めない。L412）",
      (r) => edit(r, RETEST, "| apply | https", "| plan | https"),
      ["table.cell.invalid"],
    ],
    [
      "11-7",
      "対策の適用のコミットが 40 桁でない",
      (r) => edit(r, RETEST, "| 0123456789abcdef0123456789abcdef01234567 |", "| 0123456 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-7",
      "結果の実行が対策の適用より前",
      (r) => edit(r, RETEST, "| 2026-12-15 07:30 |", "| 2026-12-15 05:30 |"),
      ["table.cell.order"],
    ],
    [
      "11-7",
      "結果の実行の URL が実行の履歴に無い",
      (r) =>
        edit(
          r,
          RETEST,
          "| 負荷 | 合格 | https://github.com/example-org/todo-infra/actions/runs/303 |",
          "| 負荷 | 合格 | https://github.com/example-org/todo-infra/actions/runs/304 |",
        ),
      ["table.lookup.missing"],
    ],
    [
      "11-7",
      "結果が 合格 / 不合格 / 未計測 / 未実施 でない",
      (r) => edit(r, RETEST, "| TST-4 | 負荷 | 合格 |", "| TST-4 | 負荷 | 良好 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-7",
      "試験が 外部結合 / 負荷 でない",
      (r) => edit(r, RETEST, "| TST-4 | 負荷 |", "| TST-4 | 性能 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-7",
      "不具合の原因が未決定で状態が依頼中",
      (r) =>
        edit(
          r,
          RETEST,
          /なし（最新の再試験の結果がすべて合格）\n/,
          "| シナリオ | 不具合 | 原因 | Issue | 状態 |\n|---|---|---|---|---|\n| TST-4 | 実測値 1.5 | 未決定 | — | 依頼中 |\n",
        ),
      ["table.cell.invalid"],
    ],
    [
      "11-8",
      "脅威と判断の判断が判断記録と違う",
      (r) => edit(r, EVALUATION, "| THR-2 | I | 受容 |", "| THR-2 | I | 見送り |"),
      ["table.cell.mismatch"],
    ],
    [
      "11-8",
      "脅威と判断の種類が脅威一覧と違う",
      (r) => edit(r, EVALUATION, "| THR-1 | D | 対策 |", "| THR-1 | S | 対策 |"),
      ["table.cell.mismatch"],
    ],
    [
      "11-8",
      "対策を採った脅威に Issue の URL が無い",
      (r) => edit(r, EVALUATION, "https://github.com/example-org/todo-infra/issues/40", "—"),
      ["choice.link"],
    ],
    [
      "11-8",
      "脅威と判断に同じ脅威の行が 2 つある",
      (r) =>
        edit(
          r,
          EVALUATION,
          "| THR-2 | I | 受容 | — | — | — |",
          "| THR-2 | I | 受容 | — | — | — |\n| THR-2 | I | 受容 | — | — | — |",
        ),
      ["table.row.duplicate"],
    ],
    [
      "11-8",
      "コストの項目が足りない",
      (r) => edit(r, EVALUATION, /\| 差 \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "11-8",
      "金額が数値でない",
      (r) => edit(r, EVALUATION, "| 差 | -0.05 |", "| 差 | 約 0 |"),
      ["table.cell.invalid"],
    ],
    [
      "11-8",
      "次の見直しが判断記録と違う",
      (r) => edit(r, EVALUATION, "| 次の見直し | 2027-03-15 |", "| 次の見直し | 2027-06-15 |"),
      ["table.cell.mismatch"],
    ],
  ];

  it.each(cases)("小項目 %s: %s", (subitem, _name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const result = sub(root, subitem);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it.each([
    [
      "11-2",
      "月額が未決定",
      [[MEASURES, "| controls/waf/ | 5.00 |", "| controls/waf/ | 未決定 |"]],
    ],
    [
      "11-3",
      "前提が未決定",
      [
        [
          COST,
          "| 配信のデータ転送 | 1 GB | example-owner |",
          "| 配信のデータ転送 | 未決定（転送量） | example-owner |",
        ],
      ],
    ],
    [
      "11-3",
      "見積の月額が未決定",
      [[COST, "| 0.114 USD/GB | 0.11 |", "| 0.114 USD/GB | 未決定 |"]],
    ],
    ["11-3", "予算との比較が超過", [[COST, "| 10.84 | 以内 |", "| 10.84 | 超過 |"]]],
    [
      "11-4",
      "判断が未決定",
      [
        [
          DECISIONS,
          "| THR-4 | 対策 | 案 1 | — | example-owner | 2026-12-15 |",
          "| THR-4 | 未決定 | — | — | — | — |",
        ],
        [EVALUATION, "| THR-4 | E | 対策 |", "| THR-4 | E | 未決定 |"],
      ],
    ],
    [
      "11-4",
      "見直しの周期が未決定",
      [
        [DECISIONS, "| 周期 | 3 か月 |", "| 周期 | 未決定 |"],
        [EVALUATION, "| 周期 | 3 か月 |", "| 周期 | 未決定 |"],
      ],
    ],
    ["11-5", "依頼が依頼中", [[REQUESTS, "| 取り込み済み |", "| 依頼中 |"]]],
    ["11-8", "実績が未決定", [[EVALUATION, "| 実績 | 7.10 |", "| 実績 | 未決定 |"]]],
  ] as const)("小項目 %s では合格、判定では不合格: %s", (subitem, _name, edits) => {
    const root = infra();
    for (const [file, from, to] of edits) edit(root, file, from, to);
    expect(errorCodes(sub(root, subitem))).toEqual([]);
    const { result } = gate(root, 11);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).length).toBeGreaterThan(0);
    expect(errorCodes(result).every((c) => c === "table.cell.gate")).toBe(true);
  });
});

describe("段階 11 の判定の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "前の段階: 段階 10 の判定記録が無い",
      (r) => rmSync(join(r, "gates/gate-10.md")),
      ["previous.record.missing", "previous.failed", "path.unresolved"],
    ],
    [
      "前の段階: 段階 10 の判定が保留",
      (r) => edit(r, "gates/gate-10.md", "- 判定: Go", "- 判定: 保留"),
      ["previous.record.decision"],
    ],
    [
      "全リソースが要素にある: RES-1 が構成要素に無い",
      (r) => edit(r, THREATS, "| RES-1、RES-2、RES-3 |", "| RES-2、RES-3 |"),
      ["id.coverage"],
    ],
    [
      "全脅威が検討の結果にある: THR-4 が検討に無い",
      (r) =>
        edit(
          r,
          THREATS,
          "| 配信と BE | E | THR-4 |",
          "| 配信と BE | E | 該当なし（デプロイの経路だけが変える） |",
        ),
      ["id.coverage"],
    ],
    [
      "全脅威に対策の行: THR-4 の案が無い（判断の案も引けない）",
      (r) => edit(r, MEASURES, /\| THR-4 \| 案 1 \|.*\n/, ""),
      ["id.coverage", "choice.missing"],
    ],
    [
      "全リソースに見積: RES-2 の見積が無い",
      (r) => edit(r, COST, /\| RES-2 \| データ転送.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "全コスト上限に比較: コスト上限の NFR が予算との比較にも予算アラートにも無い",
      (r) => edit(r, COST, /\| NFR-10 \|/g, "| NFR-6 |"),
      ["id.coverage"],
    ],
    [
      "全脅威に判断: THR-4 の判断が無い",
      (r) => edit(r, DECISIONS, /\| THR-4 \|.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "全シナリオに再試験: TST-3 の結果が無い",
      (r) => edit(r, RETEST, /\| TST-3 \| 外部結合.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "再試験の実行の fe が 10-1 の固定先と違う",
      (r) =>
        edit(
          r,
          RETEST,
          `| ${remotes.fe6} | ${remotes.be} | 合格 |\n| https://github.com/example-org/todo-infra/actions/runs/303`,
          `| ${"5".repeat(40)} | ${remotes.be} | 合格 |\n| https://github.com/example-org/todo-infra/actions/runs/303`,
        ),
      ["table.cell.input", "table.cell.input", "table.cell.input"],
    ],
    [
      "対策のモジュール: controls/ に置き場に無いディレクトリがある",
      (r) => write(r, "controls/extra/main.tf", "# 試験\n"),
      ["module.unlisted"],
    ],
    [
      "対策のモジュール: 選んだ案の置き場が無い",
      (r) => rmSync(join(r, "controls/waf"), { recursive: true }),
      ["module.missing"],
    ],
    [
      "対策のモジュール: 予算アラートの置き場に aws_budgets_budget が無い",
      (r) => write(r, "controls/budget/main.tf", 'resource "aws_sns_topic" "alert" {}\n'),
      ["module.resource"],
    ],
    [
      "対策のモジュール: 予算アラートの bootstrap/budget.tf が無い",
      (r) => rmSync(join(r, "bootstrap"), { recursive: true }),
      ["module.resource"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 11);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it("7-3 のコスト上限の節が「該当なし」なら、比べる上限は無い", () => {
    const root = infra();
    edit(
      root,
      "docs/07-nfr/requirements.md",
      /(### コスト上限\n\n)[\s\S]*?(?=### 法規・契約)/,
      "$1該当なし（費用の上限が無い）\n\n",
    );
    expect(checkOf(root, "coverage:cost-limit").findings).toEqual([]);
  });

  it("空の controls/ は置き場の照合で問題にしない", () => {
    const root = infra();
    rmSync(join(root, "controls"), { recursive: true });
    mkdirSync(join(root, "controls"));
    const codes = checkOf(root, "countermeasures:modules").findings.map((f) => f.code);
    expect(codes.sort()).toEqual(["module.missing", "module.missing", "module.resource"]);
  });
});

describe("段階 11 の規則の形", () => {
  const withRules = (change: (r: StageRules) => StageRules) => {
    const dir = tempDir();
    const loaded = loadRules(RULES_DIR, 11);
    write(dir, "ids.json", JSON.stringify(loaded.ids));
    write(dir, "stage-11.json", JSON.stringify(change(loaded.rules)));
    return dir;
  };

  it("inBlock、memberOf、uniqueRows、expectedRows、refRows、lookup.after の形が違えば読み込みの誤り", () => {
    const dir = withRules((r) => ({
      ...r,
      artifacts: r.artifacts.map((a) => ({
        ...a,
        tables: (a.tables ?? []).map((t) => {
          if (t.section === "要素") return { ...t, inBlock: { columns: [], section: "" } };
          if (t.section === "データフロー")
            return { ...t, memberOf: [{ column: "送り手", from: [] }] };
          if (t.section === "検討")
            return {
              ...t,
              uniqueRows: [],
              expectedRows: { columns: ["対象"] as unknown as [string, string], from: [] },
              refRows: [{ column: "結果", idKind: "THR", section: "", key: "", same: {} }],
            };
          if (t.lookup?.after)
            return {
              ...t,
              lookup: { ...t.lookup, after: { column: "日時", section: "", of: "" } },
            };
          return t;
        }),
      })),
    }));
    expect(() => loadRules(dir, 11)).toThrow(
      /inBlock に columns（配列）と section[\s\S]*memberOf\[\] に column と from[\s\S]*uniqueRows は列名の配列[\s\S]*expectedRows に columns（2 つ）[\s\S]*refRows\[\] に column、idKind、section、key[\s\S]*lookup\.after に column、section、of/,
    );
  });

  it("countermeasures と ignoreFile の形が違えば読み込みの誤り", () => {
    const dir = withRules((r) => {
      const cm = r.countermeasures;
      const ig = r.ignoreFile;
      if (!cm || !ig) throw new Error("段階 11 の規則に countermeasures と ignoreFile が無い");
      return {
        ...r,
        countermeasures: {
          ...cm,
          choice: { subitem: "11-4" } as typeof cm.choice,
          report: cm.report && { ...cm.report, links: { Issue: "(" } },
          modules: cm.modules && { ...cm.modules, dirs: "controls" as unknown as string[] },
        },
        ignoreFile: {
          ...ig,
          decision: { ...ig.decision, allowed: undefined as unknown as string[] },
        },
      };
    });
    expect(() => loadRules(dir, 11)).toThrow(
      /countermeasures に options[\s\S]*countermeasures\.report に subitem[\s\S]*countermeasures\.modules に subitem[\s\S]*ignoreFile に id/,
    );
  });
});
