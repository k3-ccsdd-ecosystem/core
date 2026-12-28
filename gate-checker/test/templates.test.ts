// テンプレート（templates/）と完了条件（rules/ と、種類 app にだけ配る rules-app/）のずれを検出する。

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { collectTokens } from "../src/dtcg.ts";
import { globFiles } from "../src/files.ts";
import { stripGherkinComments } from "../src/gherkin.ts";
import {
  childSections,
  findMarkdownPlaceholders,
  findPlaceholders,
  findSection,
  type MarkdownDoc,
  parseMarkdown,
  parseTables,
  type Section,
  sectionOf,
  unquoteCell,
} from "../src/markdown.ts";
import { inputsArtifacts, loadRules } from "../src/run.ts";
import type { ArtifactRule, StageRules, TableRule } from "../src/types.ts";
import {
  APP_RULE_STAGES,
  appRulesDir,
  CORE_ROOT,
  cleanup,
  errorCodes,
  gate,
  RULES_DIR,
  TEMPLATES_DIR,
  tempDir,
  write,
} from "./helpers.ts";
import { commitAll, gitIn, gitInit } from "./remotes.ts";

afterEach(cleanup);

const stages = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
type RulesOf = (stage: number) => StageRules;
const rulesIn =
  (dir: string): RulesOf =>
  (stage) =>
    loadRules(dir, stage).rules;
const rulesOf = rulesIn(RULES_DIR);
// 種類 app のリポジトリに配られる規則の並び（L474）。試験の収集の時に読むので、ここで作って afterAll で消す
const appRules = appRulesDir();
afterAll(() => rmSync(appRules, { recursive: true, force: true }));
/** Markdown の成果物、入力記録、判定記録 */
const artifactRules = (stage: number, of: RulesOf = rulesOf): ArtifactRule[] => {
  const r = of(stage);
  return [...inputsArtifacts(r), ...r.artifacts, r.record];
};
/** テンプレートと照らす規則: 全種類の規則の全段階と、app 用の規則の段階（名前の頭、段階、規則） */
const ruleSets: [string, number, RulesOf][] = [
  ...stages.map((stage): [string, number, RulesOf] => ["", stage, rulesOf]),
  ...APP_RULE_STAGES.map((stage): [string, number, RulesOf] => [
    "app 用の規則の",
    stage,
    rulesIn(appRules),
  ]),
];
const text = (template: string) => readFileSync(join(TEMPLATES_DIR, template), "utf8");

/** 表を探す節（perSubsection なら直下の節のどれか） */
function tableIn(doc: MarkdownDoc, t: TableRule): boolean {
  const section = findSection(doc, t.section);
  if (!section) return false;
  const targets: Section[] = t.perSubsection ? childSections(doc, section) : [section];
  return targets.some((s) =>
    parseTables(doc, s).some((tb) => t.columns.every((c) => tb.header.includes(c))),
  );
}

