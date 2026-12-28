import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  agentSkills,
  checkTarget,
  classifySources,
  hashContent,
  LOCK_FILE,
  type Lock,
  listSources,
  main,
  type RepoType,
  sanitizeUrl,
  skillStages,
  syncCore,
  TYPES,
} from "../sync-core.ts";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const created: string[] = [];

function target(): string {
  const dir = mkdtempSync(join(tmpdir(), "sync-core-"));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const readLock = (dir: string) => JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")) as Lock;
const now = new Date("2026-11-09T00:00:00Z");
const gitIn = (dir: string, args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
/** 対象リポジトリで配布したファイルをコミットの対象にする（--check は git の index に無いファイルを missing にする） */
const stageAll = (dir: string) => gitIn(dir, ["add", "-A"]);

const silent = (fn: () => number) => {
  const log = console.log;
  const error = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.error = error;
  }
};

describe("syncCore", () => {
  it("配布対象を HEAD の内容でコピーし、core.lock に種類、commit、hash を書く", () => {
    const dir = target();
    const { lock, actions, conflicts } = syncCore({
      coreRoot: CORE_ROOT,
      target: dir,
      type: "spec",
      now,
    });
    const sources = listSources(CORE_ROOT, "HEAD", "spec");
    expect(sources.length).toBeGreaterThan(0);
    expect(conflicts).toBe(false);
    expect(actions.every((a) => a.action === "added")).toBe(true);
    expect(lock.type).toBe("spec");
    expect(lock.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(lock.syncedAt).toBe("2026-11-09T00:00:00.000Z");
    expect(readLock(dir)).toEqual(lock);
    for (const f of lock.files) {
      expect(hashContent(readFileSync(join(dir, f.path)))).toBe(f.sha256);
    }
    // core の内部向けのファイルは配布しない
    expect(lock.files.some((f) => f.source.startsWith("gate-checker/src/"))).toBe(false);
    expect(lock.files.some((f) => f.source === "docs/explanation/decisions-local.md")).toBe(false);
    expect(lock.files.some((f) => f.source === "docs/README.md")).toBe(false);
    expect(lock.files.some((f) => f.source.startsWith("docs/reference/ecosystem/"))).toBe(false);
    expect(lock.files.some((f) => f.source.startsWith("docs/explanation/"))).toBe(false);
    // 工程定義書の共通の進め方と、gate-checker リファレンスは配布する（L112、L113）
    expect(lock.files.some((f) => f.source === "docs/reference/process/common.md")).toBe(true);
    expect(lock.files.some((f) => f.source === "docs/reference/tools/gate-checker.md")).toBe(true);
  });

  it("再実行: 変更されていないファイルは更新し、ローカルの変更は残して報告する", () => {
    const dir = target();
    const first = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    const [a, b] = first.lock.files;
    if (!a || !b) throw new Error("配布対象が 2 件未満");

    // a: 古い版をコピーした状態（lock の hash と内容が一致したまま古い）
    writeFileSync(join(dir, a.path), "old\n");
    const lock = readLock(dir);
    const entry = lock.files.find((f) => f.path === a.path);
    if (entry) entry.sha256 = hashContent(Buffer.from("old\n"));
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify(lock));
    // b: ローカルで変更した状態
    writeFileSync(join(dir, b.path), "local change\n");

    const second = syncCore({ coreRoot: CORE_ROOT, target: dir, now });
    const actionOf = (p: string) => second.actions.find((x) => x.path === p)?.action;
    expect(actionOf(a.path)).toBe("updated");
    expect(actionOf(b.path)).toBe("skipped");
    expect(second.conflicts).toBe(true);
    expect(readFileSync(join(dir, b.path), "utf8")).toBe("local change\n");

    const third = syncCore({ coreRoot: CORE_ROOT, target: dir, force: true, now });
    expect(third.actions.find((x) => x.path === b.path)?.action).toBe("overwritten");
    expect(hashContent(readFileSync(join(dir, b.path)))).toBe(b.sha256);
  });

  it("core から消えたファイルは、変更が無ければ削除し、変更があれば残す", () => {
    const dir = target();
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    const lock = readLock(dir);
    writeFileSync(join(dir, ".claude/old.md"), "old\n");
    writeFileSync(join(dir, ".claude/edited.md"), "edited\n");
    lock.files.push(
      {
        path: ".claude/old.md",
        source: "claude/old.md",
        sha256: hashContent(Buffer.from("old\n")),
      },
      { path: ".claude/edited.md", source: "claude/edited.md", sha256: "0".repeat(64) },
    );
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify(lock));

    const result = syncCore({ coreRoot: CORE_ROOT, target: dir, now });
    expect(result.actions.find((x) => x.path === ".claude/old.md")?.action).toBe("removed");
    expect(result.actions.find((x) => x.path === ".claude/edited.md")?.action).toBe("kept");
    expect(existsSync(join(dir, ".claude/old.md"))).toBe(false);
    expect(existsSync(join(dir, ".claude/edited.md"))).toBe(true);
  });

  it("--dry-run は書き込まない", () => {
    const dir = target();
    const result = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "fe", dryRun: true, now });
    expect(result.actions.length).toBeGreaterThan(0);
    expect(result.lock.type).toBe("fe");
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  it("core.lock の ref は省略時もブランチ名かコミットで、HEAD のままにしない", () => {
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: target(), type: "spec", now });
    expect(lock.ref).not.toBe("HEAD");
    expect(lock.ref.length).toBeGreaterThan(0);
    const pinned = syncCore({
      coreRoot: CORE_ROOT,
      target: target(),
      type: "spec",
      ref: lock.commit,
      now,
    });
    expect(pinned.lock.ref).toBe(lock.commit);
  });

  it("実行権限のあるファイルを core.lock に記録し、git の index に 100755 で載せる", () => {
    const dir = target();
    execFileSync("git", ["init", "-q", dir]);
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    const runStage = lock.files.find((f) => f.path === ".ccsdd/scripts/run-stage.sh");
    expect(runStage?.executable).toBe(true);
    expect(lock.files.filter((f) => f.executable).map((f) => f.path)).toEqual([
      ".ccsdd/scripts/run-stage.sh",
    ]);
    const staged = gitIn(dir, ["ls-files", "-s", "--", runStage?.path ?? ""]);
    expect(staged.startsWith("100755 ")).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(join(dir, ".ccsdd/scripts/run-stage.sh")).mode & 0o111).not.toBe(0);
    }
  });

  it("CRLF に変わっても同じ hash になる", () => {
    expect(hashContent(Buffer.from("a\r\nb\r\n"))).toBe(hashContent(Buffer.from("a\nb\n")));
  });

  it("remote の URL から認証情報を除く", () => {
    expect(sanitizeUrl("https://user:token@github.com/k3-ccsdd-ecosystem/core.git")).toBe(
      "https://github.com/k3-ccsdd-ecosystem/core.git",
    );
    expect(sanitizeUrl("git@github.com:k3-ccsdd-ecosystem/core.git")).toBe(
      "git@github.com:k3-ccsdd-ecosystem/core.git",
    );
  });
});

