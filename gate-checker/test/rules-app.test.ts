// 種類 app にだけ配る段階 6・7 の規則（app 用の規則。docs/reference/process/gates.md の「種類 app の段階 6・7 の規則」、L474、L475）。
// app 用の規則が全種類の規則から決めた検査だけを外していること（ずれ）と、アプリのリポジトリの形の見本の判定を検査する。

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { StageRules } from "../src/types.ts";
import {
  APP_RULE_STAGES,
  APP_RULES_DIR,
  appRulesDir,
  cleanup,
  edit,
  errorCodes,
  gate,
  RULES_DIR,
} from "./helpers.ts";
import { createRemotes, productRoot, type Remotes, removeRemotes, useRemotes } from "./remotes.ts";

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

/** 段階ごとに、全種類の規則から、種類 app で外す検査（gates.md の「種類 app の段階 6・7 の規則」の表） */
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

describe("app 用の規則と全種類の規則のずれ", () => {
  it("app 用の規則は、段階 6 と段階 7 だけにある", () => {
    expect(APP_RULE_STAGES).toEqual([6, 7]);
    expect(Object.keys(REMOVED).map(Number)).toEqual(APP_RULE_STAGES);
  });

  it.each(APP_RULE_STAGES)(
    "段階 %i: 全種類の規則から、決めた検査だけを外したものと同じ",
    (stage) => {
      const full = readRules(RULES_DIR, stage);
      REMOVED[stage]?.(full);
      expect(readRules(APP_RULES_DIR, stage)).toEqual(full);
    },
  );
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
});
