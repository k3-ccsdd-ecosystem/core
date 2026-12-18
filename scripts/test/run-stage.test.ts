// run-stage.sh の引数の解釈と skill の引き当て（CCSDD_DRY_RUN=1 で claude を起動せずに確かめる）と、
// 偽の claude を使った終了コード（小項目の機械チェック）。

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseMarkdown, parseTables } from "../../gate-checker/src/markdown.ts";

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

/** 偽の claude を置いた PATH で、bash の claude が偽の claude に解決されることを確かめる（本物を起動しない） */
function assertFakeClaude(cwd: string, bin: string): void {
  const r = spawnSync("bash", ["-c", "command -v claude"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
  });
  if (!/fake-bin[\\/]claude$/.test(r.stdout.trim())) {
    throw new Error(`偽の claude に解決されないため、試験を止める: ${r.stdout.trim()}`);
  }
}

/** 結果 JSON を出して FAKE_CLAUDE_CODE で終わる偽の claude を dir/fake-bin に置き、そのディレクトリを返す */
function fakeClaudeBin(dir: string): string {
  const bin = join(dir, "fake-bin");
  mkdirSync(bin);
  const claude = join(bin, "claude");
  writeFileSync(
    claude,
    '#!/usr/bin/env bash\nprintf \'%s\' "$FAKE_CLAUDE_JSON"\nexit "$FAKE_CLAUDE_CODE"\n',
  );
  chmodSync(claude, 0o755);
  assertFakeClaude(dir, bin);
  return bin;
}

const SUCCESS = JSON.stringify({
  subtype: "success",
  is_error: false,
  num_turns: 1,
  duration_ms: 1000,
  total_cost_usd: 0,
  permission_denials: [],
});

