// テンプレート（templates/）と完了条件（rules/）のずれを検出する。

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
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
} from "../src/markdown.ts";
import { inputsArtifacts, loadRules } from "../src/run.ts";
import type { ArtifactRule, TableRule } from "../src/types.ts";
import { cleanup, errorCodes, gate, RULES_DIR, TEMPLATES_DIR, tempDir, write } from "./helpers.ts";

afterEach(cleanup);

const stages = [1, 2, 3, 4, 5, 6];
const rulesOf = (stage: number) => loadRules(RULES_DIR, stage).rules;
/** Markdown の成果物、入力記録、判定記録 */
const artifactRules = (stage: number): ArtifactRule[] => {
  const r = rulesOf(stage);
  return [...inputsArtifacts(r), ...r.artifacts, r.record];
};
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

describe.each(stages)("段階 %i のテンプレート", (stage) => {
  it.each(artifactRules(stage).map((a) => [a.id, a] as const))(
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
        // 図の欄は、記入欄をコードブロックの外の 1 行にする（docs/gates.md の「成果物に共通の検査」）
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

  it("OpenAPI のテンプレートが YAML として読め、操作の拡張がある", () => {
    for (const o of rulesOf(stage).openapi ?? []) {
      const body = text(o.template ?? "");
      expect(() => parseYaml(body)).not.toThrow();
      expect(body).toContain("x-ccsdd-id:");
      expect(body).toContain("x-ccsdd-refs:");
    }
  });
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

  it("JSON と OpenAPI のテンプレートの記入欄も検出する", () => {
    const root = tempDir();
    placeAll(root);
    const checks = [...gate(root, 3).result.checks, ...gate(root, 4).result.checks];
    for (const id of ["json:mock-data", "openapi:openapi"]) {
      const c = checks.find((x) => x.id === id);
      expect(
        c?.findings.map((f) => f.code),
        id,
      ).toContain("placeholder.remaining");
    }
  });
});