describe.each(ruleSets)("%s段階 %i のテンプレート", (_set, stage, rulesOf) => {
  it.each(artifactRules(stage, rulesOf).map((a) => [a.id, a] as const))(
    "%s: 必須節と表の列とフィールドがテンプレートにある",
    (_id, a) => {
      expect(a.template, `${a.id} に template がありません`).toBeDefined();
      const path = join(TEMPLATES_DIR, a.template ?? "");
      expect(existsSync(path), path).toBe(true);
      const doc = parseMarkdown(text(a.template ?? ""));
      for (const name of a.sections ?? []) {
        expect(findSection(doc, name), `${a.template} に節「${name}」がありません`).toBeDefined();
      }
      for (const t of a.tables ?? []) {
        expect(tableIn(doc, t), `${a.template} の節「${t.section}」に表がありません`).toBe(true);
      }
      for (const f of a.fields ?? []) expect(text(a.template ?? "")).toContain(`- ${f.key}:`);
      for (const b of a.blocks ?? []) {
        // 図の欄は、記入欄をコードブロックの外の 1 行にする（docs/reference/process/gates.md の「成果物に共通の検査」）
        expect(
          findSection(doc, b.section),
          `${a.template} に節「${b.section}」がありません`,
        ).toBeDefined();
      }
    },
  );

  it("Gherkin のテンプレートがある", () => {
    for (const g of rulesOf(stage).gherkin ?? []) {
      const path = join(TEMPLATES_DIR, g.template ?? "");
      expect(existsSync(path), path).toBe(true);
      const body = stripGherkinComments(readFileSync(path, "utf8")).join("\n");
      expect(body).toContain("Feature:");
      expect(body).toContain("Scenario:");
    }
  });

  it("JSON のテンプレートが JSON として読め、検査するキーがある", () => {
    for (const j of rulesOf(stage).json ?? []) {
      const data = JSON.parse(text(j.template ?? "")) as Record<string, unknown>;
      const keys = [
        j.nameKey,
        ...(j.pathKeys ?? []),
        ...[...(j.keysMatch ?? []), ...(j.valuesMatch ?? [])].map((m) => m.key),
      ];
      for (const k of keys)
        if (k) expect(Object.keys(data), `${j.template} に ${k} がありません`).toContain(k);
    }
  });

  it("デザイントークンのテンプレートの名前と型が、完了条件の必須の名前と型と同じ（足りない名前も余分な名前も無い）", () => {
    for (const t of rulesOf(stage).tokens ?? []) {
      const namesAndTypes = (template: string) => {
        const { tokens, problems } = collectTokens(JSON.parse(text(template)));
        expect(problems, template).toEqual([]);
        return [...tokens.values()].map((n) => ({
          name: n.path,
          type: typeof n.raw.$type === "string" ? n.raw.$type : n.groupType,
        }));
      };
      expect(namesAndTypes(t.template ?? "")).toEqual(t.required);
      const dark = t.dark?.required.map((name) => t.required.find((r) => r.name === name));
      expect(namesAndTypes(t.darkTemplate ?? "")).toEqual(dark);
    }
  });

  it("OpenAPI のテンプレートが YAML として読め、操作の拡張と、全操作に要る応答がある", () => {
    for (const o of rulesOf(stage).openapi ?? []) {
      const body = text(o.template ?? "");
      expect(() => parseYaml(body)).not.toThrow();
      expect(body).toContain("x-ccsdd-id:");
      expect(body).toContain("x-ccsdd-refs:");
      const paths = (parseYaml(body) as { paths: Record<string, Record<string, unknown>> }).paths;
      for (const item of Object.values(paths)) {
        for (const op of Object.values(item) as { responses?: Record<string, unknown> }[]) {
          for (const status of o.requiredResponses ?? []) {
            expect(Object.keys(op.responses ?? {}), `${o.template} の応答`).toContain(status);
          }
        }
      }
    }
  });

  it("表の行の網羅（coverage）の値が、テンプレートの表の行にある", () => {
    for (const a of artifactRules(stage, rulesOf)) {
      for (const t of a.tables ?? []) {
        if (!t.coverage || t.perSubsection) continue;
        const doc = parseMarkdown(text(a.template ?? ""));
        const section = findSection(doc, t.section);
        const table = section && parseTables(doc, section)[0];
        const i = table ? table.header.indexOf(t.coverage.column) : -1;
        const values = (table?.rows ?? []).map((r) => r.cells[i] ?? "");
        for (const v of t.coverage.values) {
          expect(values, `${a.template} の節「${t.section}」の「${v}」の行`).toContain(v);
        }
      }
    }
  });
});