/** CCSDD_DRY_RUN=1 の表示の形（--append-system-prompt の本文は別の試験で確かめる） */
function commandLine(prompt: string, maxTurns: number): RegExp {
  const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `^${escapeRe(`claude -p "${prompt}" --model opus --setting-sources project --settings .claude/settings.json --output-format json --max-turns ${maxTurns} --append-system-prompt "`)}[^"]+"$`,
  );
}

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
    expect(r.out).toMatch(commandLine(`/${skill} ${subitem}`, 50));
  });

  it("ヘッドレス実行であることを、skill の引数に混ぜずにシステムプロンプトへの追記で伝える（L109）", () => {
    const r = runStage(["3", "3-4"]);
    expect(r.out).toMatch(commandLine("/ccsdd-ui-mock 3-4", 50));
    const appended = /--append-system-prompt "(.*)"$/.exec(r.out)?.[1] ?? "";
    expect(appended).toContain("ヘッドレス実行");
    expect(appended).toContain("人に質問できず");
    expect(appended).toContain("止めた理由");
  });

  it.each([
    ["3", "3-7"],
    ["5", "5-4"],
    ["6", "6-3"],
  ])(
    "実装ループ（段階 %s の %s）の上限のターン数は ccsdd-implement の metadata の 120（L30）",
    (stage, subitem) => {
      expect(runStage([stage, subitem]).out).toMatch(
        commandLine(`/ccsdd-implement ${subitem}`, 120),
      );
    },
  );

  it("CCSDD_MAX_TURNS は skill の metadata の上限より優先する", () => {
    expect(runStage(["3", "3-7"], { CCSDD_MAX_TURNS: "30" }).out).toMatch(
      commandLine("/ccsdd-implement 3-7", 30),
    );
  });

  it.each([
    ["3", "3-2", "ccsdd-inputs"],
    ["3", "3-3", "ccsdd-ui-mock"],
    ["3", "3-5", "ccsdd-issues"],
    ["3", "3-7", "ccsdd-implement"],
    ["3", "3-8", "ccsdd-ui-mock"],
    ["3", "3-10", "ccsdd-gate"],
    ["4", "4-2", "ccsdd-inputs"],
    ["4", "4-5", "ccsdd-api-contract"],
    ["4", "4-7", "ccsdd-gate"],
    ["5", "5-1", "ccsdd-backend"],
    ["5", "5-3", "ccsdd-issues"],
    ["5", "5-4", "ccsdd-implement"],
    ["5", "5-5", "ccsdd-backend"],
    ["5", "5-8", "ccsdd-gate"],
    ["6", "6-1", "ccsdd-inputs"],
    ["6", "6-2", "ccsdd-issues"],
    ["6", "6-3", "ccsdd-implement"],
    ["6", "6-4", "ccsdd-integration"],
    ["6", "6-5", "ccsdd-gate"],
    ["7", "7-2", "ccsdd-inputs"],
    ["7", "7-3", "ccsdd-nfr"],
    ["7", "7-4", "ccsdd-gate"],
    ["8", "8-1", "ccsdd-infra-design"],
    ["8", "8-2", "ccsdd-infra-design"],
    ["8", "8-3", "ccsdd-infra-design"],
    ["8", "8-4", "ccsdd-issues"],
    ["8", "8-5", "ccsdd-pipeline"],
    ["8", "8-6", "ccsdd-implement"],
    ["8", "8-7", "ccsdd-infra-design"],
    ["8", "8-8", "ccsdd-pipeline"],
    ["8", "8-9", "ccsdd-gate"],
    ["9", "9-1", "ccsdd-observability"],
    ["9", "9-2", "ccsdd-observability"],
    ["9", "9-3", "ccsdd-observability"],
    ["9", "9-4", "ccsdd-observability"],
    ["9", "9-5", "ccsdd-issues"],
    ["9", "9-6", "ccsdd-implement"],
    ["9", "9-7", "ccsdd-alert-test"],
    ["9", "9-8", "ccsdd-gate"],
    ["10", "10-1", "ccsdd-inputs"],
    ["10", "10-2", "ccsdd-system-test"],
    ["10", "10-3", "ccsdd-system-test"],
    ["10", "10-4", "ccsdd-test-result"],
    ["10", "10-5", "ccsdd-test-result"],
    ["10", "10-6", "ccsdd-test-result"],
    ["10", "10-7", "ccsdd-gate"],
    ["11", "11-1", "ccsdd-security-cost"],
    ["11", "11-2", "ccsdd-security-cost"],
    ["11", "11-3", "ccsdd-security-cost"],
    ["11", "11-4", "ccsdd-security-cost"],
    ["11", "11-5", "ccsdd-issues"],
    ["11", "11-6", "ccsdd-implement"],
    ["11", "11-7", "ccsdd-test-result"],
    ["11", "11-8", "ccsdd-security-cost"],
    ["11", "11-9", "ccsdd-gate"],
    ["12", "12-1", "ccsdd-release"],
    ["12", "12-2", "ccsdd-gate"],
    ["12", "12-3", "ccsdd-pipeline"],
  ])("段階 %s の小項目 %s は %s で起動する", (stage, subitem, skill) => {
    const r = runStage([stage, subitem]);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`claude -p "/${skill} ${subitem}"`);
  });

  it("実装ループに Issue 番号を渡せる", () => {
    expect(runStage(["3", "3-7", "#12"]).out).toContain('claude -p "/ccsdd-implement 3-7 #12"');
  });

  it("2-2 に受け入れ条件の変更を依頼する Issue の番号を渡せる（L249）", () => {
    const r = runStage(["2", "2-2", "#8"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain('claude -p "/ccsdd-ux-design 2-2 #8"');
  });

  it("段階の対応表の skill 列と、SKILL.md の担当する小項目の宣言が 1 対 1 で一致する", () => {
    const declared = new Map<string, string[]>();
    for (const dir of readdirSync(join(CORE_ROOT, "claude", "skills"))) {
      const text = readFileSync(join(CORE_ROOT, "claude", "skills", dir, "SKILL.md"), "utf8");
      const m = /^\s*ccsdd-subitems:\s*"([^"]*)"/m.exec(text);
      for (const id of (m?.[1] ?? "").split(/\s+/).filter(Boolean)) {
        declared.set(id, [...(declared.get(id) ?? []), dir]);
      }
    }
    const expected = new Map<string, string[]>();
    const stagesDir = join(CORE_ROOT, "docs", "reference", "process", "stages");
    for (const file of readdirSync(stagesDir)) {
      const doc = parseMarkdown(readFileSync(join(stagesDir, file), "utf8"));
      for (const table of parseTables(doc).filter((t) => t.header[0] === "ID")) {
        const col = table.header.indexOf("skill");
        for (const row of table.rows) {
          const skill = /^`(ccsdd-[a-z-]+)`$/.exec(row.cells[col] ?? "")?.[1];
          if (skill) expected.set(row.cells[0] ?? "", [skill]);
        }
      }
    }
    expect(expected.size).toBeGreaterThan(0);
    expect(Object.fromEntries(declared)).toEqual(Object.fromEntries(expected));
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

  // 機能仕様書の F1-7 の入口の表の 8 行（判定の入口は判定の小項目ごと）
  const DIALOG_ENTRIES = [
    ["1", "1-2", "着想を伝える", "ccsdd-planning"],
    ["1", "1-6", "外部条件を伝える", "ccsdd-constraints"],
    ["3", "3-3", "要件を伝える", "ccsdd-ui-mock"],
    ["3", "3-3", "デザインを選ぶ", "ccsdd-ui-mock"],
    ["3", "3-8", "結果を伝える", "ccsdd-ui-mock"],
    ["7", "7-3", "要件を伝える", "ccsdd-nfr"],
    ["1", "1-8", "判定を伝える", "ccsdd-gate"],
    ["2", "2-5", "判定を伝える", "ccsdd-gate"],
    ["3", "3-10", "判定を伝える", "ccsdd-gate"],
    ["4", "4-7", "判定を伝える", "ccsdd-gate"],
    ["5", "5-8", "判定を伝える", "ccsdd-gate"],
    ["6", "6-5", "判定を伝える", "ccsdd-gate"],
    ["7", "7-4", "判定を伝える", "ccsdd-gate"],
    ["8", "8-9", "判定を伝える", "ccsdd-gate"],
    ["9", "9-7", "結果を伝える", "ccsdd-alert-test"],
    ["9", "9-8", "判定を伝える", "ccsdd-gate"],
    ["10", "10-7", "判定を伝える", "ccsdd-gate"],
    ["11", "11-9", "判定を伝える", "ccsdd-gate"],
    ["12", "12-2", "判定を伝える", "ccsdd-gate"],
  ] as const;

  it.each(DIALOG_ENTRIES)(
    "対話の入口（段階 %s の %s「%s」）は claude を起動せずに入口の行を表示し、終了コード 3（L205）",
    (stage, subitem, word, skill) => {
      const r = runStage([stage, subitem, word]);
      expect(r.status).toBe(3);
      expect(r.out.split("\n").at(-1)).toBe(`/${skill} ${subitem} ${word}`);
      expect(r.out).not.toContain("claude -p");
    },
  );

  it("skill 名での起動でも、小項目 ID と残りの全体が入口なら止まる（L206）", () => {
    const r = runStage(["3", "ccsdd-gate", "3-10 判定を伝える"]);
    expect(r.status).toBe(3);
    expect(r.out.split("\n").at(-1)).toBe("/ccsdd-gate 3-10 判定を伝える");
    expect(runStage(["3", "ccsdd-gate", "3-10", "判定を伝える"]).status).toBe(3);
  });

  it.each([
    [
      ["2", "2-5", "判定: Go 判定者: judge 日付: 2026-12-01 条件: なし 理由: 完了条件を満たす"],
      "判定の代行",
    ],
    [["2", "2-5", "契機: https://github.com/o/r/pull/1"], "再判定の契機"],
    [
      ["3", "3-8", "評価者: a 日付: 2026-12-01 対象コミット: x 結果: US-1-AC1 充足 修正点: なし"],
      "評価の代行",
    ],
    [["1", "1-2", "着想メモ: メモ"], "着想メモの代行"],
    [["1", "1-6", "外部条件（受領日 2026-12-01）: 予算 = 月 3 万円"], "外部条件の代行"],
    [["7", "7-3", "要件（2026-12-01）: 可用性 = 稼働率 99.5%"], "要件の値の代行"],
    // 段階 11 の所有者が渡す事項は、対話の入口でなくヘッドレスの起動の引数（L362）
    [["11", "11-3", "前提（2026-12-15、決めた人: owner）: 配信のデータ転送 = 1 GB"], "見積の前提"],
    [
      [
        "11",
        "11-4",
        "判断（2026-12-15、決めた人: owner）: THR-1 = 対策 案2、THR-2 = 受容（暗号化済み）、見直し = 3 か月",
      ],
      "判断",
    ],
    [
      ["11", "11-7", "原因（2026-12-15、決めた人: owner）: TST-4 = infra #12"],
      "再試験の不合格の原因",
    ],
    [
      ["11", "11-8", "実績（2026-12-15、確かめた人: owner）: 2026-11-01〜2026-11-30 = 9.80"],
      "費用の実績",
    ],
    // 段階 12 の所有者が渡す事項も、ヘッドレスの起動の引数（L374、L378）
    [
      [
        "12",
        "12-1",
        "計画（2026-12-16、決めた人: owner）: リリース日 = 2026-12-20、告知 = なし（利用者は所有者だけ）",
      ],
      "計画の値",
    ],
    [
      [
        "12",
        "12-3",
        "原因（2026-12-16、決めた人: owner）: https://github.com/o/r/actions/runs/1 = 一時的",
      ],
      "リリースの不合格の原因",
    ],
    // 9-7 の発報試験の結果の代行（L394）
    [
      [
        "9",
        "9-7",
        "渡した人: owner / ALT-1 受信: 2026-12-18T01:10:00Z 確かめた人: owner / ALT-2 受信: なし 確かめた人: owner 待つ時間: 待った apply の後のデータ: あり",
      ],
      "発報試験の結果の代行",
    ],
    [["3", "3-8", "結果を伝える 追記"], "入口の語の後に続きがある"],
    [["3", "3-9", "結果を伝える"], "入口を宣言していない小項目"],
    [["1", "ccsdd-gate", "1-8 判定: Go"], "skill 名での判定の代行"],
    [["3", "3-8"], "引数なし"],
  ])("入口の語と一致しない引数は止めずに起動する: %j（%s）", (args) => {
    const r = runStage(args);
    expect(r.status).toBe(0);
    expect(r.out).toContain("claude -p ");
  });

  it("SKILL.md の機械チェックを行わない引数の宣言は、その skill の担当小項目と引数の語の組で、6-4 の「ブランチ:」がある（L226）", () => {
    const declared: string[] = [];
    for (const dir of readdirSync(join(CORE_ROOT, "claude", "skills"))) {
      const text = readFileSync(join(CORE_ROOT, "claude", "skills", dir, "SKILL.md"), "utf8");
      const subitems = (/^\s*ccsdd-subitems:\s*"([^"]*)"/m.exec(text)?.[1] ?? "").split(/\s+/);
      const m = /^\s*ccsdd-unchecked-args:\s*"([^"]*)"/m.exec(text);
      for (const decl of (m?.[1] ?? "").split(/\s+/).filter(Boolean)) {
        const sep = decl.indexOf(":");
        expect(sep, `${dir} の宣言が <小項目 ID>:<語> の形ではない: ${decl}`).toBeGreaterThan(0);
        expect(decl.slice(sep + 1), `${dir} の宣言に語が無い: ${decl}`).not.toBe("");
        expect(subitems, `${dir} が担当しない小項目の宣言: ${decl}`).toContain(decl.slice(0, sep));
        declared.push(`${dir} ${decl}`);
      }
    }
    expect(declared).toEqual(["ccsdd-integration 6-4:ブランチ:"]);
  });

  it("SKILL.md の対話の入口の宣言が、機能仕様書の F1-7 の入口の表と一致する（L206）", () => {
    const declared: string[] = [];
    const subitemsOf = new Map<string, string[]>();
    for (const dir of readdirSync(join(CORE_ROOT, "claude", "skills"))) {
      const text = readFileSync(join(CORE_ROOT, "claude", "skills", dir, "SKILL.md"), "utf8");
      const subitems = /^\s*ccsdd-subitems:\s*"([^"]*)"/m.exec(text)?.[1] ?? "";
      subitemsOf.set(dir, subitems.split(/\s+/).filter(Boolean));
      const m = /^\s*ccsdd-dialog-entries:\s*"([^"]*)"/m.exec(text);
      for (const entry of (m?.[1] ?? "").split(/\s+/).filter(Boolean)) {
        const [id, word] = entry.split(":");
        expect(subitemsOf.get(dir), `${dir} が担当しない小項目の入口: ${entry}`).toContain(id);
        declared.push(`/${dir} ${id} ${word}`);
      }
    }
    const functions = readFileSync(
      join(CORE_ROOT, "docs", "reference", "ecosystem", "functions.md"),
      "utf8",
    );
    const table = parseTables(parseMarkdown(functions)).find(
      (t) => t.header.includes("入口の行") && t.header.includes("伝える事項"),
    );
    if (!table) throw new Error("F1-7 の入口の表が無い");
    const col = table.header.indexOf("入口の行");
    const expected: string[] = [];
    for (const row of table.rows) {
      const m = /^`\/(ccsdd-[a-z-]+) (<判定の小項目 ID>|\d+-\d+) (\S+)`$/.exec(
        row.cells[col] ?? "",
      );
      if (!m) throw new Error(`入口の行の形ではない: ${row.cells[col]}`);
      const [, skill, id, word] = m as unknown as [string, string, string, string];
      const ids = id === "<判定の小項目 ID>" ? (subitemsOf.get(skill) ?? []) : [id];
      for (const each of ids) expected.push(`/${skill} ${each} ${word}`);
    }
    expect(expected.length).toBe(DIALOG_ENTRIES.length);
    expect([...declared].sort()).toEqual([...expected].sort());
    expect([...expected].sort()).toEqual(
      DIALOG_ENTRIES.map(([, id, word, skill]) => `/${skill} ${id} ${word}`).sort(),
    );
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

