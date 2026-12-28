// 種類 app にだけ配る段階 6・7・12 の規則（app 用の規則。docs/reference/process/gates.md の「種類 app の規則」、L474、L475、L495）。
// app 用の規則が全種類の規則から決めた検査だけを外していること（段階 6・7）、決めたキーだけを差し替えていること（段階 12）と、
// アプリのリポジトリの形の見本の判定を検査する。

import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runGate } from "../src/run.ts";
import type { StageRules } from "../src/types.ts";
import {
  APP_RULE_STAGES,
  APP_RULES_DIR,
  appRulesDir,
  cleanup,
  edit,
  errorCodes,
  gate,
  omittedRecord,
  RULES_DIR,
  read,
  write,
} from "./helpers.ts";
import {
  commitAll,
  createRemotes,
  productRoot,
  type Remotes,
  removeRemotes,
  useRemotes,
} from "./remotes.ts";

const readRules = (dir: string, stage: number) =>
  JSON.parse(readFileSync(join(dir, `stage-${stage}.json`), "utf8")) as StageRules;

/** 配列から、条件に合う要素を外す。外す要素が無ければ失敗させる（全種類の規則が変わったことを検出する） */
function without<T>(items: T[] | undefined, what: string, match: (item: T) => boolean): T[] {
  const list = items ?? [];
  expect(list.some(match), `全種類の規則に、外す ${what} がありません`).toBe(true);
  return list.filter((item) => !match(item));
}

/** 段階 7 の非機能要件書の出所に、種類 app では書けない形（省略する段階 5 の成果物。L488） */
const SOURCES_OF_OMITTED_STAGE = [
  "（入力）5-7 実行環境要件",
  "（入力）5-1 シーケンス図・データフロー",
];

/** 段階ごとに、全種類の規則から、種類 app で外す検査（gates.md の「種類 app の規則」の表） */
const REMOVED: Record<number, (r: StageRules) => void> = {
  6: (r) => {
    r.inputs = without(
      r.inputs,
      "6-1 の入力記録",
      (i) => i.path === "docs/06-integration/inputs.md",
    );
    const e2e = r.artifacts.find((a) => a.path === "docs/06-integration/e2e-results.md");
    if (!e2e) throw new Error("全種類の規則に E2E 結果がありません");
    e2e.fields = without(
      e2e.fields,
      "E2E 結果の be の対象コミット",
      (f) => f.key === "be の対象コミット",
    );
    expect(
      r.generated?.map((g) => g.id),
      "全種類の規則の生成物",
    ).toEqual(["api-schema"]);
    delete r.generated;
    r.definitions = without(r.definitions, "API の定義", (d) => d.kind === "API");
    r.record.handoff = without(
      r.record.handoff,
      "引き渡し物の 6-1 の入力記録",
      (p) => p === "docs/06-integration/inputs.md",
    );
  },
  7: (r) => {
    const i = r.inputs?.find((x) => x.path === "docs/07-nfr/inputs.md");
    if (!i) throw new Error("全種類の規則に 7-2 の入力記録がありません");
    const removed = ["6-3 接続済み FE", "5-7 実行環境要件", "5-1 シーケンス図・データフロー"];
    for (const name of removed)
      i.required = without(i.required, `必須の入力 ${name}`, (x) => x === name);
    const nfr = r.artifacts.find((a) => a.path === "docs/07-nfr/requirements.md");
    const table = nfr?.tables?.find((t) => t.section === "非機能要件");
    if (!table?.kindsOrPatterns?.出所)
      throw new Error("全種類の規則に、非機能要件書の出所に書ける形がありません");
    for (const form of SOURCES_OF_OMITTED_STAGE)
      table.kindsOrPatterns.出所 = without(
        table.kindsOrPatterns.出所,
        `出所に書ける形 ${form}`,
        (x) => x === form,
      );
  },
};

/**
 * 段階ごとに、種類 app で全種類の規則から差し替えるキー（gates.md の「段階 12 の完了条件」の「種類 app の完了条件」）。
 * 差し替えたキーの中身は、下の見本の判定で確かめる
 */