describe("判定記録の引き渡し物の規則（L190、L483）", () => {
  /** 段階の文書の、見出しが pattern に合う章の、第 1 列が「引き渡し物」の表のパス */
  function handoffPaths(stage: number, pattern: RegExp): string[] | undefined {
    const file = join(
      CORE_ROOT,
      "docs",
      "reference",
      "process",
      "stages",
      `stage-${String(stage).padStart(2, "0")}.md`,
    );
    const doc = parseMarkdown(readFileSync(file, "utf8"));
    const heading = doc.headings.find((h) => pattern.test(h.text));
    const section = heading ? sectionOf(doc, heading) : undefined;
    const table = section
      ? parseTables(doc, section).find((t) => t.header[0] === "引き渡し物")
      : undefined;
    if (!table) return undefined;
    const col = table.header.indexOf("パス");
    return table.rows.map((r) => unquoteCell(r.cells[col] ?? ""));
  }
  // 見出しは「<番号>. 判定と引き渡し物」と「<番号>. アプリのリポジトリでの読み替え」
  const RECORD = /^\d+\. 判定と引き渡し物$/;
  const APP = /^\d+\. アプリのリポジトリでの読み替え$/;

  it.each(stages)(
    "段階 %i の規則が、段階の文書の「判定と引き渡し物」の表のパスと一致する",
    (stage) => {
      const paths = handoffPaths(stage, RECORD) ?? [];
      expect(paths.length).toBeGreaterThan(0);
      expect(rulesOf(stage).record.handoff).toEqual(paths);
    },
  );

  it.each(APP_RULE_STAGES)(
    "段階 %i の app 用の規則が、段階の文書の「アプリのリポジトリでの読み替え」の引き渡し物の表（無ければ「判定と引き渡し物」の表）のパスと一致する",
    (stage) => {
      const paths = handoffPaths(stage, APP) ?? handoffPaths(stage, RECORD) ?? [];
      expect(paths.length).toBeGreaterThan(0);
      expect(rulesIn(appRules)(stage).record.handoff).toEqual(paths);
    },
  );
});

describe("Markdown のテンプレートの記入欄", () => {
  it.each(globFiles(TEMPLATES_DIR, ["**/*.md"]))(
    "%s: 記入欄がすべてコードの外にある（残りを機械チェックが検出できる）",
    (file) => {
      const doc = parseMarkdown(readFileSync(join(TEMPLATES_DIR, file), "utf8"));
      expect(findMarkdownPlaceholders(doc)).toEqual(findPlaceholders(doc.lines));
    },
  );
});

describe("記入前のテンプレート", () => {
  /** テンプレートを成果物の置き場にそのまま置く（ID ごとのファイルは <ID の種類>-1） */
  function placeAll(root: string): void {
    for (const stage of stages) {
      const r = rulesOf(stage);
      for (const a of [...inputsArtifacts(r), ...r.artifacts]) {
        const path = a.path ?? a.files?.replace("*", "SCR-1");
        if (a.template && path) write(root, path, text(a.template));
      }
      for (const j of r.json ?? []) {
        if (j.template) write(root, j.files.replace("*", "SCR-1"), text(j.template));
      }
      for (const o of r.openapi ?? []) if (o.template) write(root, o.path, text(o.template));
      for (const t of r.tokens ?? []) {
        for (const f of t.files) if (t.template) write(root, f, text(t.template));
      }
      for (const g of r.gherkin ?? []) {
        write(root, "docs/02-ux/stories/US-1.feature", text(g.template ?? ""));
      }
    }
  }

  it.each(stages)(
    "段階 %i: そのまま置くと記入欄の残りで不合格になる（例外を出さない）",
    (stage) => {
      const root = tempDir();
      placeAll(root);
      const { result } = gate(root, stage);
      expect(result.passed).toBe(false);
      const codes = errorCodes(result);
      expect(codes).toContain("placeholder.remaining");
      expect(codes).not.toContain("section.missing");
    },
  );

  it("JSON、デザイントークン、OpenAPI のテンプレートの記入欄も検出する", () => {
    const root = tempDir();
    placeAll(root);
    const checks = [...gate(root, 3).result.checks, ...gate(root, 4).result.checks];
    for (const id of ["json:mock-data", "tokens:design-tokens", "openapi:openapi"]) {
      const c = checks.find((x) => x.id === id);
      expect(
        c?.findings.map((f) => f.code),
        id,
      ).toContain("placeholder.remaining");
    }
  });
});