describe.skipIf(!hasBash)("run-stage.sh の段階 3〜6（L94 の skill の担当小項目）", () => {
  let fe = "";

  beforeAll(() => {
    fe = mkdtempSync(join(tmpdir(), "run-stage-fe-"));
    execFileSync("git", ["init", "-q", fe]);
    // 段階 3〜6 の skill の担当小項目の宣言だけを持つ SKILL.md（docs/explanation/decisions-local.md の L94）
    const skills: Record<string, string> = {
      "ccsdd-inputs": "3-2 4-2 6-1",
      "ccsdd-issues": "3-5 5-3 6-2",
      "ccsdd-implement": "3-7 5-4 6-3",
      "ccsdd-ui-mock": "3-3 3-4 3-6 3-8 3-9",
      "ccsdd-api-contract": "4-3 4-4 4-5 4-6",
      "ccsdd-gate": "1-8 2-5 3-10 4-7 5-8 6-5",
    };
    for (const [name, subitems] of Object.entries(skills)) {
      mkdirSync(join(fe, ".claude", "skills", name), { recursive: true });
      writeFileSync(
        join(fe, ".claude", "skills", name, "SKILL.md"),
        `---\nname: ${name}\nmetadata:\n  ccsdd-subitems: "${subitems}"\n---\n`,
      );
    }
    // 上限のターン数の宣言が正の整数でない skill（誤りの試験に使う）
    mkdirSync(join(fe, ".claude", "skills", "ccsdd-bad-turns"), { recursive: true });
    writeFileSync(
      join(fe, ".claude", "skills", "ccsdd-bad-turns", "SKILL.md"),
      `---\nname: ccsdd-bad-turns\nmetadata:\n  ccsdd-subitems: "4-9"\n  ccsdd-max-turns: "many"\n---\n`,
    );
    writeFileSync(join(fe, ".claude", "settings.json"), "{}\n");
    cpSync(
      join(CORE_ROOT, "scripts", "run-stage.sh"),
      join(fe, ".ccsdd", "scripts", "run-stage.sh"),
    );
  });

  afterAll(() => {
    if (fe) rmSync(fe, { recursive: true, force: true });
  });

  const dryRun = (args: string[]) => {
    const r = spawnSync("bash", [".ccsdd/scripts/run-stage.sh", ...args], {
      cwd: fe,
      encoding: "utf8",
      env: { ...process.env, CCSDD_DRY_RUN: "1" },
    });
    return { status: r.status, out: r.stdout.trim() };
  };

  it.each([
    [
      ["3", "3-2", "k3-ccsdd-ecosystem/todo-spec"],
      "/ccsdd-inputs 3-2 k3-ccsdd-ecosystem/todo-spec",
    ],
    [["3", "3-7", "#12"], "/ccsdd-implement 3-7 #12"],
    [["3", "3-7"], "/ccsdd-implement 3-7"],
    // 画面仕様への変更を依頼する Issue の番号を 3-3 に渡す（L239。対話の入口の語と一致しない）
    [["3", "3-3", "#18"], "/ccsdd-ui-mock 3-3 #18"],
    [["3", "3-10"], "/ccsdd-gate 3-10"],
    [["4", "4-2", "k3-ccsdd-ecosystem/todo-fe"], "/ccsdd-inputs 4-2 k3-ccsdd-ecosystem/todo-fe"],
    // 契約の変更を依頼する Issue の番号を 4-5 に渡す（L269。対話の入口の語と一致しない）
    [["4", "4-5", "#8"], "/ccsdd-api-contract 4-5 #8"],
    [["5", "5-4", "#3"], "/ccsdd-implement 5-4 #3"],
    [["6", "6-3", "#21"], "/ccsdd-implement 6-3 #21"],
    [["6", "6-5"], "/ccsdd-gate 6-5"],
  ])("%j は「%s」で起動する（実装ループは 1 起動 = 1 Issue 番号）", (args, prompt) => {
    const r = dryRun(args);
    expect(r.status).toBe(0);
    // 上限のターン数の宣言が無い skill は既定の 50
    expect(r.out).toMatch(commandLine(prompt, 50));
  });

  it.each([
    [["3", "3-1"], "人が行う小項目（3-10 の宣言に一致しない）"],
    [["4", "4-1"], "人が行う小項目"],
    [["4", "3-7"], "別の段階の小項目"],
    [["4", "4-9"], "skill の上限のターン数の宣言が正の整数でない"],
  ])("誤りは終了コード 2: %j（%s）", (args) => {
    expect(dryRun(args).status).toBe(2);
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
    assertFakeClaude(product, bin);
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

  it("判定の後の小項目（12-3）は、リリース記録が無い間は機械チェックが対象外だけで合格し 0（L377）", () => {
    const r = run(["12", "12-3"], { FAKE_CLAUDE_JSON: result(0) });
    expect(r.out).toContain("機械チェック（gate-check --stage 12 --subitem 12-3）: 合格");
    expect(r.status).toBe(0);
  });

  it("判定の小項目と skill 名の起動は claude の成否だけで決める", () => {
    expect(run(["2", "2-5"], { FAKE_CLAUDE_JSON: result(1) }).status).toBe(0);
    const bySkill = run(["1", "ccsdd-gate", "1-8"], { FAKE_CLAUDE_JSON: result(0) });
    expect(bySkill.out).toContain("機械チェック: 対象外（skill 名で起動）");
    expect(bySkill.status).toBe(0);
  });

  it("対話の入口は claude を起動せず、結果 JSON も機械チェックも無い（L205）", () => {
    const runs = join(product, ".ccsdd", "runs");
    mkdirSync(runs, { recursive: true });
    const before = readdirSync(runs).length;
    // 起動されたら 5 で終わる claude を置いても、3 で止まる
    const r = run(["3", "3-8", "結果を伝える"], {
      FAKE_CLAUDE_JSON: result(0),
      FAKE_CLAUDE_CODE: "5",
    });
    expect(r.status).toBe(3);
    expect(r.out).not.toContain("結果:");
    expect(r.out).not.toContain("機械チェック");
    expect(r.out.trim().split("\n").at(-1)).toBe("/ccsdd-ui-mock 3-8 結果を伝える");
    expect(readdirSync(runs).length).toBe(before);
  });

  it("claude が失敗したらその終了コード", () => {
    expect(run(["1", "1-6"], { FAKE_CLAUDE_JSON: result(0), FAKE_CLAUDE_CODE: "5" }).status).toBe(
      5,
    );
  });

  /** 上限のターン数に達した結果（result が無い。num_turns は上限と違ってよい） */
  const maxTurns = (numTurns: number) =>
    JSON.stringify({
      subtype: "error_max_turns",
      is_error: true,
      num_turns: numTurns,
      duration_ms: 1000,
      total_cost_usd: 0.1,
      permission_denials: [],
    });

  it("上限のターン数に達した起動（error_max_turns）は、結果の種類で上限に達したと表示し、claude の終了コードで失敗する（L162）", () => {
    const r = run(["1", "1-6"], {
      FAKE_CLAUDE_JSON: maxTurns(7),
      FAKE_CLAUDE_CODE: "1",
      CCSDD_MAX_TURNS: "5",
    });
    expect(r.out).toContain("結果: error_max_turns（エラー）");
    expect(r.out).toContain("上限のターン数（5）に達して止まった");
    expect(r.out).toContain("ターン数（参考値）: 7");
    expect(r.out).not.toContain("機械チェック");
    expect(r.status).toBe(1);
  });

  it("error_max_turns なのに claude が 0 で終わっても、起動の失敗（1）にする", () => {
    const r = run(["1", "1-6"], { FAKE_CLAUDE_JSON: maxTurns(3), CCSDD_MAX_TURNS: "5" });
    expect(r.out).toContain("上限のターン数（5）に達して止まった");
    expect(r.status).toBe(1);
  });

  it("成功した起動は、ターン数が上限を超えていても上限に達したと表示しない", () => {
    const r = run(["1", "1-6"], { FAKE_CLAUDE_JSON: result(0), CCSDD_MAX_TURNS: "2" });
    expect(r.out).toContain("ターン数（参考値）: 3");
    expect(r.out).not.toContain("上限のターン数");
    expect(r.status).toBe(0);
  });

  /** is_error が true の結果（利用量の上限などで作業せずに終わった起動。結果の種類は success のこともある） */
  const errored = (subtype: string) =>
    JSON.stringify({
      subtype,
      is_error: true,
      num_turns: 1,
      duration_ms: 1000,
      total_cost_usd: 0,
      permission_denials: [],
      result: "usage limit reached",
    });

  it.each(["success", "error_during_execution"])(
    "is_error が true なら、結果の種類（%s）によらず、claude が 0 で終わっても 1 で機械チェックを行わない（L320）",
    (subtype) => {
      for (const args of [
        ["1", "1-6"],
        ["1", "ccsdd-gate", "1-8"],
      ]) {
        const r = run(args, { FAKE_CLAUDE_JSON: errored(subtype) });
        expect(r.out).toContain(`結果: ${subtype}（エラー）`);
        expect(r.out).toContain("is_error が true");
        expect(r.out).not.toContain("機械チェック（gate-check");
        expect(r.out).not.toContain("機械チェック: 対象外");
        expect(r.status).toBe(1);
      }
    },
  );

  it("is_error が false の成功は、今のまま機械チェックを行う（L320）", () => {
    const r = run(["1", "1-6"], { FAKE_CLAUDE_JSON: result(0) });
    expect(r.out).not.toContain("is_error");
    expect(r.out).toContain("機械チェック（gate-check --stage 1 --subitem 1-6）: 合格");
    expect(r.status).toBe(0);
  });

  it("is_error が true で claude が失敗したら、claude の終了コード", () => {
    const r = run(["1", "1-6"], { FAKE_CLAUDE_JSON: errored("success"), FAKE_CLAUDE_CODE: "5" });
    expect(r.status).toBe(5);
  });
});

describe.skipIf(!hasBash)("run-stage.sh の core.lock とリモートの main の比較（L317）", () => {
  let base = "";
  let product = "";
  let other = "";
  let bin = "";
  const env = {
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env } }).trim();
  const commit = (cwd: string, file: string, text: string) => {
    writeFileSync(join(cwd, file), text);
    git(cwd, ["add", file]);
    git(cwd, ["commit", "-q", "-m", `change ${file}`]);
  };

  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), "run-stage-lock-"));
    const remote = join(base, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    product = join(base, "product");
    execFileSync("git", ["init", "-q", "-b", "main", product]);
    commit(product, "core.lock", '{ "commit": "a" }\n');
    git(product, ["remote", "add", "origin", remote]);
    git(product, ["push", "-q", "origin", "main"]);
    // リモートの main だけ core.lock を進める
    other = join(base, "other");
    execFileSync("git", ["clone", "-q", remote, other]);
    commit(other, "core.lock", '{ "commit": "b" }\n');
    git(other, ["push", "-q", "origin", "main"]);
    // 配布後と同じ位置に置く（追跡しない）
    cpSync(join(CORE_ROOT, "claude"), join(product, ".claude"), { recursive: true });
    cpSync(
      join(CORE_ROOT, "scripts", "run-stage.sh"),
      join(product, ".ccsdd", "scripts", "run-stage.sh"),
    );
    writeFileSync(join(product, ".git", "info", "exclude"), ".claude/\n.ccsdd/\nfake-bin/\n");
    bin = fakeClaudeBin(product);
  });

  afterAll(() => {
    if (base) rmSync(base, { recursive: true, force: true });
  });

  function run(extraEnv: Record<string, string> = {}) {
    const r = spawnSync("bash", [".ccsdd/scripts/run-stage.sh", "1", "ccsdd-gate", "1-8"], {
      cwd: product,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_CLAUDE_JSON: SUCCESS,
        FAKE_CLAUDE_CODE: "0",
        ...extraEnv,
      },
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  }

  it("CCSDD_DRY_RUN=1 では比べない", () => {
    const r = run({ CCSDD_DRY_RUN: "1" });
    expect(r.status).toBe(0);
    expect(r.err).not.toContain("core.lock");
    expect(r.err).not.toContain("git fetch");
  });

  it("表示中のブランチがリモートの main に含まれ、core.lock が違えば、切り替えのコマンドを表示して 2 で止まる", () => {
    const r = run({ FAKE_CLAUDE_CODE: "5" });
    expect(r.status).toBe(2);
    expect(r.err).toContain("手元の core.lock がリモートの main と違う");
    expect(r.err).toContain("git switch main");
    expect(r.err).toContain("git pull --ff-only origin main");
    expect(r.out).not.toContain("結果:");
  });

  it("取得に失敗したら、警告して起動を続ける", () => {
    const url = git(product, ["remote", "get-url", "origin"]);
    git(product, ["remote", "set-url", "origin", join(base, "missing.git")]);
    try {
      const r = run();
      expect(r.err).toContain("git fetch origin main に失敗した");
      expect(r.out).toContain("結果: success");
      expect(r.status).toBe(0);
    } finally {
      git(product, ["remote", "set-url", "origin", url]);
    }
  });

  it("表示中のブランチがリモートの main に含まれなければ、main を取り込むよう警告して起動を続ける", () => {
    git(product, ["switch", "-q", "-c", "stage-1"]);
    commit(product, "work.md", "作業\n");
    const r = run();
    expect(r.err).toContain("手元の core.lock がリモートの main と違う");
    expect(r.err).toContain("main の core を取り込んでいない");
    expect(r.out).toContain("結果: success");
    expect(r.status).toBe(0);
  });

  it("main に切り替えて最新にすれば、警告なしで起動する", () => {
    git(product, ["switch", "-q", "main"]);
    git(product, ["pull", "-q", "--ff-only", "origin", "main"]);
    const r = run();
    expect(r.err).not.toContain("core.lock");
    expect(r.err).not.toContain("警告");
    expect(r.status).toBe(0);
  });
});