const REPLACED: Record<number, (keyof StageRules)[]> = {
  12: [
    "inputs",
    "previous",
    "scopes",
    "artifacts",
    "workflow",
    "release",
    "definitions",
    "coverage",
  ],
};

/** 規則から、差し替えるキーを外す */
function withoutKeys(r: StageRules, keys: (keyof StageRules)[]): Partial<StageRules> {
  const rest: Partial<StageRules> = { ...r };
  for (const k of keys) delete rest[k];
  return rest;
}

describe("app 用の規則と全種類の規則のずれ", () => {
  it("app 用の規則は、段階 6、段階 7、段階 12 だけにある", () => {
    expect(APP_RULE_STAGES).toEqual([6, 7, 12]);
    expect([...Object.keys(REMOVED), ...Object.keys(REPLACED)].map(Number)).toEqual(
      APP_RULE_STAGES,
    );
  });

  it.each(Object.keys(REMOVED).map(Number))(
    "段階 %i: 全種類の規則から、決めた検査だけを外したものと同じ",
    (stage) => {
      const full = readRules(RULES_DIR, stage);
      REMOVED[stage]?.(full);
      expect(readRules(APP_RULES_DIR, stage)).toEqual(full);
    },
  );

  it.each(Object.keys(REPLACED).map(Number))(
    "段階 %i: 差し替えるキーのほかは、全種類の規則と同じ",
    (stage) => {
      const keys = REPLACED[stage] ?? [];
      const full = readRules(RULES_DIR, stage);
      const app = readRules(APP_RULES_DIR, stage);
      expect(withoutKeys(app, keys)).toEqual(withoutKeys(full, keys));
      // 差し替えるキーは、全種類の規則と違う（同じなら差し替えるキーから外す）
      for (const k of keys) expect(app[k], `キー ${k}`).not.toEqual(full[k]);
    },
  );

  it("段階 12: app 用の規則は、段階 7 の判定と段階 3〜11 の合格を前の段階にし、デプロイの workflow を読まない", () => {
    const app = readRules(APP_RULES_DIR, 12);
    expect(app.previous).toMatchObject({
      record: { stage: 7 },
      passing: [3, 4, 5, 6, 7, 8, 9, 10, 11],
      pinned: { file: "docs/07-nfr/inputs.md", rows: [{ input: "1-6 制約一覧", stages: [1, 2] }] },
    });
    expect(app.inputs?.map((i) => i.subitem)).toEqual(["3-2", "7-2"]);
    // 3-2 の必須の入力は、段階 3 の規則と同じ並び
    expect(app.inputs?.[0]?.required).toEqual(readRules(RULES_DIR, 3).inputs?.[0]?.required);
    expect(app.workflow).toBeUndefined();
    expect(app.release).toMatchObject({ commit: "ビルドしたコミット", same: [] });
    expect(app.release?.runUrl).toBeUndefined();
    expect(app.release?.inputs).toBeUndefined();
  });
});

