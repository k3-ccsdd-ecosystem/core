import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkVendored,
  ImportError,
  importSkill,
  main,
  readVendoredLock,
  VENDORED_LOCK,
} from "../import-vendored.ts";
import { hashContent } from "../sync-core.ts";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const created: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "import-vendored-"));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const gitIn = (dir: string, args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });

const commitAll = (dir: string, message: string): string => {
  gitIn(dir, ["add", "-A"]);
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
  return gitIn(dir, ["rev-parse", "HEAD"]).trim();
};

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

const UPSTREAM_COMMIT = "1".repeat(40);

/** skills-vendored の偽のクローン。skill demo（SKILL.md、LICENSE.txt、references/a.md）と two、local を持つ */
function fakeVendored(): { dir: string; commit: string } {
  const dir = tempDir();
  execFileSync("git", ["init", "-q", dir]);
  gitIn(dir, ["config", "core.autocrlf", "false"]);
  gitIn(dir, [
    "remote",
    "add",
    "origin",
    "https://user:secret@github.com/example/skills-vendored.git",
  ]);
  const all: Record<string, string> = {
    "skills-lock.json": `${JSON.stringify({
      version: 2,
      skills: {
        demo: {
          source: "example/upstream",
          sourceType: "github",
          ref: "main",
          commit: UPSTREAM_COMMIT,
          skillPath: "plugins/demo/skills/demo/SKILL.md",
          computedHash: "abc",
        },
        local: { source: "./local", sourceType: "local", skillPath: "SKILL.md" },
        two: {
          source: "example/two",
          sourceType: "github",
          commit: UPSTREAM_COMMIT,
          skillPath: "two/SKILL.md",
        },
      },
    })}\n`,
    ".agents/skills/demo/SKILL.md": "---\nname: demo\n---\n\n# demo\n",
    ".agents/skills/demo/LICENSE.txt": "Apache License\n",
    ".agents/skills/demo/references/a.md": "a\n",
    ".agents/skills/local/SKILL.md": "---\nname: local\n---\n",
    ".agents/skills/local/LICENSE": "MIT\n",
    ".agents/skills/two/SKILL.md": "---\nname: two\n---\n",
    ".agents/skills/two/LICENSE": "MIT\n",
  };
  for (const [p, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), content);
  }
  return { dir, commit: commitAll(dir, "skills") };
}

const options = (from: string, ref: string, coreRoot: string) => ({
  coreRoot,
  from,
  ref,
  skill: "demo",
  type: "fe",
  license: "Apache-2.0",
});

