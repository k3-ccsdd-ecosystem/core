import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultRulesDir, main } from "../src/cli.ts";
import { GIT_BASE_ENV } from "../src/git.ts";
import { TOOL_VERSION } from "../src/version.ts";
import { CORE_ROOT, cleanup, copyFixture, RULES_DIR, tempDir } from "./helpers.ts";
import { createRemotes, productRoot, removeRemotes } from "./remotes.ts";

afterEach(cleanup);

function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("main", () => {
  it("合格なら 0、結果 JSON を書く", () => {
    const root = copyFixture("todo-pass");
    const r = run(["--stage", "1", "--root", root, "--rules-dir", RULES_DIR]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("結果: 合格");
    expect(existsSync(join(root, "gates", "gate-1.result.json"))).toBe(true);
  });

  it("不合格なら 1、--no-write なら書かない", () => {
    const root = copyFixture("todo-fail");
    const r = run(["--stage", "1", "--root", root, "--no-write"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("結果: 不合格");
    expect(existsSync(join(root, "gates"))).toBe(false);
  });

  it("--json は結果 JSON を標準出力に出す", () => {
    const root = copyFixture("todo-pass");
    const r = run(["--stage", "2", "--root", root, "--no-write", "--json"]);
    expect(JSON.parse(r.out)).toMatchObject({ gate: "GATE-2", passed: true });
  });

  it.each([[["--root", "."]], [["--stage", "13"]], [["--stage", "1", "--unknown"]]])(
    "引数の誤りは 2: %j",
    (args) => {
      expect(run(args).code).toBe(2);
    },
  );

  it("--record は判定が No-Go なら成果物の不合格でも 0", () => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "docs/01-planning/plan-path.md"));
    const args = ["--stage", "1", "--root", root, "--record", "--no-write"];
    expect(run(args).code).toBe(1);
    const file = join(root, "gates", "gate-1.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("- 判定: Go", "- 判定: No-Go"));
    const r = run(args);
    expect(r.code).toBe(0);
    expect(r.out).toContain("判定が「No-Go」のため、成果物の不合格は合否に含めない");
  });

  it("--subitem は小項目の合否で終了コードを返し、誤った小項目は 2", () => {
    const root = copyFixture("todo-pass");
    rmSync(join(root, "docs/01-planning/plan-path.md"));
    const r = run(["--stage", "1", "--root", root, "--subitem", "1-6"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("小項目 1-6");
    expect(existsSync(join(root, "gates", "gate-1.result.json"))).toBe(false);
    expect(run(["--stage", "1", "--root", root, "--subitem", "1-7"]).code).toBe(1);
    expect(run(["--stage", "1", "--root", root, "--subitem", "1-8"]).code).toBe(2);
  });

  it("完了条件が無い段階は 2", () => {
    // 段階 1〜12 はすべて完了条件を持つため、ids.json だけを置いた完了条件のディレクトリで確かめる
    const rules = tempDir();
    writeFileSync(join(rules, "ids.json"), readFileSync(join(RULES_DIR, "ids.json")));
    const r = run(["--stage", "12", "--root", tempDir(), "--rules-dir", rules, "--no-write"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("stage-12.json");
  });

  it("段階 12 のリリース記録が無い間の小項目 12-3 は、リリース記録の検査を対象外にして 0", () => {
    const remotes = createRemotes();
    const prev = process.env[GIT_BASE_ENV];
    process.env[GIT_BASE_ENV] = remotes.base;
    try {
      const root = productRoot("todo-infra-pass", remotes);
      const r = run(["--stage", "12", "--root", root, "--subitem", "12-3"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain(
        "[対象外] 12-3 リリース記録 docs/12-release/release-record.md（判定の後に作る成果物で、ファイルが無い）",
      );
      expect(r.out).toContain("[対象外] 12-3 実施のコミットの判定と計画");
      expect(r.out).toContain("結果: 合格");
    } finally {
      if (prev === undefined) delete process.env[GIT_BASE_ENV];
      else process.env[GIT_BASE_ENV] = prev;
      removeRemotes();
    }
  });

  it("--help と --version", () => {
    expect(run(["--help"]).out).toContain("使い方");
    expect(run(["--version"]).out).toBe(TOOL_VERSION);
  });

  it("既定の rules/ は gate-checker/rules", () => {
    expect(defaultRulesDir()).toBe(RULES_DIR);
  });
});

describe("dist/gate-check.mjs", () => {
  const dist = join(CORE_ROOT, "gate-checker", "dist", "gate-check.mjs");

  it("バージョンが package.json と一致する", () => {
    const pkg = JSON.parse(readFileSync(join(CORE_ROOT, "package.json"), "utf8"));
    expect(TOOL_VERSION).toBe(pkg.version);
    expect(execFileSync(process.execPath, [dist, "--version"], { encoding: "utf8" }).trim()).toBe(
      TOOL_VERSION,
    );
  });

  it("依存なしで動き、終了コードで合否を返す", () => {
    const pass = spawnSync(process.execPath, [
      dist,
      "--stage",
      "2",
      "--root",
      copyFixture("todo-pass"),
      "--no-write",
    ]);
    expect(pass.status).toBe(0);
    const fail = spawnSync(process.execPath, [
      dist,
      "--stage",
      "2",
      "--root",
      copyFixture("todo-fail"),
      "--no-write",
    ]);
    expect(fail.status).toBe(1);
  });

  it("段階 3〜6 も依存なしで動く（yaml を同梱し、固定先を取得する）", () => {
    const remotes = createRemotes();
    try {
      const env = { ...process.env, [GIT_BASE_ENV]: remotes.base };
      for (const [stage, fixture] of [
        ["4", "todo-be-pass"],
        ["6", "todo-fe-pass"],
      ] as const) {
        const root = productRoot(fixture, remotes, false);
        const r = spawnSync(
          process.execPath,
          [dist, "--stage", stage, "--root", root, "--no-write"],
          {
            env,
            encoding: "utf8",
          },
        );
        expect(r.stderr).toBe("");
        expect(r.status, r.stdout).toBe(0);
      }
    } finally {
      removeRemotes();
    }
  });
});
