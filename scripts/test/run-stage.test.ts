// run-stage.sh の引数の解釈と skill の引き当て（CCSDD_DRY_RUN=1 で claude を起動せずに確かめる）と、
// 偽の claude を使った終了コード（小項目の機械チェック）。

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;
let repo = "";

beforeAll(() => {
  if (!hasBash) return;
  repo = mkdtempSync(join(tmpdir(), "run-stage-"));
  execFileSync("git", ["init", "-q", repo]);
  // 作業ツリーの claude/ と run-stage.sh を、配布後と同じ位置に置く
  cpSync(join(CORE_ROOT, "claude"), join(repo, ".claude"), { recursive: true });
  cpSync(
    join(CORE_ROOT, "scripts", "run-stage.sh"),
    join(repo, ".ccsdd", "scripts", "run-stage.sh"),
  );
});

afterAll(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
});

function runStage(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync("bash", [".ccsdd/scripts/run-stage.sh", ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, CCSDD_DRY_RUN: "1", ...env },
  });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr };
}

describe.skipIf(!hasBash)("run-stage.sh", () => {
  it.each([
    ["1-2", "ccsdd-planning"],
    ["1-4", "ccsdd-planning"],
    ["1-5", "ccsdd-as-is"],
    ["1-6", "ccsdd-constraints"],
    ["1-7", "ccsdd-plan-path"],
    ["1-8", "ccsdd-gate"],
  ])("小項目 %s は %s で起動する", (subitem, skill) => {
    const r = runStage(["1", subitem]);
    expect(r.status).toBe(0);
    expect(r.out).toBe(
      `claude -p "/${skill} ${subitem}" --model opus --setting-sources project --settings .claude/settings.json --output-format json --max-turns 50`,
    );
  });

  it("段階 2 の小項目と、プロンプト・環境変数の受け渡し", () => {
    const r = runStage(["2", "2-3", "画面を", "見直す"], {
      CCSDD_MODEL: "haiku",
      CCSDD_MAX_TURNS: "5",
    });
    expect(r.status).toBe(0);
    expect(r.out).toContain('claude -p "/ccsdd-ux-design 2-3 画面を 見直す" --model haiku');
    expect(r.out).toContain("--max-turns 5");
    expect(runStage(["2", "2-5"]).out).toContain('"/ccsdd-gate 2-5"');
  });

  it("skill 名を直接渡せる", () => {
    const r = runStage(["1", "ccsdd-gate", "1-8 判定: Go"]);
    expect(r.out).toContain('claude -p "/ccsdd-gate 1-8 判定: Go"');
  });

  it.each([
    [["1"], "引数が足りない"],
    [["13", "1-1"], "段階番号の範囲外"],
    [["1", "2-1"], "別の段階の小項目"],
    [["1", "1-1"], "skill の無い小項目"],
    [["1", "no-such-skill"], "存在しない skill"],
  ])("誤りは終了コード 2: %j（%s）", (args) => {
    expect(runStage(args).status).toBe(2);
  });

  it("CCSDD_MAX_TURNS が正の整数でなければ 2", () => {
    expect(runStage(["1", "1-3"], { CCSDD_MAX_TURNS: "0" }).status).toBe(2);
  });
});

describe.skipIf(!hasBash)("run-stage.sh の終了コード（偽の claude）", () => {
  let product = "";
  let bin = "";

  beforeAll(() => {
    product = mkdtempSync(join(tmpdir(), "run-stage-product-"));
    execFileSync("git", ["init", "-q", product]);
    cpSync(join(CORE_ROOT, "gate-checker", "test", "fixtures", "todo-pass"), product, {
      recursive: true,
    });
    cpSync(join(CORE_ROOT, "claude"), join(product, ".claude"), { recursive: true });
    for (const dir of ["dist", "rules"]) {
      cpSync(join(CORE_ROOT, "gate-checker", dir), join(product, ".ccsdd", "gate-checker", dir), {
        recursive: true,
      });
    }
    cpSync(
      join(CORE_ROOT, "scripts", "run-stage.sh"),
      join(product, ".ccsdd", "scripts", "run-stage.sh"),
    );
    // 結果 JSON を出して FAKE_CLAUDE_CODE で終わる claude
    bin = join(product, "fake-bin");
    mkdirSync(bin);
    const claude = join(bin, "claude");
    writeFileSync(
      claude,
      '#!/usr/bin/env bash\nprintf \'%s\' "$FAKE_CLAUDE_JSON"\nexit "$FAKE_CLAUDE_CODE"\n',
    );
    chmodSync(claude, 0o755);
  });

  afterAll(() => {
    if (product) rmSync(product, { recursive: true, force: true });
  });

  const result = (denials: number) =>
    JSON.stringify({
      subtype: "success",
      is_error: false,
      num_turns: 3,
      duration_ms: 1000,
      total_cost_usd: 0.1,
      permission_denials: Array.from({ length: denials }, () => ({
        tool_name: "Bash",
        tool_input: { command: "cd x && ls" },
      })),
    });

  function run(args: string[], env: Record<string, string>) {
    const r = spawnSync("bash", [".ccsdd/scripts/run-stage.sh", ...args], {
      cwd: product,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_CLAUDE_CODE: "0",
        ...env,
      },
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  }

  it("拒否があっても、小項目の機械チェックが合格なら 0", () => {
    const r = run(["1", "1-6"], { FAKE_CLAUDE_JSON: result(2) });
    expect(r.out).toContain("permission_denials: 2");
    expect(r.out).toContain("機械チェック（gate-check --stage 1 --subitem 1-6）: 合格");
    expect(r.status).toBe(0);
  });

  it("小項目の機械チェックが不合格なら 4", () => {
    rmSync(join(product, "docs", "02-ux", "mvp.md"));
    const r = run(["2", "2-4"], { FAKE_CLAUDE_JSON: result(0) });
    expect(r.out).toContain("不合格");
    expect(r.status).toBe(4);
  });

  it("判定の小項目と skill 名の起動は claude の成否だけで決める", () => {
    expect(run(["2", "2-5"], { FAKE_CLAUDE_JSON: result(1) }).status).toBe(0);
    const bySkill = run(["1", "ccsdd-gate", "1-8"], { FAKE_CLAUDE_JSON: result(0) });
    expect(bySkill.out).toContain("機械チェック: 対象外（skill 名で起動）");
    expect(bySkill.status).toBe(0);
  });

  it("claude が失敗したらその終了コード", () => {
    expect(run(["1", "1-6"], { FAKE_CLAUDE_JSON: result(0), FAKE_CLAUDE_CODE: "5" }).status).toBe(
      5,
    );
  });
});