describe("雛形の種類（--type）と core.lock の type", () => {
  it("初回は --type が必須で、未知の種類は誤り（終了コード 2）", () => {
    const dir = target();
    expect(() => syncCore({ coreRoot: CORE_ROOT, target: dir, now })).toThrow(/--type/);
    expect(silent(() => main(["--target", dir]))).toBe(2);
    expect(silent(() => main(["--target", dir, "--type", "web"]))).toBe(2);
    expect(silent(() => main(["--target", dir, "--type", "fe", "--dry-run"]))).toBe(0);
    expect(silent(() => main(["--target", dir, "--type", "app", "--dry-run"]))).toBe(0);
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  it("2 回目からは core.lock の type を使い、違う --type は誤り（配布も照合も）", () => {
    const dir = target();
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "be", now });
    expect(syncCore({ coreRoot: CORE_ROOT, target: dir, now }).lock.type).toBe("be");
    expect(() => syncCore({ coreRoot: CORE_ROOT, target: dir, type: "fe", now })).toThrow(
      /core\.lock の type（be）/,
    );
    expect(silent(() => main(["--target", dir, "--type", "spec"]))).toBe(2);
    expect(checkTarget(dir).type).toBe("be");
    expect(checkTarget(dir, "be").problems).toEqual([]);
    expect(() => checkTarget(dir, "fe")).toThrow(/core\.lock の type（be）/);
    expect(silent(() => main(["--target", dir, "--check", "--type", "fe"]))).toBe(2);
    expect(silent(() => main(["--target", dir, "--check", "--type", "be"]))).toBe(0);
  });

  it("type の無い core.lock（種類で分ける前の版）は spec とみなし、配り直すと type: spec を書く", () => {
    const dir = target();
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    const { type: _, ...legacy } = readLock(dir);
    writeFileSync(join(dir, LOCK_FILE), `${JSON.stringify(legacy, null, 2)}\n`);

    expect(checkTarget(dir)).toMatchObject({ type: "spec", problems: [] });
    expect(() => checkTarget(dir, "fe")).toThrow(/type の無い core\.lock は spec/);
    expect(() => syncCore({ coreRoot: CORE_ROOT, target: dir, type: "be", now })).toThrow();

    const resynced = syncCore({ coreRoot: CORE_ROOT, target: dir, now });
    expect(resynced.actions.every((a) => a.action === "unchanged")).toBe(true);
    expect(readLock(dir)).toEqual({ ...legacy, type: "spec" });
  });

  it("core.lock の type が未知なら、配布も照合も誤り", () => {
    const dir = target();
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ ...readLock(dir), type: "web" }));
    expect(() => checkTarget(dir)).toThrow(/type が不明/);
    expect(() => syncCore({ coreRoot: CORE_ROOT, target: dir, now })).toThrow(/type が不明/);
    expect(silent(() => main(["--target", dir, "--check"]))).toBe(2);
  });
});