describe.skipIf(!hasBash)("run-stage.sh の段階 3〜6 の小項目の機械チェック（偽の claude）", () => {
  let product = "";
  let bin = "";

  beforeAll(() => {
    product = mkdtempSync(join(tmpdir(), "run-stage-fe-be-"));
    execFileSync("git", ["init", "-q", product]);
    for (const fixture of ["todo-fe-pass", "todo-be-pass"]) {
      cpSync(join(CORE_ROOT, "gate-checker", "test", "fixtures", fixture), product, {
        recursive: true,
      });
    }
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
    bin = fakeClaudeBin(product);
  });

  afterAll(() => {
    if (product) rmSync(product, { recursive: true, force: true });
  });

  function run(args: string[]) {
    const r = spawnSync("bash", [".ccsdd/scripts/run-stage.sh", ...args], {
      cwd: product,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_CLAUDE_CODE: "0",
        FAKE_CLAUDE_JSON: SUCCESS,
        // 入力記録の固定先をネットワークから取得しない（取得元を無いディレクトリにする）
        CCSDD_INPUTS_BASE_URL: `${join(product, "no-remote").replace(/\\/g, "/")}/`,
      },
    });
    return { status: r.status, out: r.stdout };
  }

  it("JSON の成果物の小項目（3-6）を機械チェックする", () => {
    const r = run(["3", "3-6"]);
    expect(r.out).toContain("機械チェック（gate-check --stage 3 --subitem 3-6）: 合格");
    expect(r.out).toContain("3-6 モックデータ");
    expect(r.status).toBe(0);
  });

  it("OpenAPI の成果物の小項目（4-5）を機械チェックする（固定先が無く DRQ が未解決なら 4）", () => {
    const r = run(["4", "4-5"]);
    expect(r.out).toContain("機械チェック（gate-check --stage 4 --subitem 4-5）: 不合格");
    expect(r.out).toContain("id.unresolved");
    expect(r.status).toBe(4);
  });

  it("入力記録の小項目（3-2、6-1）を機械チェックする（固定先を取得できなければ 4）", () => {
    for (const [stage, subitem] of [
      ["3", "3-2"],
      ["6", "6-1"],
    ]) {
      const r = run([stage as string, subitem as string]);
      expect(r.out).toContain(`${subitem} 入力記録`);
      expect(r.out).toContain("inputs.fetch.failed");
      expect(r.status).toBe(4);
    }
  });

  it("成果物の無い小項目（3-5 の Issue）は対象外", () => {
    const r = run(["3", "3-5"]);
    expect(r.out).toContain("機械チェック: 対象外（3-5 は成果物の小項目ではない）");
    expect(r.status).toBe(0);
  });

  it("6-4 にブランチを渡した起動は、小項目の機械チェックを行わず対象外と表示する（L226）", () => {
    for (const args of [
      ["6", "6-4", "ブランチ: issue-12"],
      ["6", "6-4", "ブランチ:", "stage-3"],
    ]) {
      const r = run(args);
      expect(r.out).toContain(
        "機械チェック: 対象外（引数「ブランチ:」の 6-4 は成果物を書かない起動。L226）",
      );
      expect(r.out).not.toContain("gate-check --stage 6 --subitem 6-4");
      expect(r.status).toBe(0);
    }
  });

  it("宣言と一致しない引数の 6-4 は、小項目の機械チェックを行う（L226）", () => {
    for (const args of [
      ["6", "6-4"],
      ["6", "6-4", "補足 ブランチ: issue-12"],
      ["6", "6-4", "ブランチ:issue-12"],
    ]) {
      const r = run(args);
      expect(r.out).toContain("機械チェック（gate-check --stage 6 --subitem 6-4）");
      expect(r.out).not.toContain("機械チェック: 対象外");
    }
  });
});
