// PR ごとの検査（--pr-check）と、判定記録の対象のコミットの検査（L188、L189、L191）を、一時の git リポジトリで確かめる。

import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { git, runGit } from "../src/git.ts";
import { formatPrCheck, runPrCheck, stageOfPath, summaryMarkdown } from "../src/pr-check.ts";
import {
  cleanup,
  copyFixture,
  edit,
  errorCodes,
  gate,
  omittedRecord,
  RULES_DIR,
  read,
  tempDir,
  write,
} from "./helpers.ts";

afterEach(cleanup);

function sh(root: string, args: string[]): string {
  const r = runGit(root, ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  if (!r.ok) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString("utf8").trim();
}

function commitAll(root: string, message: string): string {
  sh(root, ["add", "-A"]);
  sh(root, ["commit", "-q", "--allow-empty", "-m", message]);
  return sh(root, ["rev-parse", "HEAD"]);
}

/** 判定記録の「対象」のコミットを commit にする */
function setTarget(root: string, stage: number, commit: string): void {
  const rel = `gates/gate-${stage}.md`;
  write(root, rel, read(root, rel).replace(/\b[0-9a-f]{40}\b/g, commit));
}

/**
 * todo-pass（段階 1・2 の判定済み）を、判定の PR のマージの後の main として git にする。
 * 成果物のコミットを判定記録の「対象」にして、判定記録を別のコミットにする。
 */
function judgedRepo(): { root: string; docs: string; main: string } {
  const root = copyFixture("todo-pass");
  sh(root, ["init", "-q", "-b", "main"]);
  sh(root, ["config", "core.autocrlf", "false"]);
  write(root, "core.lock", "{}\n");
  const docs = commitAll(root, "docs");
  setTarget(root, 1, docs);
  setTarget(root, 2, docs);
  const main = commitAll(root, "gates");
  return { root, docs, main };
}

/** 段階 2 の引き渡し物に、判定記録に無いパスを足した完了条件（core への追従で完了条件が変わった場合） */
function stricterRules(): string {
  const dir = tempDir();
  cpSync(RULES_DIR, dir, { recursive: true });
  const file = join(dir, "stage-2.json");
  const rules = JSON.parse(readFileSync(file, "utf8"));
  rules.record.handoff.push("docs/02-ux/extra.md");
  writeFileSync(file, JSON.stringify(rules), "utf8");
  return dir;
}

const check = (
  root: string,
  base: string,
  extra: { branch?: string; toMain?: boolean; rulesDir?: string } = {},
) => runPrCheck({ root, rulesDir: extra.rulesDir ?? RULES_DIR, base, ...extra });

describe("判定記録の対象のコミット（L191）", () => {
  it("対象のコミットの後に段階の成果物が変わっていなければ合格", () => {
    const { root } = judgedRepo();
    for (const stage of [1, 2]) {
      const { result } = runGateRecord(root, stage);
      expect(errorCodes(result)).toEqual([]);
    }
  });

  it("対象のコミットの後に段階の成果物を変えると不合格。ほかの段階の成果物とコードは問わない", () => {
    const { root } = judgedRepo();
    edit(root, "docs/02-ux/mvp.md", /$/, "\n");
    commitAll(root, "mvp");
    write(root, "src/app.ts", "export {};\n");
    expect(errorCodes(runGateRecord(root, 2).result)).toEqual(["record.target.changed"]);
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual([]);
  });

  it("未コミットの変更と未追跡のファイルも差に数える", () => {
    const { root } = judgedRepo();
    write(root, "docs/01-planning/memo.md", "# メモ\n");
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual(["record.target.changed"]);
  });

  it("対象のコミットが無いか、HEAD の履歴に無い（squash でマージした）と不合格", () => {
    const { root, docs } = judgedRepo();
    setTarget(root, 1, "0123456789abcdef0123456789abcdef01234567");
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual(["record.target.commit"]);
    // 対象のコミットを含まない履歴（squash の後の main）
    sh(root, ["checkout", "-q", "--orphan", "squashed"]);
    setTarget(root, 1, docs);
    commitAll(root, "squash");
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual(["record.target.commit"]);
  });

  it("git 管理外のルートでは検査しない", () => {
    const root = copyFixture("todo-pass");
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual([]);
  });

  it("作業ツリーのトップでないルート（別のリポジトリの中の試験の資材）では検査しない", () => {
    const top = tempDir();
    sh(top, ["init", "-q", "-b", "main"]);
    const root = join(top, "fixture");
    cpSync(copyFixture("todo-pass"), root, { recursive: true });
    commitAll(top, "fixture");
    expect(errorCodes(runGateRecord(root, 1).result)).toEqual([]);
  });
});

describe("PR ごとの成果物と判定記録の検査（--pr-check。L188）", () => {
  it("差分のパスから段階を求める", () => {
    expect(stageOfPath("docs/02-ux/stories/US-1.feature")).toEqual({ stage: 2, kind: "docs" });
    expect(stageOfPath("docs/10-test/a.md")).toEqual({ stage: 10, kind: "docs" });
    expect(stageOfPath("gates/gate-12.result.json")).toEqual({ stage: 12, kind: "record" });
    expect(stageOfPath("gates/gate-2.md")).toEqual({ stage: 2, kind: "record" });
    for (const p of ["docs/decisions-local.md", "docs/00-x/a.md", "gates/gate-13.md", "src/a.ts"]) {
      expect(stageOfPath(p)).toBeNull();
    }
  });

  it("成果物を変えない追従の PR: 完了条件に不合格の判定済みの段階は警告で、失敗にしない", () => {
    const { root, main } = judgedRepo();
    sh(root, ["switch", "-q", "-c", "chore/sync-core"]);
    write(root, "core.lock", '{"commit":"new"}\n');
    commitAll(root, "sync");
    const r = check(root, main, {
      branch: "chore/sync-core",
      toMain: true,
      rulesDir: stricterRules(),
    });
    expect(r.changedStages).toEqual([]);
    expect(r.stages.map((s) => [s.stage, s.level])).toEqual([
      [1, "pass"],
      [2, "warn"],
    ]);
    expect(r.passed).toBe(true);
    expect(r.postGate).toEqual([]);
  });

  it("作業ブランチ stage-<n> の段階と、PR が変えた段階の不合格は失敗", () => {
    const { root, main } = judgedRepo();
    const rulesDir = stricterRules();
    sh(root, ["switch", "-q", "-c", "stage-2"]);
    commitAll(root, "empty");
    expect(check(root, main, { branch: "stage-2", toMain: true, rulesDir }).stages[1]?.level).toBe(
      "fail",
    );
    // 判定記録だけを変えた PR も、その段階を変えた
    edit(root, "gates/gate-2.md", "- 理由: ", "- 理由: 再確認。");
    commitAll(root, "record");
    const r = check(root, main, { branch: "fix/x", toMain: true, rulesDir });
    expect(r.changedStages).toEqual([2]);
    expect(r.stages[1]?.level).toBe("fail");
    expect(r.passed).toBe(false);
  });

  it("判定記録が無く、作業ブランチの段階でもなければ検査しない", () => {
    const { root, main } = judgedRepo();
    sh(root, ["switch", "-q", "-c", "stage-3"]);
    write(root, "docs/03-ui/screens/SCR-1.md", "# SCR-1\n");
    commitAll(root, "s3");
    const r = check(root, main, { branch: "chore/x" });
    expect(r.stages.map((s) => s.stage)).toEqual([1, 2]);
    expect(r.changedStages).toEqual([3]);
  });

  it("GitHub Actions の PR の checkout（refs/pull/<n>/merge）: HEAD^1 を起点にして対象のコミットが読める", () => {
    const { root, main } = judgedRepo();
    // 再判定の PR: 成果物を作り直し、判定記録の対象をそのコミットにする
    sh(root, ["switch", "-q", "-c", "stage-2"]);
    edit(root, "docs/02-ux/mvp.md", /$/, "\n");
    const rebuilt = commitAll(root, "docs: 2-4 MVP スライス");
    setTarget(root, 2, rebuilt);
    commitAll(root, "docs: GATE-2 判定記録");
    // main が先に進んだ後のマージコミット（GitHub が作る merge ref と同じ形）
    sh(root, ["switch", "-q", "main"]);
    write(root, "README.md", "x\n");
    commitAll(root, "readme");
    sh(root, ["switch", "-q", "--detach", "main"]);
    sh(root, ["merge", "-q", "--no-ff", "--no-edit", "stage-2"]);
    expect(git(root, ["rev-parse", "HEAD^1"])).not.toBe(main);
    const r = check(root, "HEAD^1", { branch: "stage-2", toMain: true });
    expect(r.changedStages).toEqual([2]);
    expect(r.stages.map((s) => [s.stage, s.level])).toEqual([
      [1, "pass"],
      [2, "pass"],
    ]);
    expect(r.passed).toBe(true);
  });

  it("main への push: push の前のコミットを起点にする", () => {
    const { root, docs, main } = judgedRepo();
    expect(check(root, docs).changedStages).toEqual([1, 2]);
    expect(check(root, main).changedStages).toEqual([]);
  });

  it("省略の判定記録を複数足す PR（作業ブランチ gate-omitted）は合格し、後の PR でも、その段階を失敗にも再判定の警告にもしない（L469）", () => {
    const { root, main } = judgedRepo();
    const omitted = [4, 5, 8, 9, 10, 11];
    sh(root, ["switch", "-q", "-c", "gate-omitted"]);
    for (const stage of omitted) write(root, `gates/gate-${stage}.md`, omittedRecord(stage));
    commitAll(root, "docs: 省略する段階の判定記録");
    const r = check(root, main, { branch: "gate-omitted", toMain: true });
    expect(r.changedStages).toEqual(omitted);
    expect(r.stages.map((s) => [s.stage, s.level])).toEqual(
      [1, 2, ...omitted].map((stage) => [stage, "pass"]),
    );
    expect(r.postGate).toEqual([]);
    expect(r.passed).toBe(true);
    // マージコミットで main に入れた後の、ほかの段階の成果物を変える PR
    sh(root, ["switch", "-q", "main"]);
    sh(root, ["merge", "-q", "--no-ff", "--no-edit", "gate-omitted"]);
    const merged = sh(root, ["rev-parse", "HEAD"]);
    sh(root, ["switch", "-q", "-c", "stage-3"]);
    write(root, "docs/03-ui/design-brief.md", "# x\n");
    commitAll(root, "s3");
    const later = check(root, merged, { branch: "chore/x", toMain: true });
    expect(later.changedStages).toEqual([3]);
    expect(later.stages.map((s) => [s.stage, s.level])).toEqual(
      [1, 2, ...omitted].map((stage) => [stage, "pass"]),
    );
    expect(later.postGate).toEqual([]);
    expect(later.passed).toBe(true);
  });

  it("差分の起点が無ければ誤り（終了コード 2）", () => {
    const { root } = judgedRepo();
    expect(() => check(root, "0123456789abcdef0123456789abcdef01234567")).toThrow(/fetch-depth/);
    expect(run(["--pr-check", "--base", "nothing", "--root", root]).code).toBe(2);
  });
});

describe("判定の後の成果物の変更（--main。L189）", () => {
  it("判定済みの段階の成果物を変えて判定記録を変えない main への PR は失敗", () => {
    const { root, main } = judgedRepo();
    sh(root, ["switch", "-q", "-c", "issue-7"]);
    edit(root, "docs/01-planning/concept.md", /$/, "\n");
    write(root, "src/app.ts", "export {};\n");
    commitAll(root, "fix");
    const r = check(root, main, { branch: "issue-7", toMain: true });
    expect(r.postGate.map((f) => [f.code, f.file])).toEqual([
      ["pr.rejudge.required", "docs/01-planning/concept.md"],
    ]);
    expect(r.passed).toBe(false);
    // main への PR でなければ検査しない（stage-<n> への実装の PR）
    expect(check(root, main, { branch: "issue-7" }).postGateChecked).toBe(false);
  });

  it("コードだけの変更と、判定記録が base に無い段階の成果物の変更は対象外", () => {
    const { root, main } = judgedRepo();
    sh(root, ["switch", "-q", "-c", "chore/x"]);
    write(root, "src/app.ts", "export {};\n");
    write(root, "docs/03-ui/design-brief.md", "# x\n");
    commitAll(root, "code");
    const r = check(root, main, { branch: "chore/x", toMain: true });
    expect(r.postGate).toEqual([]);
    expect(r.passed).toBe(true);
  });
});

describe("--pr-check の CLI と GitHub Actions への出力", () => {
  it("警告は ::warning::、失敗は ::error:: の注釈にし、要約を GITHUB_STEP_SUMMARY に足す", () => {
    const { root, main } = judgedRepo();
    const rulesDir = stricterRules();
    sh(root, ["switch", "-q", "-c", "chore/sync-core"]);
    edit(root, "docs/01-planning/concept.md", /$/, "\n");
    commitAll(root, "sync");
    const summary = join(tempDir(), "summary.md");
    const previous = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = summary;
    try {
      const args = ["--pr-check", "--base", main, "--branch", "chore/sync-core", "--main"];
      const r = run([...args, "--github", "--root", root, "--rules-dir", rulesDir]);
      expect(r.code).toBe(1);
      expect(r.out).toContain(
        "::warning title=再判定が要る段階%3A GATE-2::段階 2（GATE-2 UX 承認）",
      );
      expect(r.out).toContain("::error title=GATE-1 が不合格::");
      expect(r.out).toMatch(
        /::error file=docs\/01-planning\/concept\.md,title=判定の後の成果物の変更::/,
      );
      expect(r.out).toContain("::group::段階 2 の検査の詳細");
      expect(r.out).toContain("結果: 不合格（再判定が要る段階: 2）");
      const md = readFileSync(summary, "utf8");
      expect(md).toContain("| 2 | 不合格（警告: 再判定が要る段階） |");
      expect(md).toContain("再判定が要る段階: 2。");
      // --github が無ければ注釈も要約も出さない
      const plain = run([...args, "--root", root, "--rules-dir", rulesDir]);
      expect(plain.out).not.toContain("::warning");
    } finally {
      if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = previous;
    }
  });

  it("注釈の値の改行と % をエスケープする", () => {
    const { root, main } = judgedRepo();
    const r = check(root, main, { rulesDir: stricterRules() });
    const text = formatPrCheck(r, { github: true });
    for (const line of text.split("\n").filter((l) => l.startsWith("::warning"))) {
      expect(line).not.toMatch(/[\r]/);
    }
    expect(summaryMarkdown(r)).toContain("## gate-check（成果物と判定記録）");
  });

  it.each([
    [["--base", "main"]],
    [["--pr-check"]],
    [["--pr-check", "--base", "main", "--stage", "1"]],
    [["--pr-check", "--base", "main", "--record"]],
  ])("引数の誤りは 2: %j", (args) => {
    expect(run([...args, "--root", tempDir()]).code).toBe(2);
  });
});

/** 判定記録の検査（--record、結果 JSON を書かない） */
const runGateRecord = (root: string, stage: number) => gate(root, stage, true);

function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