/** 種類ごとの配布物を確かめる、段階 1〜6 の資材の名前（docs/explanation/decisions-local.md の L33、L36、L94）を持つ偽の core */
function fakeCore(): string {
  const root = target();
  const skill = (name: string, stage: string) =>
    `---\nname: ${name}\ndescription: ${name}\nmetadata:\n  ccsdd-stage: "${stage}"\n  ccsdd-subitems: "x"\n---\n\n# ${name}\n`;
  const agent = (name: string, skills: string[]) =>
    `---\nname: ${name}\ndescription: ${name}\ntools: Read\nmodel: inherit\n${skills.length > 0 ? `skills:\n${skills.map((s) => `  - ${s}\n`).join("")}` : ""}---\n\n# ${name}\n`;
  const files: Record<string, string> = {
    "claude/settings.json": '{"type":"spec"}\n',
    "claude/settings.fe.json": '{"type":"fe"}\n',
    "claude/settings.be.json": '{"type":"be"}\n',
    "claude/settings.infra.json": '{"type":"infra"}\n',
    "claude/settings.app.json": '{"type":"app"}\n',
    "claude/rules/language.md": "rule\n",
    // ccsdd-gate は metadata に関わらず全種類に配る（L90）
    "claude/skills/ccsdd-gate/SKILL.md": skill("ccsdd-gate", "1 2"),
    "claude/skills/ccsdd-planning/SKILL.md": skill("ccsdd-planning", "1"),
    "claude/skills/ccsdd-ux-design/SKILL.md": skill("ccsdd-ux-design", "2"),
    "claude/skills/ccsdd-inputs/SKILL.md": skill("ccsdd-inputs", "3 4 6 7"),
    "claude/skills/ccsdd-issues/SKILL.md": skill("ccsdd-issues", "3 5 6"),
    "claude/skills/ccsdd-implement/SKILL.md": skill("ccsdd-implement", "3 5 6"),
    "claude/skills/ccsdd-implement/plan.md": "skill の補助ファイル\n",
    "claude/skills/ccsdd-ui-mock/SKILL.md": skill("ccsdd-ui-mock", "3"),
    "claude/skills/ccsdd-api-contract/SKILL.md": skill("ccsdd-api-contract", "4"),
    "claude/skills/ccsdd-backend/SKILL.md": skill("ccsdd-backend", "5"),
    "claude/skills/ccsdd-integration/SKILL.md": skill("ccsdd-integration", "6"),
    "claude/skills/ccsdd-nfr/SKILL.md": skill("ccsdd-nfr", "7"),
    "claude/skills/ccsdd-pipeline/SKILL.md": skill("ccsdd-pipeline", "8"),
    "claude/skills/ccsdd-alert-test/SKILL.md": skill("ccsdd-alert-test", "9"),
    "claude/skills/ccsdd-test-result/SKILL.md": skill("ccsdd-test-result", "10"),
    "claude/skills/ccsdd-security-cost/SKILL.md": skill("ccsdd-security-cost", "11"),
    "claude/skills/ccsdd-release/SKILL.md": skill("ccsdd-release", "12"),
    "claude/skills/ccsdd-later/SKILL.md": skill("ccsdd-later", "13"),
    "claude/agents/reviewer.md": agent("reviewer", []),
    "claude/agents/planner.md": agent("planner", ["ccsdd-planning"]),
    "claude/agents/ux-designer.md": agent("ux-designer", ["ccsdd-ux-design"]),
    "claude/agents/ui-designer.md": agent("ui-designer", [
      "ccsdd-inputs",
      "ccsdd-ui-mock",
      "ccsdd-issues",
      "ccsdd-implement",
    ]),
    "claude/agents/api-designer.md": agent("api-designer", ["ccsdd-inputs", "ccsdd-api-contract"]),
    "claude/agents/infra-designer.md": agent("infra-designer", ["ccsdd-inputs", "ccsdd-nfr"]),
    "claude/agents/be-developer.md": agent("be-developer", [
      "ccsdd-issues",
      "ccsdd-implement",
      "ccsdd-backend",
    ]),
    "claude/agents/fe-developer.md": agent("fe-developer", [
      "ccsdd-inputs",
      "ccsdd-issues",
      "ccsdd-implement",
      "ccsdd-integration",
      "ccsdd-gate",
    ]),
    "templates/common/gate.md": "gate\n",
    "templates/common/issue.md": "issue\n",
    "templates/spec/02-ux/mvp.md": "mvp\n",
    "templates/fe/03-ui/components.md": "components\n",
    "templates/be/04-api/openapi.yaml": "openapi: 3.1.0\n",
    "templates/infra/07-nfr/requirements.md": "requirements\n",
    "gate-checker/dist/gate-check.mjs": "// dist\n",
    "gate-checker/rules/stage-3.json": "{}\n",
    "gate-checker/rules/stage-4.json": "{}\n",
    // app 用の規則（L474）: app にだけ、同じ名前の全種類の規則の代わりに配る
    "gate-checker/rules-app/stage-3.json": '{"app":true}\n',
    "gate-checker/src/run.ts": "// src\n",
    "docs/reference/process/ids.md": "ids\n",
    "docs/reference/process/gates.md": "gates\n",
    "docs/reference/tools/gate-checker.md": "reference\n",
    "docs/reference/process/plan-path-criteria.md": "criteria\n",
    "docs/reference/process/common.md": "common\n",
    "docs/reference/process/stages/stage-03.md": "stage 3\n",
    "docs/how-to/common.md": "how-to common\n",
    "docs/how-to/stages/stage-03.md": "how-to stage 3\n",
    "docs/how-to/maintain.md": "maintain\n",
    "docs/reference/ecosystem/functions.md": "functions\n",
    "docs/README.md": "index\n",
    "docs/explanation/decisions-local.md": "decisions\n",
    "docs/explanation/overview.md": "overview\n",
    "scripts/run-stage.sh": "#!/usr/bin/env bash\n",
    // 1 つの種類だけに配るスクリプト（段階 11 の単価の取得は infra だけ。L359）
    "scripts/aws-price.mjs": "// price\n",
    "scripts/sync-core.ts": "// sync\n",
    // 輸入物（L175）: 置き場のディレクトリ名で種類を決め、輸入の記録は配らない（L176）
    "vendored/vendored.lock": "{}\n",
    "vendored/common/skills/ext-common/SKILL.md": "---\nname: ext-common\n---\n",
    "vendored/common/skills/ext-common/LICENSE": "license\n",
    "vendored/fe/skills/ext-fe/SKILL.md": "---\nname: ext-fe\n---\n",
    "vendored/fe/skills/ext-fe/LICENSE.txt": "license\n",
    "vendored/fe/skills/ext-fe/references/a.md": "a\n",
    "vendored/web/skills/ext-web/SKILL.md": "---\nname: ext-web\n---\n",
  };
  execFileSync("git", ["init", "-q", root]);
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), content);
  }
  gitIn(root, ["add", "-A"]);
  gitIn(root, ["update-index", "--chmod=+x", "scripts/run-stage.sh"]);
  commitIn(root, "fake core");
  return root;
}

