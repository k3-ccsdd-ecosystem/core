// 段階 6（GATE-6 結合完了）の完了条件（docs/reference/process/gates.md の「段階 6 の完了条件」）。段階 3 と段階 6 の入力記録の固定先を使う。

import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runGate } from "../src/run.ts";
import { cleanup, edit, errorCodes, gate, omittedRecord, RULES_DIR } from "./helpers.ts";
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
const E2E = "docs/06-integration/e2e-results.md";
const INPUTS6 = "docs/06-integration/inputs.md";
const SCHEMA = "src/api/schema.d.ts";

describe("段階 6 の合格例（todo-fe-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(fe(), 6, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids).toEqual({
      E2E: ["E2E-1", "E2E-2", "E2E-3", "E2E-4", "E2E-5"],
      DRQ: ["DRQ-1", "DRQ-2", "DRQ-3", "DRQ-4"],
    });
  });

  it("段階 3 と段階 6 の入力記録をどちらも検査する", () => {
    const ids = gate(fe(), 6).result.checks.map((c) => c.id);
    expect(ids.slice(0, 4)).toEqual([
      "inputs:3-2",
      "inputs:6-1",
      "generated:api-schema",
      "artifact:e2e-results",
    ]);
  });
});

describe("段階 6 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "MVP の受け入れ条件に E2E が無い",
      (r) => edit(r, E2E, /\| E2E-5 \|.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "受け入れ条件の列に受け入れ条件が無い",
      (r) => edit(r, E2E, "| E2E-5 | US-3-AC1 |", "| E2E-5 | US-3 |"),
      ["table.cell.kind", "id.coverage"],
    ],
    [
      "結果が許されない値",
      (r) =>
        edit(
          r,
          E2E,
          "| E2E-5 | US-3-AC1 | SCR-2 | 合格 |",
          "| E2E-5 | US-3-AC1 | SCR-2 | 未実行 |",
        ),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "fe と be の対象コミットが 40 桁でない",
      (r) => {
        edit(
          r,
          E2E,
          "- fe の対象コミット: 0123456789abcdef0123456789abcdef01234567",
          "- fe の対象コミット: HEAD",
        );
        edit(r, E2E, /- be の対象コミット: .*/, "- be の対象コミット: main");
      },
      ["field.invalid", "field.invalid"],
    ],
    ["E2E の ID の重複", (r) => edit(r, E2E, "| E2E-5 |", "| E2E-4 |"), ["id.duplicate"]],
    [
      "段階 6 の必須の入力が無い",
      (r) => edit(r, INPUTS6, /\| 5-6 ローカル実行手順 \|.*\n/, ""),
      // 参照元の（入力）5-6 ローカル実行手順も、入力記録に無くなる
      ["inputs.required.missing", "source.input.unknown"],
    ],
    [
      "参照する API が固定先に無い",
      (r) =>
        edit(r, INPUTS6, "| API-1, API-2, API-3, API-4 |", "| API-1, API-2, API-3, API-4, API-9 |"),
      ["inputs.ids.unresolved", "id.unresolved"],
    ],
    [
      "5-4 実装済みコードの判定記録が GATE-4（引き渡し物にリポジトリ全体が無い）",
      (r) =>
        edit(
          r,
          INPUTS6,
          `| \`.\` | ${remotes.be} | GATE-5 |`,
          `| \`.\` | ${remotes.be} | GATE-4 |`,
        ),
      ["inputs.record.handoff"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    const { result } = gate(root, 6);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("E2E の不合格は、判定では不合格、小項目 6-4 では合格", () => {
    const root = fe();
    edit(root, E2E, "| E2E-5 | US-3-AC1 | SCR-2 | 合格 |", "| E2E-5 | US-3-AC1 | SCR-2 | 不合格 |");
    expect(errorCodes(gate(root, 6).result)).toEqual(["table.cell.gate"]);
    const s = runGate({ stage: 6, root, rulesDir: RULES_DIR, subitem: "6-4", write: false }).result;
    expect(s.passed).toBe(true);
  });

  it("MVP に含まないストーリーの受け入れ条件には E2E が要らない", () => {
    const commit = variantCommit(remotes, REPOS.spec, {
      "docs/02-ux/mvp.md": (t) =>
        t.replace("| US-3 | Should | 含む |", "| US-3 | Could | 含まない |"),
    });
    const root = fe();
    edit(root, "docs/03-ui/inputs.md", new RegExp(remotes.spec, "g"), commit);
    edit(root, E2E, /\| E2E-5 \|.*\n/, "");
    expect(errorCodes(gate(root, 6).result)).toEqual([]);
  });

  describe("E2E の be が固定先（L318）", () => {
    const other = "5555555555555555555555555555555555555555";

    it("E2E 結果の be の対象コミットが 6-1 の固定先と違えば、判定でも小項目 6-4 でも不合格", () => {
      const root = fe();
      edit(root, E2E, /- be の対象コミット: .*/, `- be の対象コミット: ${other}`);
      const { result } = gate(root, 6);
      expect(errorCodes(result)).toEqual(["field.input"]);
      const found = result.checks.flatMap((c) => c.findings).find((f) => f.code === "field.input");
      expect(found?.message).toContain("5-4 実装済みコード");
      const s = runGate({ stage: 6, root, rulesDir: RULES_DIR, subitem: "6-4", write: false });
      expect(errorCodes(s.result)).toEqual(["field.input"]);
    });

    it("6-1 で固定先を更新した後に、E2E を同じ be のコミットでやり直すと合格", () => {
      const commit = variantCommit(remotes, REPOS.be, {
        "docs/05-backend/local-run.md": (t) => `${t}\n- 追記\n`,
      });
      const root = fe();
      edit(root, INPUTS6, new RegExp(remotes.be, "g"), commit);
      edit(root, SCHEMA, remotes.be, commit);
      expect(errorCodes(gate(root, 6).result)).toEqual(["field.input"]);
      edit(root, E2E, /- be の対象コミット: .*/, `- be の対象コミット: ${commit}`);
      expect(errorCodes(gate(root, 6).result)).toEqual([]);
    });
  });

  describe("API の型の生成元が固定先（L313。判定でだけ）", () => {
    it.each([
      [
        "コミットが違う",
        (r: string) => edit(r, SCHEMA, remotes.be, "5555555555555555555555555555555555555555"),
        ["generated.source.mismatch"],
      ],
      [
        "リポジトリが違う",
        (r: string) => edit(r, SCHEMA, "example-org/todo-be", "example-org/other-be"),
        ["generated.source.mismatch"],
      ],
      [
        "パスが違う",
        (r: string) => edit(r, SCHEMA, "docs/04-api/openapi.yaml", "openapi.yaml"),
        ["generated.source.mismatch"],
      ],
      [
        "生成元の行が無い",
        (r: string) => edit(r, SCHEMA, / \* 生成元: .*\n/, ""),
        ["generated.source.missing"],
      ],
      ["生成物が無い", (r: string) => rmSync(join(r, SCHEMA)), ["generated.missing"]],
    ])("%s: 判定では不合格、小項目 6-4 では検査しない", (_name, mutate, expected) => {
      const root = fe();
      mutate(root);
      expect(errorCodes(gate(root, 6).result)).toEqual(expected);
      const s = runGate({ stage: 6, root, rulesDir: RULES_DIR, subitem: "6-4", write: false });
      expect(s.result.passed).toBe(true);
      expect(s.result.checks.map((c) => c.id)).not.toContain("generated:api-schema");
    });

    it("生成元が 6-1 の入力記録の 4-5 の行と同じなら合格", () => {
      const { result } = gate(fe(), 6);
      const c = result.checks.find((x) => x.id === "generated:api-schema");
      expect(c).toMatchObject({ status: "pass", findings: [] });
    });
  });

  it("全種類の規則では、6-1 の固定先の GATE-4・GATE-5 が省略の判定記録なら不合格（省略を Go と読まない。L475）", () => {
    const commit = variantCommit(remotes, REPOS.be, {
      "gates/gate-4.md": () => omittedRecord(4),
      "gates/gate-5.md": () => omittedRecord(5),
    });
    const root = fe();
    edit(root, INPUTS6, new RegExp(remotes.be, "g"), commit);
    edit(root, SCHEMA, remotes.be, commit);
    edit(root, E2E, /- be の対象コミット: .*/, `- be の対象コミット: ${commit}`);
    const { result } = gate(root, 6);
    expect(result.passed).toBe(false);
    const c = result.checks.find((x) => x.id === "inputs:6-1");
    // 4-5・5-4・5-6 の行ごとに、判定記録の判定が Go でも条件付き Go でもなく、引き渡し物にパスが無い
    expect(c?.findings.map((f) => f.code)).toEqual([
      "inputs.record.decision",
      "inputs.record.handoff",
      "inputs.record.decision",
      "inputs.record.handoff",
      "inputs.record.decision",
      "inputs.record.handoff",
    ]);
  });

  it("段階 3 の入力記録が無ければ、受け入れ条件を解決できない", () => {
    const root = fe();
    rmSync(join(root, "docs/03-ui/inputs.md"));
    const { result } = gate(root, 6);
    const c = result.checks.find((x) => x.id === "inputs:3-2");
    expect(c?.findings.map((f) => f.code)).toEqual(["file.missing"]);
    expect(errorCodes(result)).toContain("id.unresolved");
    expect(errorCodes(result)).toContain("scope.unresolved");
  });
});