describe("アプリのリポジトリの形の見本", () => {
  let remotes: Remotes;
  let restore: () => void;
  let appRules: string;
  beforeAll(() => {
    remotes = createRemotes();
    restore = useRemotes(remotes);
    appRules = appRulesDir();
  });
  afterEach(cleanup);
  afterAll(() => {
    restore();
    removeRemotes();
    rmSync(appRules, { recursive: true, force: true });
  });

  /** 段階 6: fe の合格例から、6-1 の入力記録、API の型、be の対象コミット、それらを指す行を外し、引き渡し物を段階 6 の文書の「アプリのリポジトリでの読み替え」の表にする */
  function app6(): string {
    const root = productRoot("todo-fe-pass", remotes);
    const E2E = "docs/06-integration/e2e-results.md";
    rmSync(join(root, "docs/06-integration/inputs.md"));
    rmSync(join(root, "src/api/schema.d.ts"));
    edit(root, E2E, /- （入力）5-4 実装済みコード.*\n/, "");
    edit(root, E2E, /- be の対象コミット: .*\n/, "");
    edit(root, "gates/gate-6.md", /\| 入力記録 \| `docs\/06-integration\/inputs.md` \|.*\n/, "");
    edit(root, "gates/gate-6.md", /\| 入力記録（段階 6） \|.*\n/, "");
    edit(
      root,
      "gates/gate-6.md",
      /\| ローカルで動く FE \+ BE.*\n/,
      "| 画面の中の保存で動く FE（アプリのリポジトリの実装済みコード） | `.` | 段階 12 |\n",
    );
    edit(
      root,
      "gates/gate-6.md",
      /(\| E2E 結果 \| `docs\/06-integration\/e2e-results.md` \|) 10-2.*\n/,
      "$1 なし（段階 10 を省略する） |\n",
    );
    return root;
  }

  /**
   * 段階 7: infra の合格例から、段階 5・6 の成果物の入力の行と、それを指す参照元の行と出所を外し、
   * 引き渡し物を段階 7 の文書の「アプリのリポジトリでの読み替え」の表にする
   */
  const NFR = "docs/07-nfr/requirements.md";
  function app7(): string {
    const root = productRoot("todo-infra-pass", remotes);
    for (const name of ["6-3 接続済み FE", "5-7 実行環境要件", "5-1 シーケンス図・データフロー"]) {
      edit(root, "docs/07-nfr/inputs.md", new RegExp(`\\| ${name} \\|.*\\n`), "");
    }
    for (const form of SOURCES_OF_OMITTED_STAGE) {
      edit(root, NFR, `- ${form}\n`, "");
      // 出所では、ほかの出所の後に「、」で並んでいる
      edit(root, NFR, new RegExp(`、${form}`, "g"), "");
    }
    edit(
      root,
      "gates/gate-7.md",
      /\| 非機能要件書 \| `docs\/07-nfr\/requirements.md` \|.*\n/,
      "| 非機能要件書 | `docs/07-nfr/requirements.md` | 段階 12 |\n",
    );
    edit(
      root,
      "gates/gate-7.md",
      /\| 入力記録（段階 7。.*\n/,
      "| 入力記録（段階 7。固定した spec のコミット） | `docs/07-nfr/inputs.md` | 段階 12 |\n",
    );
    return root;
  }

  it("段階 6: app 用の規則で合格し、全種類の規則で不合格", () => {
    const root = app6();
    const app = gate(root, 6, true, appRules).result;
    expect(errorCodes(app)).toEqual([]);
    expect(app).toMatchObject({ passed: true, decision: "Go" });
    const full = gate(root, 6, true).result;
    expect(full.passed).toBe(false);
    // 6-1 の入力記録が無い、be の対象コミットが無い、Go と機械チェックの不合格の食い違い、引き渡し物に 6-1 の入力記録が無い
    expect(errorCodes(full)).toEqual([
      "file.missing",
      "field.missing",
      "record.decision.inconsistent",
      "record.handoff.missing",
    ]);
  });

  it("段階 7: app 用の規則で合格し、全種類の規則で不合格", () => {
    const root = app7();
    const app = gate(root, 7, true, appRules).result;
    expect(errorCodes(app)).toEqual([]);
    expect(app).toMatchObject({ passed: true, decision: "Go" });
    const full = gate(root, 7, true).result;
    expect(full.passed).toBe(false);
    // 6-3、5-7、5-1 の必須の入力が無い、Go と機械チェックの不合格の食い違い
    expect(errorCodes(full)).toEqual([
      "inputs.required.missing",
      "inputs.required.missing",
      "inputs.required.missing",
      "record.decision.inconsistent",
    ]);
  });

  it("段階 7: 段階 5 の成果物だけを出所にした要件の行は、app 用の規則で不合格", () => {
    const root = app7();
    edit(
      root,
      NFR,
      /(\| NFR-11 \|.*\n)/,
      "$1| NFR-12 | BE は、設定値を環境変数で受け取ること。 | （入力）5-7 実行環境要件 |\n",
    );
    const app = gate(root, 7, true, appRules).result;
    expect(app.passed).toBe(false);
    // 出所に書ける形が無い、Go と機械チェックの不合格の食い違い
    expect(errorCodes(app)).toEqual(["table.cell.kind", "record.decision.inconsistent"]);
  });

  const PLAN = "docs/12-release/plan.md";
  const RECORD = "docs/12-release/release-record.md";
  const TARGET = "0123456789abcdef0123456789abcdef01234567";
  /** アプリのリポジトリのリリース計画（範囲は spec の見本の MVP のストーリー） */
  const appPlan = `# リリース計画: TODO アプリ

## 参照元

- \`docs/07-nfr/inputs.md\`
- \`docs/03-ui/inputs.md\`
- （入力）2-4 MVP スライス

## 範囲

| 項目 | 値 | 出所 |
|---|---|---|
| ストーリー | US-1、US-2、US-3 | （入力）2-4 MVP スライス |

## 日程

| 項目 | 予定 | 出所 |
|---|---|---|
| リリース日 | 2026-12-28 | 所有者 example-owner（2026-12-28） |

## 手順

| 順 | 操作 | 行う人 | 方法 |
|---|---|---|---|
| 1 | ビルド | 所有者 | 判定の PR のマージの後の main で、\`npm run package\` を実行する |
| 2 | 起動 | 所有者 | できた実行ファイルを起動し、画面が出ることを確かめる |
| 3 | 記録 | Claude | 12-3（所有者が、確かめた結果を、起動の引数で渡す） |

## 告知

なし（利用者は所有者 1 人のため）

## 判定基準

| 基準 | 出所 | 確かめる人 |
|---|---|---|
| 段階 1〜11 の判定が、承認か省略 | gates.md の段階 12 の完了条件 | gate-checker |
| 計画に未決定が無い | gates.md の段階 12 の完了条件 | gate-checker |
| 範囲が MVP のストーリーを網羅 | gates.md の段階 12 の完了条件 | gate-checker |
`;
  const appRecord = (commit: string, result = "合格") => `# リリース記録: TODO アプリ

## 参照元

- \`docs/12-release/plan.md\`
- \`gates/gate-12.md\`

## 実施

| 項目 | 値 |
|---|---|
| ビルドしたコミット | ${commit} |
| 確かめた日 | 2026-12-28 |
| 確かめた人 | example-owner |
| 結果 | ${result} |

## 実施の履歴

| ビルドしたコミット | 確かめた日 | 確かめた人 | 結果 |
|---|---|---|---|
| ${commit} | 2026-12-28 | example-owner | ${result} |
`;

  /**
   * 段階 12: 段階 7 の見本に、段階 3・6 の見本の成果物と判定記録を足し、段階 4・5・8〜11 を省略の判定記録にして、
   * 段階 8〜11 の成果物とインフラのファイルを外し、計画をアプリ用のテンプレートの形にする
   */
  function app12(): string {
    const root = app7();
    const fe = app6();
    for (const p of [
      "docs/03-ui",
      "docs/06-integration",
      "gates/gate-3.md",
      "gates/gate-6.md",
      "src",
    ])
      cpSync(join(fe, p), join(root, p), { recursive: true });
    for (const p of [
      "docs/08-infra",
      "docs/09-observability",
      "docs/10-system-test",
      "docs/11-security-cost",
      ".github",
      ".trivyignore.yaml",
      "bootstrap",
      "controls",
      "envs",
      "modules",
      "observability",
    ])
      rmSync(join(root, p), { recursive: true, force: true });
    for (const stage of [4, 5, 8, 9, 10, 11])
      write(root, `gates/gate-${stage}.md`, omittedRecord(stage));
    write(root, PLAN, appPlan);
    return root;
  }

  /** 製品のリポジトリをコミットし、判定記録の「対象」をそのコミットにする（ビルドしたコミット） */
  function commitBuild(root: string): string {
    const commit = commitAll(root, "GATE-12");
    for (const f of readdirSync(join(root, "gates")).filter((x) => x.endsWith(".md"))) {
      const path = `gates/${f}`;
      write(root, path, read(root, path).replaceAll(TARGET, commit));
    }
    return commit;
  }

  const sub = (root: string, subitem: string) =>
    runGate({ stage: 12, root, rulesDir: appRules, subitem, write: false }).result;

  // 段階 3〜11 の検査（previous）を含み、ほかの試験と並ぶと時間がかかりうる
  it("段階 12: app 用の規則で合格し、全種類の規則で不合格", { timeout: 120_000 }, () => {
    const root = app12();
    const app = gate(root, 12, true, appRules).result;
    expect(errorCodes(app)).toEqual([]);
    expect(app).toMatchObject({ passed: true, decision: "Go" });
    const full = gate(root, 12, true).result;
    expect(full.passed).toBe(false);
    // 段階 11 の判定が省略、10-1 の入力記録が無い、計画の節と範囲と手順が全種類の形でない
    expect(errorCodes(full)).toEqual(
      expect.arrayContaining([
        "previous.record.decision",
        "file.missing",
        "section.missing",
        "record.decision.inconsistent",
      ]),
    );
  });

  it("段階 12: リリース記録を足すと、12-3 が合格する", { timeout: 120_000 }, () => {
    const root = app12();
    const commit = commitBuild(root);
    write(root, RECORD, appRecord(commit));
    const r = sub(root, "12-3");
    expect(errorCodes(r)).toEqual([]);
    expect(r.passed).toBe(true);
    const ids = r.checks.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining(["artifact:release-record", "release:release-commit"]),
    );
    expect(r.checks.find((c) => c.id === "release:release-commit")?.status).toBe("pass");
  });

  it("段階 12: 結果が不合格のリリース記録は、警告だけで 12-3 が合格する", {
    timeout: 120_000,
  }, () => {
    const root = app12();
    const commit = commitBuild(root);
    write(root, RECORD, appRecord(commit, "不合格"));
    const r = sub(root, "12-3");
    expect(errorCodes(r)).toEqual([]);
    const warnings = r.checks.flatMap((c) =>
      c.findings.filter((f) => f.severity === "warning").map((f) => f.code),
    );
    expect(warnings).toContain("table.cell.warning");
  });

  it("段階 12: ビルドしたコミットに GATE-12 の承認が無い記録は、12-3 が不合格", {
    timeout: 120_000,
  }, () => {
    const root = app12();
    edit(root, "gates/gate-12.md", "- 判定: Go", "- 判定: 保留");
    const pending = commitAll(root, "GATE-12 保留");
    edit(root, "gates/gate-12.md", "- 判定: 保留", "- 判定: Go");
    commitBuild(root);
    write(root, RECORD, appRecord(pending));
    const r = sub(root, "12-3");
    expect(r.passed).toBe(false);
    expect(errorCodes(r)).toEqual(["release.record.decision"]);
  });

  it("段階 12: 計画の範囲に MVP のストーリーが欠けると、判定が不合格", { timeout: 120_000 }, () => {
    const root = app12();
    edit(root, PLAN, "US-1、US-2、US-3", "US-1、US-2");
    const r = gate(root, 12, true, appRules).result;
    expect(r.passed).toBe(false);
    expect(errorCodes(r)).toEqual(["id.coverage", "record.decision.inconsistent"]);
  });

  it("段階 12: 計画に「未決定」が残ると、判定が不合格", { timeout: 120_000 }, () => {
    const root = app12();
    edit(root, PLAN, "| リリース日 | 2026-12-28 |", "| リリース日 | 未決定 |");
    const r = gate(root, 12, true, appRules).result;
    expect(r.passed).toBe(false);
    expect(errorCodes(r)).toEqual(["table.cell.gate", "record.decision.inconsistent"]);
  });

  it("段階 12: 段階 7 の判定記録が無いと、判定が不合格", { timeout: 120_000 }, () => {
    const root = app12();
    rmSync(join(root, "gates/gate-7.md"));
    const r = gate(root, 12, true, appRules).result;
    expect(r.passed).toBe(false);
    expect(errorCodes(r)).toContain("previous.record.missing");
  });
});