/** 偽の core の index をコミットする（add は呼ぶ側で行う。add -A は Linux で run-stage.sh の実行権限を戻す） */
function commitIn(dir: string, message: string): void {
  gitIn(dir, [
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "-m",
    message,
  ]);
}

/** 全種類に配る配布物（L90） */
const COMMON = [
  ".ccsdd/docs/reference/tools/gate-checker.md",
  ".ccsdd/docs/reference/process/gates.md",
  ".ccsdd/docs/reference/process/ids.md",
  ".ccsdd/docs/reference/process/plan-path-criteria.md",
  ".ccsdd/docs/reference/process/common.md",
  ".ccsdd/docs/reference/process/stages/stage-03.md",
  ".ccsdd/docs/how-to/common.md",
  ".ccsdd/docs/how-to/stages/stage-03.md",
  ".ccsdd/gate-checker/dist/gate-check.mjs",
  // stage-3.json は、app には app 用の規則、ほかの種類には全種類の規則を配る
  ".ccsdd/gate-checker/rules/stage-3.json",
  ".ccsdd/gate-checker/rules/stage-4.json",
  ".ccsdd/scripts/run-stage.sh",
  ".ccsdd/templates/common/gate.md",
  ".ccsdd/templates/common/issue.md",
  ".claude/agents/reviewer.md",
  ".claude/rules/language.md",
  ".claude/settings.json",
  ".claude/skills/ccsdd-gate/SKILL.md",
  ".claude/skills/ext-common/LICENSE",
  ".claude/skills/ext-common/SKILL.md",
];
/** 種類ごとに配る配布物（docs/reference/ecosystem/sync-core.md の「配布物」）。spec・fe・be・infra は app を足す前と同じ */
const BY_BASE_TYPE: Record<Exclude<RepoType, "app">, string[]> = {
  spec: [
    ".ccsdd/templates/spec/02-ux/mvp.md",
    ".claude/agents/planner.md",
    ".claude/agents/ux-designer.md",
    ".claude/skills/ccsdd-planning/SKILL.md",
    ".claude/skills/ccsdd-ux-design/SKILL.md",
  ],
  fe: [
    ".ccsdd/templates/fe/03-ui/components.md",
    ".claude/agents/fe-developer.md",
    ".claude/agents/ui-designer.md",
    ".claude/skills/ccsdd-implement/SKILL.md",
    ".claude/skills/ccsdd-implement/plan.md",
    ".claude/skills/ccsdd-inputs/SKILL.md",
    ".claude/skills/ccsdd-integration/SKILL.md",
    ".claude/skills/ccsdd-issues/SKILL.md",
    ".claude/skills/ccsdd-ui-mock/SKILL.md",
    ".claude/skills/ext-fe/LICENSE.txt",
    ".claude/skills/ext-fe/SKILL.md",
    ".claude/skills/ext-fe/references/a.md",
  ],
  be: [
    ".ccsdd/templates/be/04-api/openapi.yaml",
    ".claude/agents/api-designer.md",
    ".claude/agents/be-developer.md",
    ".claude/skills/ccsdd-api-contract/SKILL.md",
    ".claude/skills/ccsdd-backend/SKILL.md",
    ".claude/skills/ccsdd-implement/SKILL.md",
    ".claude/skills/ccsdd-implement/plan.md",
    ".claude/skills/ccsdd-inputs/SKILL.md",
    ".claude/skills/ccsdd-issues/SKILL.md",
  ],
  infra: [
    ".ccsdd/scripts/aws-price.mjs",
    ".ccsdd/templates/infra/07-nfr/requirements.md",
    ".claude/agents/infra-designer.md",
    ".claude/skills/ccsdd-alert-test/SKILL.md",
    ".claude/skills/ccsdd-inputs/SKILL.md",
    ".claude/skills/ccsdd-nfr/SKILL.md",
    ".claude/skills/ccsdd-pipeline/SKILL.md",
    ".claude/skills/ccsdd-release/SKILL.md",
    ".claude/skills/ccsdd-security-cost/SKILL.md",
    ".claude/skills/ccsdd-test-result/SKILL.md",
  ],
};
/** app は fe と infra に配るもの（settings を除く。settings は COMMON の .claude/settings.json に app のファイルを配る。L472、L473） */
const BY_TYPE: Record<RepoType, string[]> = {
  ...BY_BASE_TYPE,
  app: [...new Set([...BY_BASE_TYPE.fe, ...BY_BASE_TYPE.infra])],
};

