// 段階 12（GATE-12 リリース判定）の完了条件（docs/reference/process/gates.md の「段階 12 の完了条件」）。

import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runPrCheck } from "../src/pr-check.ts";
import { afterGatePaths, loadRules, runGate } from "../src/run.ts";
import type { StageRules } from "../src/types.ts";
import { cleanup, edit, errorCodes, gate, RULES_DIR, read, tempDir, write } from "./helpers.ts";
import {
  commitAll,
  createRemotes,
  gitIn,
  productRoot,
  type Remotes,
  remoteDir,
  removeRemotes,
  useRemotes,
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

const infra = () => productRoot("todo-infra-pass", remotes);
const PLAN = "docs/12-release/plan.md";
const RECORD = "docs/12-release/release-record.md";
const INPUTS = "docs/07-nfr/inputs.md";
const WORKFLOW = ".github/workflows/deploy.yml";
const TARGET = "0123456789abcdef0123456789abcdef01234567";
const sub = (root: string, subitem: string) =>
  runGate({ stage: 12, root, rulesDir: RULES_DIR, subitem, write: false }).result;
const checkOf = (root: string, id: string) => {
  const c = gate(root, 12).result.checks.find((x) => x.id === id);
  if (!c) throw new Error(`検査 ${id} がありません`);
  return c;
};
const codesOf = (root: string, id: string) =>
  checkOf(root, id)
    .findings.filter((f) => f.severity === "error")
    .map((f) => f.code);

/** 作業ツリーの Markdown のすべてで、文字列を置き換える（固定先のコミットを差し替える） */
function replaceEverywhere(root: string, from: string, to: string): void {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" });
  for (const f of files.filter((x) => x.endsWith(".md") && !x.startsWith(".git"))) {
    const text = read(root, f);
    if (text.includes(from)) write(root, f, text.replaceAll(from, to));
  }
}

/** 製品のリポジトリをコミットし、判定記録の「対象」をそのコミットにする（実施のコミット） */
function commitRelease(root: string): string {
  const commit = commitAll(root, "GATE-12");
  for (const f of readdirSync(join(root, "gates")).filter((x) => x.endsWith(".md"))) {
    const path = `gates/${f}`;
    write(root, path, read(root, path).replaceAll(TARGET, commit));
  }
  return commit;
}

const releaseRecord = (commit: string, over: Partial<Record<string, string>> = {}) => {
  const v = {
    url: "https://github.com/example-org/todo-infra/actions/runs/201",
    env: "prod",
    fe: remotes.fe6,
    be: remotes.be,
    result: "合格",
    rollback: "なし",
    ...over,
  };
  return `# リリース記録: TODO アプリ

## 参照元

- \`docs/12-release/plan.md\`
- \`docs/08-infra/environments.md\`
- \`gates/gate-12.md\`

## 実施

| 項目 | 値 |
|---|---|
| 実行の URL | ${v.url} |
| 試行 | 1 |
| 環境 | ${v.env} |
| infra のコミット | ${commit} |
| fe のコミット | ${v.fe} |
| be のコミット | ${v.be} |
| 開始日時 | 2026-12-20T01:00:00Z |
| 承認した人 | example-owner |
| 結果 | ${v.result} |
| ロールバック | ${v.rollback} |

## 疎通

| 確認 | URL | 応答 | 結果 |
|---|---|---|---|
| ヘルスチェック | https://app.example.com/healthz | 200 | 合格 |
| 代表画面 | https://app.example.com/ | 200 と HTML | 合格 |
| 代表 API | https://app.example.com/api/tasks | 401 | 合格 |

## 実施の履歴

| 種類 | 実行の URL | 試行 | fe | be | 開始日時 | 承認した人 | 結果 |
|---|---|---|---|---|---|---|---|
| リリース | https://github.com/example-org/todo-infra/actions/runs/201 | 1 | ${remotes.fe6} | ${remotes.be} | 2026-12-20T01:00:00Z | example-owner | ${v.result} |
| ロールバック | https://github.com/example-org/todo-infra/actions/runs/102 | 2 | ${remotes.fe6} | ${remotes.be} | 2026-12-20T03:00:00Z | example-owner | 合格 |

## 不具合

なし（実施とロールバックの結果が合格）
`;
};

/** 実施のコミットを作り、リリース記録を書いた作業ツリー */
function released(over: Partial<Record<string, string>> = {}): { root: string; commit: string } {
  const root = infra();
  const commit = commitRelease(root);
  write(root, RECORD, releaseRecord(commit, over));
  return { root, commit };
}

describe("段階 12 の合格例（todo-infra-pass）", () => {
  // 段階 7〜11 の検査（previous）と判定記録の書き出しを含み、ほかの試験と並ぶと 30 秒を超えうる
  it("成果物と判定記録が完了条件を満たす", { timeout: 120_000 }, () => {
    const { result } = gate(infra(), 12, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
  });

  it("前の段階、入力記録、計画、workflow の整合、リリース記録の順に並べ、ID の対応の検査を行う", () => {
    const ids = gate(infra(), 12).result.checks.map((c) => c.id);
    expect(ids.slice(0, 7)).toEqual([
      "previous",
      "inputs:7-2",
      "inputs:10-1",
      "artifact:plan",
      "workflow:deploy-workflow",
      "artifact:release-record",
      "release:release-commit",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "coverage:mvp-scope",
        "coverage:release-nfr-architecture",
        "coverage:release-nfr-sli",
        "coverage:residual-threat",
      ]),
    );
  });

  it("リリース記録が無ければ、リリース記録の検査をしない（小項目 12-3 も合格）", () => {
    const root = infra();
    const r = sub(root, "12-3");
    expect(errorCodes(r)).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.checks.find((c) => c.id === "artifact:release-record")?.status).toBe("skip");
    expect(r.checks.find((c) => c.id === "release:release-commit")?.status).toBe("skip");
  });

  it("小項目 12-1 の機械チェックは、前の段階を検査しない", () => {
    const root = infra();
    edit(root, "gates/gate-11.md", "- 判定: Go", "- 判定: 保留");
    const r = sub(root, "12-1");
    expect(errorCodes(r)).toEqual([]);
    expect(r.checks.map((c) => c.id)).toEqual(
      expect.arrayContaining(["artifact:plan", "workflow:deploy-workflow"]),
    );
    expect(r.checks.map((c) => c.id)).not.toContain("previous");
  });

  // 判定の検査（前の段階の検査を含む）を 3 回行うため、合格例と同じ上限にする
  it("段階 12 で確かめる非機能要件は、8-1 の対応と 9-2 の区分の「段階 12（理由）」", {
    timeout: 120_000,
  }, () => {
    const root = infra();
    edit(root, PLAN, "| 復旧の手順で確かめる | NFR-4 | 判定者 |\n", "");
    expect(codesOf(root, "coverage:release-nfr-sli")).toEqual(["id.coverage"]);
    expect(codesOf(root, "coverage:release-nfr-architecture")).toEqual([]);
    edit(
      root,
      "docs/08-infra/architecture.md",
      "| NFR-5 | RES-3、RES-4 |",
      "| NFR-5 | 段階 12（リージョンを判定者が確かめる） |",
    );
    expect(codesOf(root, "coverage:release-nfr-architecture")).toEqual(["id.coverage"]);
  });

  it("11-8 から写した残るリスクの RES・ALT・TST を、段階 11 と同じ定義で解決する（L415）", () => {
    const root = infra();
    edit(
      root,
      PLAN,
      "| THR-2 | 受容 | 複製からの読み出し |",
      "| THR-2 | 受容 | RES-4 の複製からの読み出し（ALT-2 で検知し、TST-1 で確かめた範囲の外） |",
    );
    expect(errorCodes(sub(root, "12-1"))).toEqual([]);
    edit(root, PLAN, "RES-4 の複製", "RES-99 の複製");
    expect(errorCodes(sub(root, "12-1"))).toEqual(["id.unresolved"]);
  });

  it("告知と残るリスクは「なし（理由）」でよい", () => {
    const root = infra();
    edit(root, PLAN, /(## 告知\n\n)[\s\S]*?(?=## 判定基準)/, "$1なし（利用者は所有者だけ）\n\n");
    edit(
      root,
      "docs/11-security-cost/evaluation.md",
      /(## 残るリスク\n\n)[\s\S]*?(?=## 見直し)/,
      "$1なし（残る脅威が無い）\n\n",
    );
    edit(root, PLAN, /(## 残るリスク\n\n)[\s\S]*$/, "$1なし（残る脅威が無い）\n");
    expect(errorCodes(sub(root, "12-1"))).toEqual([]);
    expect(codesOf(root, "coverage:residual-threat")).toEqual([]);
  });

  it("前の版が更新履歴にあれば、前の版に戻すの fe と be は最新の行の旧コミット", () => {
    const root = infra();
    const old = "a".repeat(40);
    edit(
      root,
      INPUTS,
      /(\| 2026-12-01 \| 1-6、2-2 \|.*\n)/,
      `$1| 2026-12-05 | 6-3 | ${old} | ${remotes.fe6} | 修正の取り込み（#9） |\n`,
    );
    edit(root, PLAN, "| — | —（初回） | —（初回） |", `| — | ${old} | —（初回） |`);
    expect(errorCodes(sub(root, "12-1"))).toEqual([]);
  });
});

describe("段階 12 の小項目 12-1 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "範囲に be の行が無い",
      (r) => edit(r, PLAN, /\| be \| [0-9a-f]{40} .*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "範囲の fe が 7-2 の固定先と違う",
      (r) => edit(r, PLAN, /\| fe \| [0-9a-f]{40} \|/, `| fe | ${"b".repeat(40)} |`),
      ["table.cell.input"],
    ],
    [
      "範囲の環境が 8-2 の環境に無い",
      (r) => edit(r, PLAN, "| 環境 | prod |", "| 環境 | stg |"),
      ["table.cell.unknown", "table.dir.missing", "workflow.environment"],
    ],
    [
      "範囲の環境のディレクトリが無い",
      (r) => rmSync(join(r, "envs/prod"), { recursive: true }),
      ["table.dir.missing"],
    ],
    [
      "日程にリリース日の行が無い",
      (r) => edit(r, PLAN, /\| リリース日 \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "日程の予定が日付でも未決定でもない",
      (r) => edit(r, PLAN, "| リリース日 | 2026-12-20 |", "| リリース日 | 来週 |"),
      ["table.cell.invalid"],
    ],
    [
      "次の見直しが 11-8 の次の見直しと違う",
      (r) => edit(r, PLAN, "| 次の見直し | 2027-03-15 |", "| 次の見直し | 2027-04-01 |"),
      ["table.cell.mismatch"],
    ],
    [
      "手順の操作が起動・承認・疎通・記録でない",
      (r) => edit(r, PLAN, "| 5 | 記録 | Claude |", "| 5 | 報告 | Claude |"),
      ["table.cell.invalid"],
    ],
    [
      "手順の workflow が 8-7 の workflow と違う",
      (r) =>
        edit(
          r,
          PLAN,
          "| 4 | 疎通 | 所有者 | `.github/workflows/deploy.yml` |",
          "| 4 | 疎通 | 所有者 | `.github/workflows/smoke.yml` |",
        ),
      ["workflow.path", "workflow.missing"],
    ],
    ["workflow のファイルが無い", (r) => rmSync(join(r, WORKFLOW)), ["workflow.missing"]],
    ["workflow が YAML として読めない", (r) => write(r, WORKFLOW, "on: [\n"), ["workflow.parse"]],
    [
      "workflow が手動で起動できない",
      (r) => edit(r, WORKFLOW, /on:\n {2}workflow_dispatch:/, "on:\n  push:"),
      ["workflow.dispatch"],
    ],
    [
      "起動の行の入力の名前が workflow の入力と違う",
      (r) => edit(r, PLAN, "`environment=prod`", "`env=prod`"),
      ["workflow.inputs"],
    ],
    [
      "起動の行の environment が範囲の環境と違う",
      (r) => edit(r, PLAN, "`environment=prod`", "`environment=poc`"),
      ["workflow.environment"],
    ],
    [
      "承認の行が environment を持つ job と違う",
      (r) => edit(r, PLAN, /\| 3 \| 承認 \|.*\n/, ""),
      ["workflow.approvals"],
    ],
    [
      "疎通の行の job が workflow に無い",
      (r) => edit(r, PLAN, "| — | smoke |", "| — | check-smoke |"),
      ["workflow.job.missing"],
    ],
    [
      "手順に疎通の行が無い",
      (r) => edit(r, PLAN, /\| 4 \| 疎通 \|.*\n/, ""),
      ["workflow.step.missing"],
    ],
    [
      "デプロイの再実行の実行の URL が 8-8 のデプロイの実行と違う",
      (r) => edit(r, PLAN, "actions/runs/102 |", "actions/runs/103 |"),
      ["table.cell.mismatch"],
    ],
    [
      "デプロイの再実行の be が 8-8 のデプロイのコミットと違う",
      (r) =>
        edit(
          r,
          PLAN,
          /(actions\/runs\/102 \| [0-9a-f]{40} \| )[0-9a-f]{40}/,
          `$1${"c".repeat(40)}`,
        ),
      ["table.cell.mismatch"],
    ],
    [
      "前の版に戻すの fe が更新履歴の旧コミットと違う",
      (r) =>
        edit(r, PLAN, "| — | —（初回） | —（初回） |", `| — | ${"d".repeat(40)} | —（初回） |`),
      ["table.cell.history"],
    ],
    [
      "判定基準の確かめる人が gate-checker・判定者でない",
      (r) => edit(r, PLAN, "| NFR-4 | 判定者 |", "| NFR-4 | 所有者 |"),
      ["table.cell.invalid"],
    ],
    [
      "残るリスクの判断が 11-8 と違う",
      (r) => edit(r, PLAN, "| THR-2 | 受容 |", "| THR-2 | 見送り |"),
      ["table.cell.mismatch"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const result = sub(root, "12-1");
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it.each([
    ["範囲の環境が未決定", [[PLAN, "| 環境 | prod |", "| 環境 | 未決定 |"]]],
    [
      "リリース日が未決定",
      [
        [
          PLAN,
          "| リリース日 | 2026-12-20 | 所有者 example-owner（2026-12-15） |",
          "| リリース日 | 未決定 | — |",
        ],
      ],
    ],
    [
      "所有者の判定基準が未決定",
      [
        [
          PLAN,
          "| 代表画面を所有者が開いて確かめる | 所有者 example-owner（2026-12-15） |",
          "| 未決定 | — |",
        ],
      ],
    ],
  ] as const)("小項目 12-1 では合格、判定では不合格: %s", (_name, edits) => {
    const root = infra();
    for (const [file, from, to] of edits) edit(root, file, from, to);
    expect(errorCodes(sub(root, "12-1"))).toEqual([]);
    const { result } = gate(root, 12);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).length).toBeGreaterThan(0);
    expect(errorCodes(result).every((c) => c === "table.cell.gate")).toBe(true);
  });

  it("告知が未決定なら、小項目 12-1 では合格、判定では不合格", () => {
    const root = infra();
    edit(root, PLAN, /(## 告知\n\n)[\s\S]*?(?=## 判定基準)/, "$1未決定\n\n");
    expect(errorCodes(sub(root, "12-1"))).toEqual([]);
    expect(gate(root, 12).result.passed).toBe(false);
  });
});

describe("段階 12 の判定の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "前の段階: 段階 11 の判定が保留",
      (r) => edit(r, "gates/gate-11.md", "- 判定: Go", "- 判定: 保留"),
      ["previous.record.decision"],
    ],
    [
      // 全種類の規則では、省略を Go と読まない（L475）
      "前の段階: 段階 11 の判定が省略",
      (r) => edit(r, "gates/gate-11.md", "- 判定: Go", "- 判定: 省略"),
      ["previous.record.decision"],
    ],
    [
      "前の段階: 段階 9 の完了条件の検査が不合格",
      (r) => edit(r, "gates/gate-9.md", "- 判定: Go", "- 判定: 見送り"),
      // 段階 9 と、段階 9 を前の段階に持つ段階 10・11 が不合格
      ["previous.failed", "previous.failed", "previous.failed"],
    ],
    [
      "全 MVP ストーリーが範囲にない",
      (r) => edit(r, PLAN, "| US-1、US-2、US-3 |", "| US-1、US-2 |"),
      ["id.coverage"],
    ],
    [
      "残るリスクが計画にない",
      (r) => edit(r, PLAN, /\| THR-4 \| 対策 \|.*\n/, ""),
      ["id.coverage"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 12);
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it("段階 1〜6: 7-2 の固定先のコミットの判定記録の判定が承認でなければ不合格", () => {
    const root = infra();
    // fe の固定先を、GATE-6 の時点から GATE-3 の判定記録だけを保留にしたコミットにする
    // （GATE-3 は入力記録の行の判定記録に無く、段階 1〜6 の検査だけが読む）
    const fe = remoteDir(remotes, "example-org/todo-fe");
    gitIn(fe, ["checkout", "-q", "-b", "gate-3-pending", "gate-6"]);
    edit(fe, "gates/gate-3.md", "- 判定: Go", "- 判定: 保留");
    const pending = commitAll(fe, "GATE-3 保留");
    gitIn(fe, ["checkout", "-q", "main"]);
    replaceEverywhere(root, remotes.fe6, pending);
    const { result } = gate(root, 12);
    expect(errorCodes(result)).toEqual(["previous.pinned.decision"]);
    expect(result.checks.find((c) => c.id === "previous")?.findings[0]?.message).toContain(
      "gates/gate-3.md",
    );
  });

  it("段階 1〜6: 7-2 の固定先のコミットに判定記録が無ければ不合格", () => {
    const root = infra();
    // be の行で読む段階を、be のリポジトリに判定記録の無い段階にした規則
    const dir = tempDir();
    cpSync(RULES_DIR, dir, { recursive: true });
    const rules = loadRules(RULES_DIR, 12).rules;
    const pinned = rules.previous?.pinned;
    if (!pinned) throw new Error("段階 12 の規則に previous.pinned が無い");
    const rows = pinned.rows.map((r) =>
      r.input === "5-7 実行環境要件" ? { ...r, stages: [4, 7] } : r,
    );
    write(
      dir,
      "stage-12.json",
      JSON.stringify({ ...rules, previous: { ...rules.previous, pinned: { ...pinned, rows } } }),
    );
    const { result } = runGate({ stage: 12, root, rulesDir: dir, write: false });
    expect(errorCodes(result)).toEqual(["previous.pinned.missing"]);
  });

  it("段階 1〜6: 固定先を読めなければ、判定記録を確かめられないと報告する", () => {
    const root = infra();
    edit(root, INPUTS, new RegExp(remotes.spec, "g"), "e".repeat(40));
    const findings = checkOf(root, "previous").findings.map((f) => f.code);
    expect(findings).toContain("previous.pinned.unavailable");
  });
});

describe("段階 12 の判定の後のリリース記録（12-3）", () => {
  it("実施のコミットの判定と計画と入力記録に合えば合格。判定記録の対象との差に数えない", () => {
    const { root } = released();
    const r = sub(root, "12-3");
    expect(errorCodes(r)).toEqual([]);
    expect(r.checks.find((c) => c.id === "release:release-commit")?.status).toBe("pass");
    const { result } = gate(root, 12, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("判定の後に計画を変えれば、判定記録の対象との差になる", () => {
    const { root } = released();
    edit(root, PLAN, "| リリース日 | 2026-12-20 |", "| リリース日 | 2026-12-21 |");
    const codes = errorCodes(gate(root, 12, true).result);
    expect(codes).toContain("record.target.changed");
  });

  it("結果が不合格か、ロールバックがあれば警告（合否は変えない）", () => {
    const { root } = released({
      result: "不合格",
      rollback: "https://github.com/example-org/todo-infra/actions/runs/102",
    });
    write(
      root,
      RECORD,
      read(root, RECORD).replace(
        /(## 不具合\n\n)[\s\S]*$/,
        "$1| 不具合 | 原因 | Issue | 状態 |\n|---|---|---|---|\n| 実行 201 の job smoke が failure | 未決定 | — | 未決定 |\n",
      ),
    );
    const r = sub(root, "12-3");
    expect(errorCodes(r)).toEqual([]);
    const warnings = r.checks.flatMap((c) =>
      c.findings.filter((f) => f.severity === "warning").map((f) => f.code),
    );
    expect(warnings).toEqual(["table.cell.warning", "table.cell.warning"]);
  });

  const cases: [
    string,
    Partial<Record<string, string>>,
    (root: string, commit: string) => void,
    string[],
  ][] = [
    ["実施の環境が実施のコミットの計画と違う", { env: "stg" }, () => {}, ["release.mismatch"]],
    [
      "実施の fe が実施のコミットの計画と 7-2 の固定先と違う",
      { fe: "f".repeat(40) },
      () => {},
      ["release.mismatch", "release.mismatch"],
    ],
    [
      "実施の実行の URL が実施の履歴にない",
      { url: "https://github.com/example-org/todo-infra/actions/runs/299" },
      () => {},
      ["table.cell.unknown"],
    ],
    [
      "ロールバックが実施の履歴の実行の URL でない",
      { rollback: "https://github.com/example-org/todo-infra/actions/runs/300" },
      () => {},
      ["table.cell.unknown"],
    ],
    [
      "infra のコミットが HEAD の履歴にない",
      {},
      (r) => edit(r, RECORD, /(\| infra のコミット \| )[0-9a-f]{40}/, `$1${"9".repeat(40)}`),
      ["release.commit"],
    ],
    [
      "実施のコミットの判定記録の判定が保留",
      {},
      (r) => {
        edit(r, "gates/gate-12.md", "- 判定: Go", "- 判定: 保留");
        const commit = commitAll(r, "GATE-12 保留");
        edit(r, RECORD, /(\| infra のコミット \| )[0-9a-f]{40}/, `$1${commit}`);
        edit(r, "gates/gate-12.md", "- 判定: 保留", "- 判定: Go");
      },
      ["release.record.decision"],
    ],
    [
      "疎通に 8-2 の疎通の確認の行が無い",
      {},
      (r) => edit(r, RECORD, /\| 代表 API \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "不具合の原因が一時的なのに Issue がある",
      {},
      (r) =>
        edit(
          r,
          RECORD,
          /(## 不具合\n\n)[\s\S]*$/,
          "$1| 不具合 | 原因 | Issue | 状態 |\n|---|---|---|---|\n| 実行 201 の失敗 | 一時的 | https://github.com/example-org/todo-infra/issues/1 | 解消 |\n",
        ),
      ["table.cell.invalid"],
    ],
  ];

  it.each(cases)("%s", (_name, over, mutate, expected) => {
    const { root, commit } = released(over);
    mutate(root, commit);
    const result = sub(root, "12-3");
    expect(result.passed).toBe(false);
    expect(errorCodes(result).sort()).toEqual([...expected].sort());
  });

  it("リリース記録の PR（stage-12 から main）は、判定記録を変えなくても判定の後の成果物の変更にならない", {
    timeout: 120_000,
  }, () => {
    // 判定の PR のマージの後の main: 成果物のコミットを判定記録の「対象」にし、判定記録を別のコミットにする
    const root = infra();
    const docs = commitAll(root, "docs");
    for (const f of readdirSync(join(root, "gates")).filter((x) => x.endsWith(".md"))) {
      write(root, `gates/${f}`, read(root, `gates/${f}`).replaceAll(TARGET, docs));
    }
    const main = commitAll(root, "gates");
    gitIn(root, ["switch", "-q", "-c", "stage-12"]);
    write(root, RECORD, releaseRecord(main));
    commitAll(root, "docs: 12-3 リリース記録");
    const r = runPrCheck({
      root,
      rulesDir: RULES_DIR,
      base: main,
      branch: "stage-12",
      toMain: true,
    });
    expect(r.postGate).toEqual([]);
    expect(r.stages.find((s) => s.stage === 12)?.level).toBe("pass");
    expect(r.passed).toBe(true);
    // 同じ PR で計画も変えれば、計画だけが判定の後の成果物の変更になる
    edit(root, PLAN, "| リリース日 | 2026-12-20 |", "| リリース日 | 2026-12-21 |");
    commitAll(root, "plan");
    const changed = runPrCheck({
      root,
      rulesDir: RULES_DIR,
      base: main,
      branch: "stage-12",
      toMain: true,
    });
    expect(changed.postGate.map((f) => [f.code, f.file])).toEqual([["pr.rejudge.required", PLAN]]);
    expect(changed.postGate[0]?.message).not.toContain(RECORD);
  });

  it("origin が GitHub なら、実行の URL がそのリポジトリの実行の URL", () => {
    const { root } = released();
    gitIn(root, ["remote", "add", "origin", "https://github.com/example-org/todo-infra.git"]);
    expect(errorCodes(sub(root, "12-3"))).toEqual([]);
    gitIn(root, ["remote", "set-url", "origin", "git@github.com:example-org/other-infra.git"]);
    expect(errorCodes(sub(root, "12-3"))).toEqual(["release.run.repo"]);
  });
});

describe("段階 12 の規則の形", () => {
  const withRules = (change: (r: StageRules) => StageRules) => {
    const dir = tempDir();
    const loaded = loadRules(RULES_DIR, 12);
    write(dir, "ids.json", JSON.stringify(loaded.ids));
    write(dir, "stage-12.json", JSON.stringify(change(loaded.rules)));
    return dir;
  };

  it("判定の後に作る成果物は、リリース記録", () => {
    expect(afterGatePaths(loadRules(RULES_DIR, 12).rules)).toEqual([RECORD]);
  });

  it("workflow、release、previous.pinned、rowValues の新しいキー、範囲の where の形が違えば読み込みの誤り", () => {
    const dir = withRules((r) => ({
      ...r,
      previous: { ...r.previous, pinned: { file: "", rows: [], decisions: [] } },
      scopes: {
        ...r.scopes,
        "release-nfr-sli": {
          ...r.scopes?.["release-nfr-sli"],
          kind: "NFR",
          where: { column: "区分" },
        },
      },
      artifacts: r.artifacts.map((a) => ({
        ...a,
        afterGate: a.afterGate,
        tables: (a.tables ?? []).map((t) =>
          t.section === "範囲" && t.rowValues
            ? { ...t, rowValues: t.rowValues.map((v) => ({ ...v, dir: v.dir && "envs/" })) }
            : t,
        ),
      })),
      workflow: r.workflow && { ...r.workflow, columns: { ...r.workflow.columns, job: "" } },
      release: r.release && { ...r.release, same: [{ item: "環境" } as never] },
    }));
    expect(() => loadRules(dir, 12)).toThrow(
      /dir に \{value\} を含むパス[\s\S]*where に column と、equals か startsWith[\s\S]*previous\.pinned に file[\s\S]*workflow に id[\s\S]*release に id/,
    );
  });
});
