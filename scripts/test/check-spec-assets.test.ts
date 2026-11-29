// 機能と資材の対応表の検査（check-spec-assets.ts）。core 自身の対応表が合格することと、(a)〜(d) の不合格の例。

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ASSETS_FILE,
  checkRoot,
  checkSpecAssets,
  FUNCTIONS_FILE,
  listCoreFiles,
  listedFunctions,
  main,
  type ProblemCode,
  parseAssets,
  SpecFormatError,
} from "../check-spec-assets.ts";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FUNCTIONS_MD = `# 機能仕様書

## 1. 機能一覧

| 機能 ID | 機能名 | 保証すること | 実現手段の種別 |
|---|---|---|---|
| [F1-1](#f1-1-起動) | 起動 | 起動する | 起動スクリプト |
| F1-2 | 作成 | 作る | skill |

## 2. F1 工程の実行

### F1-1 起動
`;

const ASSETS_YAML = `schemaVersion: 1
coverage:
  include:
    - scripts/
    - claude/
  exclude:
    - path: scripts/test/
      reason: 試験
functions:
  F1-1:
    core:
      - scripts/run-stage.sh
    template-spec:
      - .github/workflows/ci.yml
  F1-2:
    core:
      - claude/skills/*/SKILL.md
`;

const FILES = [
  "README.md",
  "claude/skills/a/SKILL.md",
  "claude/skills/b/SKILL.md",
  "scripts/run-stage.sh",
  "scripts/test/run-stage.test.ts",
];

const codes = (input: Partial<Parameters<typeof checkSpecAssets>[0]>) =>
  checkSpecAssets({
    functionsMarkdown: FUNCTIONS_MD,
    assetsYaml: ASSETS_YAML,
    coreFiles: FILES,
    ...input,
  }).problems.map((p): [ProblemCode, string] => [p.code, p.target]);

describe("core の対応表", () => {
  it("機能仕様書と core のファイルに照らして合格する", () => {
    const result = checkRoot(CORE_ROOT);
    expect(result.problems).toEqual([]);
    expect(result.listed.length).toBeGreaterThan(0);
    // 対象のディレクトリの資材が検査に入っている
    expect(result.covered).toContain("scripts/check-spec-assets.ts");
    expect(result.covered).toContain("claude/settings.json");
    expect(result.covered.some((f) => f.startsWith("gate-checker/test/"))).toBe(false);
  });

  it("資材を 1 つ外すと、どの機能にも属さない資材として不合格になる", () => {
    const yaml = readFileSync(join(CORE_ROOT, ASSETS_FILE), "utf8");
    const removed = yaml.replace(/^ {6}- scripts\/check-spec-assets\.ts\n/m, "");
    expect(removed).not.toBe(yaml);
    const result = checkSpecAssets({
      functionsMarkdown: readFileSync(join(CORE_ROOT, FUNCTIONS_FILE), "utf8"),
      assetsYaml: removed,
      coreFiles: listCoreFiles(CORE_ROOT),
    });
    expect(result.problems).toContainEqual(
      expect.objectContaining({ code: "asset.orphan", target: "scripts/check-spec-assets.ts" }),
    );
  });
});