describe("種類ごとの配布物（偽の core）", () => {
  it.each(TYPES)(
    "%s: 共通の配布物と、その種類の段階の skill・subagent・テンプレート・settings",
    (type) => {
      const core = fakeCore();
      const sources = listSources(core, "HEAD", type);
      expect(sources.map((s) => s.path)).toEqual(
        [...COMMON, ...BY_TYPE[type]].sort((a, b) => a.localeCompare(b)),
      );
      // settings は種類ごとのファイルを .claude/settings.json に配る
      expect(sources.find((s) => s.path === ".claude/settings.json")?.source).toBe(
        type === "spec" ? "claude/settings.json" : `claude/settings.${type}.json`,
      );
      expect(sources.filter((s) => s.executable).map((s) => s.path)).toEqual([
        ".ccsdd/scripts/run-stage.sh",
      ]);
      // app 用の規則は app にだけ、同じ名前の全種類の規則の代わりに配る。同じ名前の app 用の規則の無い規則は全種類（L474）
      const ruleSource = (name: string) =>
        sources.find((s) => s.path === `.ccsdd/gate-checker/rules/${name}`)?.source;
      expect(ruleSource("stage-3.json")).toBe(
        type === "app" ? "gate-checker/rules-app/stage-3.json" : "gate-checker/rules/stage-3.json",
      );
      expect(ruleSource("stage-4.json")).toBe("gate-checker/rules/stage-4.json");

      const dir = target();
      execFileSync("git", ["init", "-q", dir]);
      const { lock } = syncCore({ coreRoot: core, target: dir, type, now });
      expect(lock.type).toBe(type);
      expect(
        lock.files.find((f) => f.path === ".ccsdd/gate-checker/rules/stage-3.json")?.source,
      ).toBe(ruleSource("stage-3.json"));
      expect(readFileSync(join(dir, ".ccsdd/gate-checker/rules/stage-3.json"), "utf8")).toBe(
        type === "app" ? '{"app":true}\n' : "{}\n",
      );
      expect(JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"))).toEqual({
        type,
      });
      stageAll(dir);
      expect(checkTarget(dir).problems).toEqual([]);
    },
  );

  it("段階 7〜12 の skill と単価の取得のスクリプトは infra と app だけに配り、種類の決まっていない段階（13 以降）だけの skill はどの種類にも配らない", () => {
    const core = fakeCore();
    for (const type of TYPES) {
      const sources = listSources(core, "HEAD", type).map((s) => s.source);
      const infraOrApp = type === "infra" || type === "app";
      expect(sources.some((s) => s.includes("ccsdd-nfr"))).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-pipeline"))).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-alert-test"))).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-test-result"))).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-security-cost"))).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-release"))).toBe(infraOrApp);
      expect(sources.includes("scripts/aws-price.mjs")).toBe(infraOrApp);
      expect(sources.some((s) => s.includes("ccsdd-later"))).toBe(false);
    }
  });

  it("app には、fe と infra の settings を配らず、fe と infra の両方に配るファイルを 1 回だけ配る（L472、L473）", () => {
    const core = fakeCore();
    const sources = listSources(core, "HEAD", "app");
    expect(sources.filter((s) => s.path === ".claude/settings.json").map((s) => s.source)).toEqual([
      "claude/settings.app.json",
    ]);
    expect(sources.filter((s) => s.source === "claude/skills/ccsdd-inputs/SKILL.md")).toHaveLength(
      1,
    );
    for (const type of ["spec", "fe", "be", "infra"] as const) {
      expect(
        listSources(core, "HEAD", type).some((s) => s.source === "claude/settings.app.json"),
      ).toBe(false);
    }
  });

  it("metadata.ccsdd-stage の無い skill は、配る種類を決められないため誤り", () => {
    const core = fakeCore();
    writeFileSync(
      join(core, "claude/skills/ccsdd-planning/SKILL.md"),
      "---\nname: ccsdd-planning\n---\n",
    );
    gitIn(core, ["add", "claude"]);
    commitIn(core, "no stage");
    expect(() => listSources(core, "HEAD", "spec")).toThrow(/ccsdd-stage/);
    const dir = target();
    expect(() => syncCore({ coreRoot: core, target: dir, type: "spec", now })).toThrow(
      /ccsdd-stage/,
    );
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  it("輸入物は .claude/skills/<skill 名>/ に配り、輸入の記録と種類の不明な置き場は配らない", () => {
    const core = fakeCore();
    const all = TYPES.flatMap((t) => listSources(core, "HEAD", t));
    expect(all.find((s) => s.path === ".claude/skills/ext-fe/SKILL.md")?.source).toBe(
      "vendored/fe/skills/ext-fe/SKILL.md",
    );
    expect(all.filter((s) => s.source.startsWith("vendored/web/"))).toEqual([]);
    expect(all.filter((s) => s.source === "vendored/vendored.lock")).toEqual([]);
  });

  it("輸入物の skill 名が claude/skills/ の skill 名と重なれば、配らずに誤り", () => {
    const core = fakeCore();
    mkdirSync(join(core, "vendored/common/skills/ccsdd-ui-mock"), { recursive: true });
    writeFileSync(join(core, "vendored/common/skills/ccsdd-ui-mock/SKILL.md"), "---\n---\n");
    gitIn(core, ["add", "vendored"]);
    commitIn(core, "collision");
    for (const type of TYPES) {
      expect(() => listSources(core, "HEAD", type)).toThrow(/ccsdd-ui-mock/);
    }
    const dir = target();
    expect(() => syncCore({ coreRoot: core, target: dir, type: "spec", now })).toThrow(/重なって/);
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
  });

  it("種類を変えるときは core.lock の type を書き換えて配り直すと、他の種類の配布物を消す", () => {
    const core = fakeCore();
    const dir = target();
    syncCore({ coreRoot: core, target: dir, type: "spec", now });
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ ...readLock(dir), type: "fe" }));
    const result = syncCore({ coreRoot: core, target: dir, now });
    const actionOf = (p: string) => result.actions.find((x) => x.path === p)?.action;
    expect(actionOf(".claude/skills/ccsdd-planning/SKILL.md")).toBe("removed");
    expect(actionOf(".claude/skills/ccsdd-ui-mock/SKILL.md")).toBe("added");
    expect(actionOf(".claude/settings.json")).toBe("updated");
    expect(existsSync(join(dir, ".ccsdd/templates/spec/02-ux/mvp.md"))).toBe(false);
    expect(checkTarget(dir, "fe").problems).toEqual([]);
  });

  it("app 用の規則の無い版で配った app を、app 用の規則のある版で配り直すと、同じ配布先の全種類の規則を app 用の規則で置き換える（L474）", () => {
    const core = fakeCore();
    const withApp = gitIn(core, ["rev-parse", "HEAD"]).trim();
    rmSync(join(core, "gate-checker/rules-app"), { recursive: true });
    gitIn(core, ["add", "-A"]);
    commitIn(core, "without app rules");
    const withoutApp = gitIn(core, ["rev-parse", "HEAD"]).trim();
    const RULE = ".ccsdd/gate-checker/rules/stage-3.json";

    const dir = target();
    execFileSync("git", ["init", "-q", dir]);
    const first = syncCore({ coreRoot: core, target: dir, type: "app", ref: withoutApp, now });
    expect(first.lock.files.find((f) => f.path === RULE)?.source).toBe(
      "gate-checker/rules/stage-3.json",
    );
    expect(readFileSync(join(dir, RULE), "utf8")).toBe("{}\n");

    const second = syncCore({ coreRoot: core, target: dir, ref: withApp, now });
    expect(second.conflicts).toBe(false);
    expect(second.actions.filter((a) => a.path === RULE).map((a) => a.action)).toEqual(["updated"]);
    expect(second.lock.files.find((f) => f.path === RULE)?.source).toBe(
      "gate-checker/rules-app/stage-3.json",
    );
    expect(readFileSync(join(dir, RULE), "utf8")).toBe('{"app":true}\n');
    stageAll(dir);
    expect(checkTarget(dir, "app").problems).toEqual([]);
  });
});

