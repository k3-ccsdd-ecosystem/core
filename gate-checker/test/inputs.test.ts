// 入力記録の検査、固定先の取得と更新の検知、取り出し（docs/reference/process/gates.md の「入力記録」、docs/reference/tools/gate-checker.md の「固定先の取得と取り出し」）。

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { GIT_BASE_ENV, repoUrl } from "../src/git.ts";
import { runExportInputs, runGate } from "../src/run.ts";
import { ConfigError } from "../src/types.ts";
import {
  cleanup,
  copyFixture,
  edit,
  errorCodes,
  FIXTURES_DIR,
  gate,
  RULES_DIR,
  read,
  tempDir,
  write,
} from "./helpers.ts";
import {
  advanceRemote,
  createRemotes,
  gitIn,
  productRoot,
  REPOS,
  type Remotes,
  removeRemotes,
  substitute,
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

const INPUTS = "docs/03-ui/inputs.md";
const fe = () => productRoot("todo-fe-pass", remotes);
/** 1-6 制約一覧の行を変える */
const row16 = (root: string, to: (row: string) => string) =>
  edit(root, INPUTS, /\| 1-6 制約一覧 \|.*/, (row) => to(row));
const sub = (root: string, subitem: string) =>
  runGate({ stage: 3, root, rulesDir: RULES_DIR, subitem, write: false }).result;

describe("入力記録の検査（段階 3 の 3-2）", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    [
      "必須の入力が無い",
      (r) => edit(r, INPUTS, /\| 1-6 制約一覧 \|.*\n/, ""),
      // デザイン指示書の参照元の（入力）1-6 制約一覧も入力記録に無くなる
      ["inputs.required.missing", "source.input.unknown"],
    ],
    ["表の列が空欄", (r) => row16(r, (s) => s.replace("| CST-1 |", "|  |")), ["table.cell.empty"]],
    [
      "コミットが 40 桁の 16 進数でない",
      (r) => row16(r, (s) => s.replace(remotes.spec, "abc1234")),
      // その行の判定記録 gates/gate-1.md は読めないが、判定記録の ID GATE-1 は 1-4 企画書の行の固定先で解決する
      ["inputs.commit.format"],
    ],
    [
      "同じリポジトリの行でコミットが違う",
      (r) => {
        const other = variantCommit(remotes, REPOS.spec, {
          "docs/01-planning/concept.md": (t) => `${t}\n追記\n`,
        });
        row16(r, (s) => s.replace(remotes.spec, other));
      },
      ["inputs.commit.mismatch"],
    ],
    [
      "リポジトリが「組織/リポジトリ」の形ではない",
      (r) => row16(r, (s) => s.replace(REPOS.spec, "todo-spec")),
      ["inputs.repo.format"],
    ],
    [
      "パスがそのコミットに無い",
      (r) => row16(r, (s) => s.replace("constraints.md", "constraint.md")),
      // 参照する ID の CST-1 は、固定先の .feature と MVP スライスで参照されているため解決する
      ["inputs.path.missing", "inputs.record.handoff"],
    ],
    [
      "パスがリポジトリの外を指す",
      (r) => row16(r, (s) => s.replace("`docs/01-planning/constraints.md`", "`../secret.md`")),
      ["inputs.path.format"],
    ],
    [
      "パスが git の pathspec の記法",
      (r) => row16(r, (s) => s.replace("`docs/01-planning/constraints.md`", "`:(exclude)docs`")),
      ["inputs.path.format"],
    ],
    [
      "判定記録がそのコミットに無い",
      (r) => row16(r, (s) => s.replace("| GATE-1 |", "| GATE-3 |")),
      // 判定記録の ID GATE-3 も固定先に無い
      ["inputs.record.missing", "id.unresolved"],
    ],
    [
      "判定記録が GATE-<n> の形ではない",
      (r) => row16(r, (s) => s.replace("| GATE-1 |", "| 段階 1 の判定 |")),
      ["inputs.record.format"],
    ],
    [
      "判定記録の「引き渡し物」にパスが無い",
      (r) =>
        edit(
          r,
          INPUTS,
          `| \`docs/02-ux/mvp.md\` | ${remotes.spec} | GATE-2 |`,
          `| \`docs/02-ux/mvp.md\` | ${remotes.spec} | GATE-1 |`,
        ),
      ["inputs.record.handoff"],
    ],
    [
      "参照する ID が固定先に無い",
      (r) => row16(r, (s) => s.replace("| CST-1 |", "| CST-1, CST-9 |")),
      ["inputs.ids.unresolved", "id.unresolved"],
    ],
    [
      "参照する ID がこのリポジトリの定義（固定先の定義ではない）",
      (r) => row16(r, (s) => s.replace("| CST-1 |", "| CST-1, DRQ-1 |")),
      ["inputs.ids.unresolved"],
    ],
    [
      "記入欄が残っている",
      (r) => row16(r, (s) => s.replace("| CST-1 |", "| {{この段階で使う ID}} |")),
      ["placeholder.remaining"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = fe();
    mutate(root);
    const { result } = gate(root, 3);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("更新履歴の旧コミットの「追加」（更新で増えた入力）と、理由の PR の URL を受け取る（L209）", () => {
    const root = fe();
    edit(
      root,
      INPUTS,
      /(\| 初回 \|\n)/,
      `$1| 2026-12-08 | 1-4、2-1 | 追加 | ${remotes.spec} | core への追従の後の再判定 https://github.com/k3-ccsdd-ecosystem/todo-spec/pull/10 |\n`,
    );
    expect(read(root, INPUTS)).toContain("| 追加 |");
    const { result } = gate(root, 3);
    expect(errorCodes(result)).toEqual([]);
  });

  it("手元に無いコミットを取得できなければ、理由を書いて不合格", () => {
    // 取得元に無いリポジトリの、手元に無いコミット
    const other = variantCommit(remotes, REPOS.spec, {
      "docs/01-planning/constraints.md": (t) => `${t}\n追記\n`,
    });
    const root = fe();
    row16(root, (s) =>
      s.replace(REPOS.spec, "example-org/todo-missing").replace(remotes.spec, other),
    );
    const { result } = gate(root, 3);
    // 判定記録の ID GATE-1 は、1-4 企画書の行の固定先で解決する
    expect(errorCodes(result)).toEqual(["inputs.fetch.failed"]);
    const f = result.checks
      .flatMap((c) => c.findings)
      .find((x) => x.code === "inputs.fetch.failed");
    expect(f?.message).toMatch(
      /example-org\/todo-missing のコミット [0-9a-f]{7} を取得できません（.+）/,
    );
  });

  it("固定先のコミットが手元にあれば取得しない（リポジトリ名とは照合しない）", () => {
    const root = fe();
    row16(root, (s) => s.replace(REPOS.spec, "example-org/todo-missing"));
    const { result } = gate(root, 3);
    expect(result.passed).toBe(true);
    // main を取得できないことだけを警告する
    expect(result.checks.flatMap((c) => c.findings.map((f) => f.code))).toEqual([
      "inputs.main.unavailable",
    ]);
  });

  it("参照する ID は、固定先の文書で参照されているだけの ID（PER-1）でも解決する", () => {
    const root = fe();
    row16(root, (s) => s.replace("| CST-1 |", "| CST-1, PER-1 |"));
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
  });

  it("判定が Go・条件付き Go でない判定記録を固定した", () => {
    const pending = variantCommit(remotes, REPOS.spec, {
      "gates/gate-2.md": (t) => t.replace("- 判定: 条件付き Go", "- 判定: 保留"),
    });
    const root = fe();
    edit(root, INPUTS, new RegExp(remotes.spec, "g"), pending);
    // GATE-2 を判定記録にした 2-2、2-3、2-4、2-1 の行
    expect(errorCodes(gate(root, 3).result)).toEqual(Array(4).fill("inputs.record.decision"));
  });

  it("入力記録が無い", () => {
    const root = fe();
    rmSync(join(root, INPUTS));
    const { result } = gate(root, 3);
    const c = result.checks.find((x) => x.id === "inputs:3-2");
    expect(c?.findings.map((f) => f.code)).toEqual(["file.missing"]);
    // 固定先の定義が無いため、範囲も ID も決められない
    expect(errorCodes(result)).toContain("scope.unresolved");
    expect(errorCodes(result)).toContain("id.unresolved");
  });
});

describe("固定先の取得", () => {
  it("取得元の URL は既定で https://github.com/<組織>/<リポジトリ>.git", () => {
    const prev = process.env[GIT_BASE_ENV];
    delete process.env[GIT_BASE_ENV];
    try {
      expect(repoUrl(REPOS.spec)).toBe("https://github.com/example-org/todo-spec.git");
      process.env[GIT_BASE_ENV] = "file:///tmp/remotes";
      expect(repoUrl(REPOS.spec)).toBe("file:///tmp/remotes/example-org/todo-spec.git");
    } finally {
      process.env[GIT_BASE_ENV] = prev;
    }
  });

  it("固定する参照先の表が空なら、必須の入力が無く、範囲と ID を決められない", () => {
    const root = fe();
    edit(root, INPUTS, /(\|---\|---\|---\|---\|---\|---\|\n)(\|.*\n)+/, "$1");
    const { result } = gate(root, 3);
    const c = result.checks.find((x) => x.id === "inputs:3-2");
    expect(c?.findings.map((f) => f.code)).toEqual([
      "table.rows.min",
      ...Array(6).fill("inputs.required.missing"),
    ]);
    expect(errorCodes(result)).toContain("scope.unresolved");
  });

  it("手元に無い固定先のコミットを取得して読む", () => {
    const root = productRoot("todo-fe-pass", remotes, false);
    expect(() => gitIn(root, ["cat-file", "-e", `${remotes.spec}^{commit}`])).toThrow();
    expect(errorCodes(gate(root, 3).result)).toEqual([]);
    expect(gitIn(root, ["cat-file", "-t", remotes.spec])).toBe("commit");
    // 作業ツリーには書き出さない
    expect(existsSync(join(root, "docs/02-ux"))).toBe(false);
  });

  it("対象が git の作業ツリーでなければ、固定先を取得できない", () => {
    const root = copyFixture("todo-fe-pass");
    substitute(root, { spec: remotes.spec });
    const { result } = gate(root, 3);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toContain("inputs.git");
  });
});

describe("固定先の更新の検知（警告）", () => {
  let own: Remotes;
  beforeAll(() => {
    own = createRemotes();
  });

  const run = (root: string) => {
    process.env[GIT_BASE_ENV] = own.base;
    try {
      return gate(root, 3).result;
    } finally {
      process.env[GIT_BASE_ENV] = remotes.base;
    }
  };

  it("固定したパスを main で変えたコミットがあれば警告、合否は変えない", () => {
    const root = productRoot("todo-fe-pass", own);
    expect(run(root).summary.warnings).toBe(0);
    const mvp = readFileSync(join(FIXTURES_DIR, "todo-pass/docs/02-ux/mvp.md"), "utf8");
    advanceRemote(own, REPOS.spec, "docs/02-ux/mvp.md", `${mvp}\n追記\n`);
    advanceRemote(own, REPOS.spec, "docs/01-planning/research.md", "# 調査メモ\n");
    const result = run(root);
    expect(result.passed).toBe(true);
    const warnings = result.checks.flatMap((c) =>
      c.findings.filter((f) => f.severity === "warning"),
    );
    // 固定していない research.md の変更は警告しない
    expect(warnings.map((w) => w.code)).toEqual(["inputs.updated"]);
    expect(warnings[0]?.message).toContain("2-4 MVP スライス");
    expect(warnings[0]?.message).toContain("1 件");
  });

  it("小項目の検査では、入力記録の小項目（3-2）のときだけ main を取得する", () => {
    const root = productRoot("todo-fe-pass", own);
    process.env[GIT_BASE_ENV] = own.base;
    try {
      expect(sub(root, "3-3").summary.warnings).toBe(0);
      expect(sub(root, "3-2").summary.warnings).toBe(1);
    } finally {
      process.env[GIT_BASE_ENV] = remotes.base;
    }
  });

  it("main を取得できなければ警告（固定先のコミットは手元にある）", () => {
    const root = fe();
    process.env[GIT_BASE_ENV] = `${tempDir().replace(/\\/g, "/")}/`;
    try {
      const { result } = gate(root, 3);
      expect(result.passed).toBe(true);
      const codes = result.checks.flatMap((c) => c.findings.map((f) => f.code));
      expect(codes).toEqual(["inputs.main.unavailable"]);
    } finally {
      process.env[GIT_BASE_ENV] = remotes.base;
    }
  });
});

describe("固定先の取り出し（--export-inputs）", () => {
  const read = (...p: string[]) => readFileSync(join(...p), "utf8");

  it("段階 6 は 3-2 と 6-1 の固定先を <dir>/<段階 2 桁>/<リポジトリ名>/<パス> に取り出す", () => {
    const root = productRoot("todo-fe-pass", remotes, false);
    const out = tempDir();
    const r = runExportInputs({ stage: 6, root, rulesDir: RULES_DIR, outDir: out });
    expect(r.errors).toEqual([]);
    expect(r.exported.map((e) => [e.repo, e.commit])).toEqual([
      [REPOS.spec, remotes.spec],
      [REPOS.be, remotes.be],
    ]);
    const spec = join(out, "03", "todo-spec");
    const be = join(out, "06", "todo-be");
    expect(read(spec, "docs/02-ux/stories/US-1.feature")).toBe(
      read(FIXTURES_DIR, "todo-pass/docs/02-ux/stories/US-1.feature"),
    );
    expect(existsSync(join(spec, "docs/02-ux/mvp.md"))).toBe(true);
    expect(existsSync(join(spec, "docs/01-planning/constraints.md"))).toBe(true);
    // 固定していないファイルは取り出さない
    expect(existsSync(join(spec, "docs/01-planning/research.md"))).toBe(false);
    // 5-4 実装済みコード（パス "."）はリポジトリ全体
    expect(read(be, "src/server.js")).toBe(read(FIXTURES_DIR, "todo-be-pass/src/server.js"));
    expect(existsSync(join(be, "docs/04-api/openapi.yaml"))).toBe(true);
  });

  it("取り出し直すと、前に取り出したファイルを残さない", () => {
    const root = fe();
    const out = tempDir();
    write(out, "06/todo-be/stale.txt", "古い");
    runExportInputs({ stage: 6, root, rulesDir: RULES_DIR, outDir: out });
    expect(existsSync(join(out, "06/todo-be/stale.txt"))).toBe(false);
    expect(existsSync(join(out, "06/todo-be/package.json"))).toBe(true);
  });

  it("入力記録が無ければ、その記録だけ取り出せない", () => {
    const root = fe();
    rmSync(join(root, "docs/06-integration/inputs.md"));
    const out = tempDir();
    const r = runExportInputs({ stage: 6, root, rulesDir: RULES_DIR, outDir: out });
    expect(r.errors).toEqual(["入力記録 docs/06-integration/inputs.md がありません"]);
    expect(r.exported.map((e) => e.repo)).toEqual([REPOS.spec]);
  });

  it("入力記録の無い段階は設定の誤り", () => {
    expect(() =>
      runExportInputs({ stage: 1, root: fe(), rulesDir: RULES_DIR, outDir: tempDir() }),
    ).toThrow(ConfigError);
  });

  it("CLI: 取り出せれば 0、git 管理外なら 1、入力記録の無い段階は 2", () => {
    const io = { out: () => {}, err: () => {} };
    const out = tempDir();
    expect(main(["--stage", "6", "--root", fe(), "--export-inputs", out], io)).toBe(0);
    expect(existsSync(join(out, "06/todo-be/docs/05-backend/local-run.md"))).toBe(true);
    const plain = copyFixture("todo-fe-pass");
    expect(main(["--stage", "6", "--root", plain, "--export-inputs", out], io)).toBe(1);
    expect(main(["--stage", "2", "--root", plain, "--export-inputs", out], io)).toBe(2);
    expect(main(["--stage", "6", "--export-inputs", out, "--record"], io)).toBe(2);
  });
});