describe("checkSpecAssets", () => {
  it("一覧・対応表・ファイルが一致すれば合格（core 以外のパスは存在を問わない）", () => {
    expect(codes({})).toEqual([]);
  });

  it("(a) 対応表の機能 ID が機能一覧に無い", () => {
    const yaml = `${ASSETS_YAML}  F9-1:\n    core:\n      - scripts/run-stage.sh\n`;
    expect(codes({ assetsYaml: yaml })).toEqual([["function.unknown", "F9-1"]]);
  });

  it("(b) 機能一覧の機能 ID が対応表に無い、または資材が空", () => {
    const md = FUNCTIONS_MD.replace(
      "| F1-2 | 作成 | 作る | skill |",
      "| F1-2 | 作成 | 作る | skill |\n| F1-3 | 記録 | 記録する | 起動スクリプト |",
    );
    expect(codes({ functionsMarkdown: md })).toEqual([["function.unmapped", "F1-3"]]);
    const empty = ASSETS_YAML.replace(
      "  F1-2:\n    core:\n      - claude/skills/*/SKILL.md\n",
      "  F1-2:\n    core: []\n",
    );
    expect(codes({ assetsYaml: empty })).toEqual([
      ["function.unmapped", "F1-2"],
      ["asset.orphan", "claude/skills/a/SKILL.md"],
      ["asset.orphan", "claude/skills/b/SKILL.md"],
    ]);
  });

  it("(c) core のパスが無い（ファイル、ディレクトリ、glob、coverage）", () => {
    const yaml = ASSETS_YAML.replace("- scripts/run-stage.sh", "- scripts/no-such.sh")
      .replace("- claude/skills/*/SKILL.md", "- claude/skills/*/NONE.md\n      - claude/agents/")
      .replace("- path: scripts/test/", "- path: scripts/fixtures/");
    expect(codes({ assetsYaml: yaml })).toEqual([
      ["path.missing", "scripts/no-such.sh"],
      ["path.missing", "claude/skills/*/NONE.md"],
      ["path.missing", "claude/agents/"],
      ["path.missing", "scripts/fixtures/"],
      ["asset.orphan", "claude/skills/a/SKILL.md"],
      ["asset.orphan", "claude/skills/b/SKILL.md"],
      ["asset.orphan", "scripts/run-stage.sh"],
      ["asset.orphan", "scripts/test/run-stage.test.ts"],
    ]);
  });

  it("(d) 対象のディレクトリのファイルがどの機能にも属さない。除外と対象外のファイルは問わない", () => {
    const files = [...FILES, "scripts/new.ts", "scripts/test/new.test.ts", "docs/new.md"];
    expect(codes({ coreFiles: files })).toEqual([["asset.orphan", "scripts/new.ts"]]);
  });

  it("機能一覧の機能 ID の重複を検出する", () => {
    const md = FUNCTIONS_MD.replace(
      "| F1-2 | 作成 | 作る | skill |",
      "| F1-2 | 作成 | 作る | skill |\n| F1-2 | 作成 | 作る | skill |",
    );
    expect(codes({ functionsMarkdown: md })).toEqual([["function.duplicate", "F1-2"]]);
  });
});

describe("形式の誤り", () => {
  it("機能一覧の表が無い、または機能 ID の形式が違う", () => {
    expect(() => listedFunctions("# 機能仕様書\n")).toThrow(SpecFormatError);
    expect(() => listedFunctions(FUNCTIONS_MD.replace("| F1-2 |", "| F1-02 |"))).toThrow(
      /機能 ID の形式/,
    );
    expect(listedFunctions(FUNCTIONS_MD)).toEqual(["F1-1", "F1-2"]);
  });

  it.each([
    ["YAML の構文", "functions: [\n"],
    ["schemaVersion", ASSETS_YAML.replace("schemaVersion: 1", "schemaVersion: 2")],
    ["除外の理由", ASSETS_YAML.replace("      reason: 試験\n", "")],
    ["絶対パス", ASSETS_YAML.replace("- scripts/run-stage.sh", "- /scripts/run-stage.sh")],
    ["親ディレクトリ", ASSETS_YAML.replace("- scripts/run-stage.sh", "- ../core/x.sh")],
    [
      "パスの配列でない",
      ASSETS_YAML.replace("    core:\n      - scripts/run-stage.sh", "    core: x"),
    ],
    ["リポジトリ名", ASSETS_YAML.replace("template-spec:", "Template Spec:")],
  ])("%s の誤りは SpecFormatError", (_name, yaml) => {
    expect(() => parseAssets(yaml)).toThrow(SpecFormatError);
  });
});

describe("main", () => {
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

  function repo(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), "check-spec-assets-"));
    created.push(dir);
    execFileSync("git", ["init", "-q", dir]);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    return dir;
  }

  const base = {
    [FUNCTIONS_FILE]: FUNCTIONS_MD,
    [ASSETS_FILE]: ASSETS_YAML,
    "claude/skills/a/SKILL.md": "a\n",
    "scripts/run-stage.sh": "#!/usr/bin/env bash\n",
    "scripts/test/run-stage.test.ts": "x\n",
  };

  it("合格は 0、不合格は 1、読めない・形式の誤りは 2", () => {
    expect(silent(() => main(["--root", repo(base)]))).toBe(0);
    expect(silent(() => main(["--root", repo({ ...base, "scripts/new.ts": "x\n" })]))).toBe(1);
    expect(silent(() => main(["--root", repo({ ...base, [ASSETS_FILE]: "a: [\n" })]))).toBe(2);
    const { [ASSETS_FILE]: _omitted, ...noAssets } = base;
    expect(silent(() => main(["--root", repo(noAssets)]))).toBe(2);
    expect(silent(() => main(["--no-such-option"]))).toBe(2);
  });

  it("git の無視するファイルは対象にしない", () => {
    const dir = repo({ ...base, ".gitignore": "scripts/tmp/\n", "scripts/tmp/x.ts": "x\n" });
    expect(silent(() => main(["--root", dir]))).toBe(0);
  });
});