describe("種類を決める frontmatter の読み方", () => {
  it("SKILL.md の metadata.ccsdd-stage", () => {
    expect(skillStages('---\nname: a\nmetadata:\n  ccsdd-stage: "3 4 6"\n---\n')).toEqual([
      "3",
      "4",
      "6",
    ]);
    expect(skillStages("---\r\nmetadata:\r\n  ccsdd-stage: '5'\r\n---\r\n")).toEqual(["5"]);
    expect(skillStages("---\nname: a\n---\nccsdd-stage: 1\n")).toBeUndefined();
  });

  it("subagent の skills（ブロックの列と [a, b]）", () => {
    expect(
      agentSkills("---\nname: a\nskills:\n  - x\n  - 'y' # 補足\nmodel: inherit\n---\n"),
    ).toEqual(["x", "y"]);
    expect(agentSkills('---\nskills: [x, "y"]\n---\n')).toEqual(["x", "y"]);
    expect(agentSkills("---\nname: a\n---\n")).toEqual([]);
  });

  it("subagent の種類は skills の種類の共通部分。全種類の skill と core に無い skill は数えない", () => {
    const files: Record<string, string> = {
      "claude/skills/s-fe/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "3"\n---\n',
      "claude/skills/s-febe/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "3 5"\n---\n',
      "claude/skills/s-spec/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "1"\n---\n',
      "claude/agents/a.md":
        "---\nskills:\n  - s-febe\n  - s-fe\n  - ccsdd-gate\n  - vendored\n---\n",
      "claude/agents/b.md": "---\nskills:\n  - s-febe\n---\n",
      "claude/agents/c.md": "---\nskills:\n  - s-fe\n  - s-spec\n---\n",
      "claude/agents/d.md": "---\nname: d\n---\n",
    };
    const types = classifySources(Object.keys(files), (p) => files[p]);
    const of = (p: string) => [...(types.get(p) ?? [])].sort();
    expect(of("claude/agents/a.md")).toEqual(["app", "fe"]);
    expect(of("claude/agents/b.md")).toEqual(["app", "be", "fe"]);
    expect(of("claude/agents/c.md")).toEqual([]);
    expect(of("claude/agents/d.md")).toEqual(["app", "be", "fe", "infra", "spec"]);
  });

  it("app には、4 種類で決めた種類に fe か infra があるものを配る。subagent は 4 種類の共通部分で決め、settings は app のファイルだけ（L472、L473）", () => {
    const files: Record<string, string> = {
      "claude/skills/s-fe/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "3"\n---\n',
      "claude/skills/s-infra/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "7"\n---\n',
      "claude/skills/s-be/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "4"\n---\n',
      "claude/skills/s-spec/SKILL.md": '---\nmetadata:\n  ccsdd-stage: "1"\n---\n',
      // fe の skill と infra の skill を両方使う subagent は、4 種類の共通部分が空で、app にも配らない
      "claude/agents/fe-infra.md": "---\nskills:\n  - s-fe\n  - s-infra\n---\n",
      "claude/agents/infra.md": "---\nskills:\n  - s-infra\n---\n",
      "claude/agents/be.md": "---\nskills:\n  - s-be\n---\n",
      "claude/settings.json": "{}\n",
      "claude/settings.fe.json": "{}\n",
      "claude/settings.infra.json": "{}\n",
      "claude/settings.app.json": "{}\n",
      "templates/fe/a.md": "a\n",
      "templates/infra/b.md": "b\n",
      "templates/be/c.md": "c\n",
      "templates/spec/d.md": "d\n",
      "templates/app/e.md": "e\n",
      "vendored/fe/skills/x/SKILL.md": "x\n",
      "vendored/infra/skills/y/SKILL.md": "y\n",
      "vendored/be/skills/z/SKILL.md": "z\n",
      "vendored/app/skills/w/SKILL.md": "w\n",
      "scripts/aws-price.mjs": "// price\n",
      "scripts/run-stage.sh": "#!/usr/bin/env bash\n",
      "gate-checker/rules/stage-6.json": "{}\n",
      "gate-checker/rules/stage-1.json": "{}\n",
      "gate-checker/rules-app/stage-6.json": "{}\n",
    };
    const types = classifySources(Object.keys(files), (p) => files[p]);
    const of = (p: string) => [...(types.get(p) ?? [])].sort();
    // app 用の規則は app だけ、同じ名前の全種類の規則は app のほかの 4 種類（L474）
    expect(of("gate-checker/rules-app/stage-6.json")).toEqual(["app"]);
    expect(of("gate-checker/rules/stage-6.json")).toEqual(["be", "fe", "infra", "spec"]);
    expect(of("gate-checker/rules/stage-1.json")).toEqual(["app", "be", "fe", "infra", "spec"]);
    expect(of("claude/skills/s-fe/SKILL.md")).toEqual(["app", "fe"]);
    expect(of("claude/skills/s-infra/SKILL.md")).toEqual(["app", "infra"]);
    expect(of("claude/skills/s-be/SKILL.md")).toEqual(["be"]);
    expect(of("claude/skills/s-spec/SKILL.md")).toEqual(["spec"]);
    expect(of("claude/agents/fe-infra.md")).toEqual([]);
    expect(of("claude/agents/infra.md")).toEqual(["app", "infra"]);
    expect(of("claude/agents/be.md")).toEqual(["be"]);
    expect(of("claude/settings.json")).toEqual(["spec"]);
    expect(of("claude/settings.fe.json")).toEqual(["fe"]);
    expect(of("claude/settings.infra.json")).toEqual(["infra"]);
    expect(of("claude/settings.app.json")).toEqual(["app"]);
    expect(of("templates/fe/a.md")).toEqual(["app", "fe"]);
    expect(of("templates/infra/b.md")).toEqual(["app", "infra"]);
    expect(of("templates/be/c.md")).toEqual(["be"]);
    expect(of("templates/spec/d.md")).toEqual(["spec"]);
    expect(of("templates/app/e.md")).toEqual(["app"]);
    expect(of("vendored/fe/skills/x/SKILL.md")).toEqual(["app", "fe"]);
    expect(of("vendored/infra/skills/y/SKILL.md")).toEqual(["app", "infra"]);
    expect(of("vendored/be/skills/z/SKILL.md")).toEqual(["be"]);
    expect(of("vendored/app/skills/w/SKILL.md")).toEqual(["app"]);
    expect(of("scripts/aws-price.mjs")).toEqual(["app", "infra"]);
    expect(of("scripts/run-stage.sh")).toEqual(["app", "be", "fe", "infra", "spec"]);
  });
});