describe("importSkill", () => {
  it("指定したコミットの skill のフォルダを写し、輸入の記録を書く", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    const { skill, removed } = importSkill(options(dir, commit, core));

    expect(removed).toEqual([]);
    const base = join(core, "vendored", "fe", "skills", "demo");
    expect(readFileSync(join(base, "SKILL.md"), "utf8")).toBe("---\nname: demo\n---\n\n# demo\n");
    expect(readFileSync(join(base, "references", "a.md"), "utf8")).toBe("a\n");
    expect(skill).toEqual({
      name: "demo",
      type: "fe",
      source: "https://github.com/example/skills-vendored.git",
      commit,
      upstream: {
        sourceType: "github",
        source: "example/upstream",
        ref: "main",
        path: "plugins/demo/skills/demo",
        commit: UPSTREAM_COMMIT,
        url: "https://github.com/example/upstream/tree/main/plugins/demo/skills/demo",
        computedHash: "abc",
      },
      license: "Apache-2.0",
      files: [
        { path: "LICENSE.txt", sha256: hashContent(Buffer.from("Apache License\n")) },
        { path: "SKILL.md", sha256: hashContent(Buffer.from("---\nname: demo\n---\n\n# demo\n")) },
        { path: "references/a.md", sha256: hashContent(Buffer.from("a\n")) },
      ],
    });
    expect(readVendoredLock(core)).toEqual({ schemaVersion: 1, skills: [skill] });
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("作業ツリーではなく指定したコミットの内容を写す", () => {
    const { dir, commit } = fakeVendored();
    writeFileSync(join(dir, ".agents/skills/demo/SKILL.md"), "作業ツリーの変更\n");
    writeFileSync(join(dir, ".agents/skills/demo/new.md"), "未追跡\n");
    const core = tempDir();
    const { skill } = importSkill(options(dir, commit, core));
    expect(skill.files.map((f) => f.path)).toEqual(["LICENSE.txt", "SKILL.md", "references/a.md"]);
    expect(readFileSync(join(core, "vendored/fe/skills/demo/SKILL.md"), "utf8")).toContain(
      "# demo",
    );
  });

  it("ほかの skill を取り込んでも、先の輸入物の記録を残し、記録を名前の順に並べる", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    importSkill({ ...options(dir, commit, core), skill: "two", type: "common", license: "MIT" });
    importSkill(options(dir, commit, core));
    expect(readVendoredLock(core)?.skills.map((s) => [s.name, s.type, s.upstream.url])).toEqual([
      ["demo", "fe", "https://github.com/example/upstream/tree/main/plugins/demo/skills/demo"],
      ["two", "common", "https://github.com/example/two/tree/HEAD/two"],
    ]);
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("種類を変えて取り込み直すと、古い置き場を消す", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    importSkill(options(dir, commit, core));
    const { removed } = importSkill({ ...options(dir, commit, core), type: "common" });
    expect(removed).toEqual([
      "vendored/fe/skills/demo/LICENSE.txt",
      "vendored/fe/skills/demo/SKILL.md",
      "vendored/fe/skills/demo/references/a.md",
    ]);
    expect(existsSync(join(core, "vendored/fe/skills/demo"))).toBe(false);
    expect(existsSync(join(core, "vendored/common/skills/demo/SKILL.md"))).toBe(true);
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("上流で消えたファイルを消す", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    importSkill(options(dir, commit, core));
    unlinkSync(join(dir, ".agents/skills/demo/references/a.md"));
    const next = commitAll(dir, "update");
    const { removed, skill } = importSkill(options(dir, next, core));
    expect(removed).toEqual(["vendored/fe/skills/demo/references/a.md"]);
    expect(skill.commit).toBe(next);
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("ライセンスの写しが無い skill は取り込まない", () => {
    const { dir } = fakeVendored();
    unlinkSync(join(dir, ".agents/skills/demo/LICENSE.txt"));
    const commit = commitAll(dir, "no license");
    const core = tempDir();
    expect(() => importSkill(options(dir, commit, core))).toThrow(/ライセンスの写し/);
    expect(existsSync(join(core, "vendored"))).toBe(false);
  });

  it("core の claude/skills/ と名前が重なる skill は取り込まない", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    mkdirSync(join(core, "claude/skills/demo"), { recursive: true });
    expect(() => importSkill(options(dir, commit, core))).toThrow(/重なる/);
  });

  it("引数と skills-vendored の記録の誤りを ImportError にする", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    const cases: [Partial<ReturnType<typeof options>>, RegExp][] = [
      [{ type: "web" }, /種類が不明/],
      [{ license: "Apache 2.0" }, /SPDX/],
      [{ skill: "../demo" }, /skill 名が不正/],
      [{ ref: "no-such-ref" }, /コミット no-such-ref がありません/],
      [{ skill: "absent" }, /skill absent がありません/],
      [{ skill: "local" }, /GitHub の上流ではありません/],
    ];
    for (const [override, message] of cases) {
      const run = () => importSkill({ ...options(dir, commit, core), ...override });
      expect(run).toThrow(ImportError);
      expect(run).toThrow(message);
    }
  });
});

describe("checkVendored", () => {
  const imported = () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    importSkill(options(dir, commit, core));
    return core;
  };

  it("輸入の記録が無く vendored/ も無ければ合格", () => {
    const core = tempDir();
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("CRLF に変わっただけのファイルは同じとみなす", () => {
    const core = imported();
    writeFileSync(join(core, "vendored/fe/skills/demo/references/a.md"), "a\r\n");
    expect(checkVendored(core).problems).toEqual([]);
  });

  it("変えたファイル、無いファイル、記録に無いファイルを報告する", () => {
    const core = imported();
    writeFileSync(join(core, "vendored/fe/skills/demo/SKILL.md"), "変えた\n");
    unlinkSync(join(core, "vendored/fe/skills/demo/references/a.md"));
    writeFileSync(join(core, "vendored/fe/skills/demo/extra.md"), "足した\n");
    writeFileSync(join(core, "vendored/README.md"), "足した\n");
    expect(checkVendored(core).problems.map((p) => [p.problem, p.path])).toEqual([
      ["extra", "vendored/fe/skills/demo/extra.md"],
      ["missing", "vendored/fe/skills/demo/references/a.md"],
      ["changed", "vendored/fe/skills/demo/SKILL.md"],
      ["extra", "vendored/README.md"],
    ]);
  });

  it("ライセンスの写しの無い記録と、claude/skills/ と重なる名前を報告する", () => {
    const core = imported();
    const lock = readVendoredLock(core);
    if (!lock?.skills[0]) throw new Error("記録が無い");
    lock.skills[0].files = lock.skills[0].files.filter((f) => f.path !== "LICENSE.txt");
    writeFileSync(join(core, VENDORED_LOCK), JSON.stringify(lock));
    mkdirSync(join(core, "claude/skills/demo"), { recursive: true });
    expect(checkVendored(core).problems.map((p) => [p.problem, p.path])).toEqual([
      ["extra", "vendored/fe/skills/demo/LICENSE.txt"],
      ["invalid", "vendored/vendored.lock#demo"],
      ["license", "vendored/vendored.lock#demo"],
    ]);
  });
});

describe("main", () => {
  it("取り込みと --check の終了コード", () => {
    const { dir, commit } = fakeVendored();
    const core = tempDir();
    const args = ["--from", dir, "--ref", commit, "--skill", "demo", "--type", "fe"];
    expect(silent(() => main(args, core))).toBe(2); // --license が無い
    expect(silent(() => main([...args, "--license", "Apache-2.0"], core))).toBe(0);
    expect(silent(() => main(["--check"], core))).toBe(0);
    expect(silent(() => main(["--check", "--skill", "demo"], core))).toBe(2);
    writeFileSync(join(core, "vendored/fe/skills/demo/SKILL.md"), "変えた\n");
    expect(silent(() => main(["--check"], core))).toBe(1);
    writeFileSync(join(core, VENDORED_LOCK), "{");
    expect(silent(() => main(["--check"], core))).toBe(2);
  });
});

describe("core の輸入物", () => {
  it("vendored/ の下のファイルが輸入の記録と一致し、frontend-design を fe に Apache-2.0 で持つ", () => {
    const { lock, problems } = checkVendored(CORE_ROOT);
    expect(problems).toEqual([]);
    const fd = lock.skills.find((s) => s.name === "frontend-design");
    expect(fd).toMatchObject({
      type: "fe",
      license: "Apache-2.0",
      upstream: { source: "anthropics/claude-plugins-official" },
    });
    expect(fd?.files.map((f) => f.path).sort()).toEqual(["LICENSE.txt", "SKILL.md"]);
  });
});
