import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type RunOutput, runGate } from "../src/run.ts";
import type { GateResult } from "../src/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const CORE_ROOT = resolve(here, "..", "..");
export const RULES_DIR = join(CORE_ROOT, "gate-checker", "rules");
/** 種類 app にだけ配る規則（app 用の規則。L474） */
export const APP_RULES_DIR = join(CORE_ROOT, "gate-checker", "rules-app");
export const TEMPLATES_DIR = join(CORE_ROOT, "templates");
export const FIXTURES_DIR = join(here, "fixtures");

const created: string[] = [];

/** git 管理外の一時ディレクトリを作る */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "gate-check-"));
  created.push(dir);
  return dir;
}

export function cleanup(): void {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** app 用の規則を置いた段階 */
export const APP_RULE_STAGES: number[] = readdirSync(APP_RULES_DIR)
  .map((f) => /^stage-(\d+)\.json$/.exec(f)?.[1])
  .filter((n): n is string => n !== undefined)
  .map(Number)
  .sort((a, b) => a - b);

/**
 * 種類 app のリポジトリに配られる規則の並び（全種類の規則に、同じ名前の app 用の規則を重ねる。L474）を、
 * 一時ディレクトリに作って返す。試験の収集の時にも使えるように cleanup では消さない（消すのは呼んだ側）
 */
export function appRulesDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "gate-check-rules-app-"));
  cpSync(RULES_DIR, dir, { recursive: true });
  cpSync(APP_RULES_DIR, dir, { recursive: true });
  return dir;
}

/** フィクスチャを一時ディレクトリへコピーしてルートを返す */
export function copyFixture(name: string): string {
  const dir = tempDir();
  cpSync(join(FIXTURES_DIR, name), dir, { recursive: true });
  return dir;
}

export function read(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

export function write(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text, "utf8");
}

/** ファイルの文字列を置き換える。置き換え対象が無ければ失敗させる */
export function edit(
  root: string,
  rel: string,
  from: string | RegExp,
  to: string | ((match: string) => string),
): void {
  const text = read(root, rel);
  const next = typeof to === "string" ? text.replace(from, to) : text.replace(from, to);
  if (next === text) throw new Error(`置き換え対象がありません: ${rel}: ${String(from)}`);
  write(root, rel, next);
}

export function gate(root: string, stage: number, record = false, rulesDir = RULES_DIR): RunOutput {
  return runGate({ stage, root, rulesDir, record, write: false });
}

/**
 * 省略の判定記録（題と「人の判定」だけ。L469）。lines で項目の値を変え、空文字の項目は書かない
 */
export function omittedRecord(stage: number, lines: Partial<Record<string, string>> = {}): string {
  const fields: Record<string, string | undefined> = {
    判定: "省略",
    判定者: "example-judge",
    日付: "2026-12-28",
    条件: "なし",
    理由: `計画パスで段階 ${stage} の適用を「省略」にした`,
    ...lines,
  };
  return [
    `# GATE-${stage}: 判定`,
    "",
    "## 人の判定",
    "",
    ...Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== "")
      .map(([k, v]) => `- ${k}: ${v}`),
    "",
  ].join("\n");
}

/** 判定結果の指摘コード（エラーのみ） */
export function errorCodes(result: GateResult): string[] {
  return result.checks.flatMap((c) =>
    c.findings.filter((f) => f.severity === "error").map((f) => f.code),
  );
}