describe("core の HEAD の配布物", () => {
  it.each(TYPES)("%s: settings はその種類のファイルで、共通の配布物を含む", (type) => {
    const sources = listSources(CORE_ROOT, "HEAD", type);
    expect(sources.find((s) => s.path === ".claude/settings.json")?.source).toBe(
      type === "spec" ? "claude/settings.json" : `claude/settings.${type}.json`,
    );
    for (const p of [
      ".claude/agents/reviewer.md",
      ".claude/skills/ccsdd-gate/SKILL.md",
      ".ccsdd/scripts/run-stage.sh",
      ".ccsdd/templates/common/gate.md",
      ".ccsdd/gate-checker/dist/gate-check.mjs",
    ]) {
      expect(sources.map((s) => s.path)).toContain(p);
    }
    // app は fe と infra のテンプレートも受け取る（L472）
    const received = type === "app" ? ["app", "fe", "infra"] : [type];
    for (const other of TYPES.filter((t) => !received.includes(t))) {
      expect(sources.some((s) => s.path.startsWith(`.ccsdd/templates/${other}/`))).toBe(false);
    }
  });

  it("app: fe と infra に配るもの（settings を除く）をすべて配り、be だけ・spec だけに配るものと fe と infra の settings を配らない。配った .claude/settings.json は app の settings の写しで、core.lock の type は app（L472、L473）", () => {
    const sources = (t: RepoType) => listSources(CORE_ROOT, "HEAD", t).map((s) => s.source);
    const isSettings = (s: string) => /^claude\/settings(?:\.[^./]+)?\.json$/.test(s);
    // app 用の規則（L474）は、同じ名前の全種類の規則の代わりに配る。HEAD の app 用の規則から求める
    const appRules = gitIn(CORE_ROOT, [
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
      "--",
      "gate-checker/rules-app/",
    ])
      .split("\n")
      .filter(Boolean);
    const replaced = appRules.map((s) =>
      s.replace("gate-checker/rules-app/", "gate-checker/rules/"),
    );
    const fromFeInfra = [...new Set([...sources("fe"), ...sources("infra")])].filter(
      (s) => !isSettings(s) && !replaced.includes(s),
    );
    // app にだけ配るテンプレート（置き場のディレクトリ名のとおり。L472、L492）。HEAD の templates/app/ から求める
    const appTemplates = gitIn(CORE_ROOT, [
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
      "--",
      "templates/app/",
    ])
      .split("\n")
      .filter(Boolean);
    expect(appTemplates.length).toBeGreaterThan(0);
    expect([...sources("app")].sort()).toEqual(
      [...fromFeInfra, ...appRules, ...appTemplates, "claude/settings.app.json"].sort(),
    );
    for (const t of ["spec", "fe", "be", "infra"] as const) {
      expect(sources(t).filter((s) => s.startsWith("gate-checker/rules-app/"))).toEqual([]);
    }
    const feInfra = new Set([...sources("fe"), ...sources("infra")]);
    const beOrSpecOnly = [...sources("be"), ...sources("spec")].filter((s) => !feInfra.has(s));
    expect(beOrSpecOnly.length).toBeGreaterThan(0);
    expect(sources("app").filter((s) => beOrSpecOnly.includes(s))).toEqual([]);

    const dir = target();
    execFileSync("git", ["init", "-q", dir]);
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "app", now });
    expect(lock.type).toBe("app");
    expect(readLock(dir).type).toBe("app");
    expect(readFileSync(join(dir, ".claude/settings.json"), "utf8")).toBe(
      gitIn(CORE_ROOT, ["show", "HEAD:claude/settings.app.json"]),
    );
    stageAll(dir);
    expect(checkTarget(dir, "app").problems).toEqual([]);
  });

  it("claude/skills と claude/agents のファイルは、どれかの種類に配られる", () => {
    const distributed = new Set(
      TYPES.flatMap((t) => listSources(CORE_ROOT, "HEAD", t)).map((s) => s.source),
    );
    const files = gitIn(CORE_ROOT, [
      "ls-tree",
      "-r",
      "--name-only",
      "HEAD",
      "--",
      "claude/skills",
      "claude/agents",
    ])
      .split("\n")
      .filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => !distributed.has(f))).toEqual([]);
  });

  it("輸入物 frontend-design は、ライセンスの写しと一緒に fe と app にだけ配る", () => {
    const paths = (t: RepoType) =>
      listSources(CORE_ROOT, "HEAD", t)
        .map((s) => s.path)
        .filter((p) => p.startsWith(".claude/skills/frontend-design/"));
    for (const t of ["fe", "app"] as const) {
      expect(paths(t)).toEqual([
        ".claude/skills/frontend-design/LICENSE.txt",
        ".claude/skills/frontend-design/SKILL.md",
      ]);
    }
    expect(paths("spec")).toEqual([]);
    expect(paths("be")).toEqual([]);
    expect(paths("infra")).toEqual([]);
  });
});