describe("評価結果（3-8）の評価の対象（除くパスの指定）", () => {
  // core の配布物、雛形の CI、README と構成規約、判定記録、評価の前提にならない成果物（docs/explanation/decisions-local.md の L131）
  const EXCLUDED = [
    ".ccsdd",
    ".claude",
    "core.lock",
    ".github",
    "gates",
    "README.md",
    "CLAUDE.md",
    "docs/03-ui/evaluation.md",
    "docs/03-ui/components.md",
    "docs/03-ui/data-requirements.md",
    "docs/06-integration",
  ];
  const SPEC = EXCLUDED.map((p) => `':(exclude)${p}'`).join(" ");
  const SPEC_RE = /':\(exclude\)[^']+'(?: ':\(exclude\)[^']+')*/g;
  const TEMPLATE = "templates/fe/03-ui/evaluation.md";
  const SKILL = "claude/skills/ccsdd-ui-mock/SKILL.md";
  const coreText = (file: string) => readFileSync(join(CORE_ROOT, file), "utf8");

  it.each([TEMPLATE, SKILL, "gate-checker/test/fixtures/todo-fe-pass/docs/03-ui/evaluation.md"])(
    "%s の除くパスの指定が、すべて決定と同じ並び",
    (file) => {
      const found = coreText(file).match(SPEC_RE) ?? [];
      expect(found.length).toBeGreaterThan(0);
      for (const s of found) expect(s).toBe(SPEC);
    },
  );

  it("テンプレートの一致の確かめ方と、skill の対象コミットの求め方が、除くパスの指定を使う", () => {
    expect(coreText(TEMPLATE)).toContain(`\`git diff --name-only <対象コミット> -- . ${SPEC}\``);
    expect(coreText(SKILL)).toContain("`git log -1 --format=%H -- . <除くパスの指定>`");
  });

  it("対象コミットは評価の対象の最後の変更で、除くパスだけの変更では変わらず、一致の確かめ方に出ない", () => {
    const dir = tempDir();
    gitInit(dir);
    const pathspec = ["--", ".", ...EXCLUDED.map((p) => `:(exclude)${p}`)];
    const target = () => gitIn(dir, ["log", "-1", "--format=%H", ...pathspec]);
    const changed = (commit: string) => gitIn(dir, ["diff", "--name-only", commit, ...pathspec]);
    const outside = [
      ".ccsdd/templates/fe/03-ui/evaluation.md",
      ".claude/settings.json",
      "core.lock",
      ".github/workflows/ci.yml",
      "gates/gate-3.md",
      "README.md",
      "CLAUDE.md",
      "docs/03-ui/evaluation.md",
      "docs/03-ui/components.md",
      "docs/03-ui/data-requirements.md",
      "docs/06-integration/e2e-results.md",
    ];
    write(dir, "src/App.tsx", "v1\n");
    write(dir, "docs/03-ui/screens/SCR-1.md", "v1\n");
    const mock = commitAll(dir, "mock");
    for (const f of outside) write(dir, f, "v1\n");
    commitAll(dir, "outside");
    expect(target()).toBe(mock);
    expect(changed(mock)).toBe("");

    // docs/03-ui/ の入力記録は評価の対象に含む
    write(dir, "docs/03-ui/inputs.md", "v1\n");
    const inputs = commitAll(dir, "inputs");
    expect(target()).toBe(inputs);

    // 作業ツリーの差も、評価の対象のファイルだけが出る
    write(dir, "src/App.tsx", "v2\n");
    write(dir, "core.lock", "v2\n");
    expect(changed(inputs)).toBe("src/App.tsx");
  });
});