describe("checkTarget（--check）", () => {
  it("配布した直後は一致し、終了コード 0", () => {
    const dir = target();
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    expect(checkTarget(dir).problems).toEqual([]);
    expect(silent(() => main(["--target", dir, "--check"]))).toBe(0);
  });

  it("変更・削除・追加を検出し、終了コード 1（.ccsdd/runs/、.ccsdd/inputs/ と個人設定は対象外）", () => {
    const dir = target();
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "fe", now });
    const [a, b] = lock.files;
    if (!a || !b) throw new Error("配布対象が 2 件未満");
    writeFileSync(join(dir, a.path), "changed\n");
    rmSync(join(dir, b.path));
    writeFileSync(join(dir, ".claude/extra.md"), "extra\n");
    mkdirSync(join(dir, ".ccsdd/runs"), { recursive: true });
    writeFileSync(join(dir, ".ccsdd/runs/result.json"), "{}\n");
    mkdirSync(join(dir, ".ccsdd/inputs/03/todo-spec/docs/02-ux"), { recursive: true });
    writeFileSync(join(dir, ".ccsdd/inputs/03/todo-spec/docs/02-ux/mvp.md"), "mvp\n");
    writeFileSync(join(dir, ".claude/settings.local.json"), "{}\n");
    const problems = checkTarget(dir).problems.map((p) => [p.path, p.problem]);
    expect(problems).toEqual(
      [
        [a.path, "changed"],
        [b.path, "missing"],
        [".claude/extra.md", "extra"],
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
    expect(silent(() => main(["--target", dir, "--check"]))).toBe(1);
  });

  it("CRLF に変わっただけなら一致とみなす", () => {
    const dir = target();
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    const md = lock.files.find((f) => f.path.endsWith(".md"));
    if (!md) throw new Error("Markdown の配布物が無い");
    const text = readFileSync(join(dir, md.path), "utf8");
    writeFileSync(join(dir, md.path), text.split("\n").join("\r\n"));
    expect(checkTarget(dir).problems).toEqual([]);
  });

  it("git の index で実行権限が落ちていれば検出する", () => {
    const dir = target();
    execFileSync("git", ["init", "-q", dir]);
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    stageAll(dir);
    gitIn(dir, ["update-index", "--chmod=-x", ".ccsdd/scripts/run-stage.sh"]);
    expect(checkTarget(dir).problems).toMatchObject([
      { path: ".ccsdd/scripts/run-stage.sh", problem: "mode" },
    ]);
  });

  it("git の index に無いファイル（追跡から外した、無視される、追加していない）は missing", () => {
    const dir = target();
    execFileSync("git", ["init", "-q", dir]);
    const { lock } = syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    // 追加していない（git add の前）
    expect(checkTarget(dir).problems.length).toBe(lock.files.length - 1);
    stageAll(dir);
    expect(checkTarget(dir).problems).toEqual([]);

    const [a, b] = lock.files.filter((f) => !f.executable);
    if (!a || !b) throw new Error("配布対象が 2 件未満");
    gitIn(dir, ["rm", "-q", "--cached", "--", a.path]);
    writeFileSync(join(dir, ".gitignore"), `${b.path}\n`);
    gitIn(dir, ["rm", "-q", "--cached", "--", b.path]);
    expect(existsSync(join(dir, a.path))).toBe(true);
    expect(checkTarget(dir).problems).toMatchObject(
      [
        {
          path: a.path,
          problem: "missing",
          reason: expect.stringContaining("git の index に無い"),
        },
        {
          path: b.path,
          problem: "missing",
          reason: expect.stringContaining("git の index に無い"),
        },
      ].sort((x, y) => x.path.localeCompare(y.path)),
    );
  });

  it("core.lock が無い、または他のオプションと併用したら 2", () => {
    const dir = target();
    expect(silent(() => main(["--target", dir, "--check"]))).toBe(2);
    syncCore({ coreRoot: CORE_ROOT, target: dir, type: "spec", now });
    expect(silent(() => main(["--target", dir, "--check", "--force"]))).toBe(2);
  });
});
