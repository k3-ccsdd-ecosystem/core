// ID の走査: 検査対象の文書（scan）、定義だけを読む文書（definitions の files）、入力記録の固定先の文書から、
// ID の出現と定義を集める。文書の種類は拡張子で決める（.md、.feature、.yaml / .yml。それ以外は ID を読まない）。

import { globFiles, matchesAny, readText } from "./files.js";
import { featureTagDefinitions, stripGherkinComments } from "./gherkin.js";
import {
  type Definition,
  type IdClassifier,
  type IdToken,
  isDefinitionToken,
  markdownDefinitions,
} from "./ids.js";
import type { FixedDoc } from "./inputs.js";
import { type MarkdownDoc, parseMarkdown } from "./markdown.js";
import { openApiDefinitions, parseOpenApi } from "./openapi.js";
import type { StageRules } from "./types.js";

export interface ReadDoc {
  tokens: IdToken[];
  definitions: Definition[];
  md?: MarkdownDoc;
  /** 構文エラーで ID の定義を読めない */
  broken: boolean;
}

/** 文書 1 つの ID の出現と、kinds の種類の定義。file は指摘に書く名前、path は拡張子の判定に使う */
export function readDocument(
  file: string,
  path: string,
  text: string,
  ids: IdClassifier,
  kinds: Set<string>,
): ReadDoc {
  if (path.endsWith(".feature")) {
    const tokens = ids.tokens(file, stripGherkinComments(text));
    const defs = kinds.size > 0 ? featureTagDefinitions(file, text, ids, kinds) : [];
    return { tokens, definitions: defs ?? [], broken: defs === null };
  }
  if (/\.ya?ml$/.test(path)) {
    const doc = parseOpenApi(file, text, ids);
    return {
      tokens: doc.tokens,
      definitions: openApiDefinitions(file, doc, kinds),
      broken: doc.errors.length > 0,
    };
  }
  if (path.endsWith(".md")) {
    const md = parseMarkdown(text);
    const tokens = ids.tokens(file, md.lines);
    const definitions = kinds.size > 0 ? markdownDefinitions(file, md, tokens, kinds) : [];
    return { tokens, definitions, md, broken: false };
  }
  return { tokens: [], definitions: [], broken: false };
}

/** 段階 2 の .feature の検査結果（gherkin[] の検査で読んだもの） */
export interface FeatureState {
  lines: Map<string, string[]>;
  definitions: Definition[];
  broken: Set<string>;
}

export interface IdScan {
  /** 検査対象の文書の ID（構文エラーのファイルを除く） */
  tokens: IdToken[];
  /** 検査対象の文書の ID（形式の検査に使う） */
  allTokens: IdToken[];
  /** 読んだすべての文書の ID（定義の範囲の検査に使う） */
  rangeTokens: IdToken[];
  /** このリポジトリの定義 */
  definitions: Definition[];
  /** 入力記録の固定先の定義 */
  fixedDefinitions: Definition[];
  /** 固定先の文書で参照されている ID（解決したとみなす。docs/reference/process/gates.md の「他リポジトリの ID」） */
  fixedReferences: Set<string>;
  /** 読んだ Markdown（ファイル、または固定先のラベル） */
  docs: Map<string, MarkdownDoc>;
}

export function scanIds(
  root: string,
  rules: StageRules,
  ids: IdClassifier,
  features: FeatureState,
  fixed: FixedDoc[],
): IdScan {
  const scan: IdScan = {
    tokens: [],
    allTokens: [],
    rangeTokens: [],
    definitions: [...features.definitions],
    fixedDefinitions: [],
    fixedReferences: new Set(),
    docs: new Map(),
  };
  const local = rules.definitions.filter((d) => d.from !== "inputs");
  const remote = rules.definitions.filter((d) => d.from === "inputs");
  const kindsOf = (path: string, defs: typeof local) =>
    new Set(defs.filter((d) => matchesAny(path, d.files)).map((d) => d.kind));

  const scanned = globFiles(root, rules.scan);
  const scannedSet = new Set(scanned);
  for (const file of scanned) {
    const text = readText(root, file);
    const kinds = kindsOf(file, local);
    const lines = features.lines.get(file);
    if (file.endsWith(".feature") && lines) {
      // gherkin[] で検査した .feature は、その結果の定義を使う
      const tokens = ids.tokens(file, lines);
      scan.allTokens.push(...tokens);
      if (!features.broken.has(file)) scan.tokens.push(...tokens);
      continue;
    }
    const r = readDocument(file, file, text, ids, kinds);
    scan.allTokens.push(...r.tokens);
    if (!r.broken) scan.tokens.push(...r.tokens);
    scan.definitions.push(...r.definitions);
    if (r.md) scan.docs.set(file, r.md);
  }
  scan.rangeTokens.push(...scan.tokens);

  // 検査対象の外にある定義の文書（例: 段階 5 が読む段階 4 の openapi.yaml）は、定義だけを読む
  for (const file of globFiles(
    root,
    local.flatMap((d) => d.files),
  )) {
    if (scannedSet.has(file)) continue;
    const r = readDocument(file, file, readText(root, file), ids, kindsOf(file, local));
    scan.definitions.push(...r.definitions);
    if (!r.broken) scan.rangeTokens.push(...r.tokens);
    if (r.md) scan.docs.set(file, r.md);
  }

  for (const d of fixed) {
    const kinds = kindsOf(d.path, remote);
    const r = readDocument(d.label, d.path, d.text, ids, kinds);
    scan.fixedDefinitions.push(...r.definitions);
    scan.rangeTokens.push(...r.tokens);
    if (r.md) scan.docs.set(d.label, r.md);
    if (!d.inRows) continue;
    for (const t of r.tokens) {
      if (t.kind !== null && !isDefinitionToken(t, r.definitions)) scan.fixedReferences.add(t.id);
    }
  }
  return scan;
}

/** 定義の引き当て。このリポジトリの定義を優先し、固定先の定義と参照も解決に使う */
export class Resolver {
  readonly local = new Map<string, Definition>();
  readonly fixed = new Map<string, Definition>();
  readonly scan: IdScan;

  constructor(scan: IdScan) {
    this.scan = scan;
    for (const d of scan.definitions) if (!this.local.has(d.id)) this.local.set(d.id, d);
    for (const d of scan.fixedDefinitions) if (!this.fixed.has(d.id)) this.fixed.set(d.id, d);
  }

  definition(id: string): Definition | undefined {
    return this.local.get(id) ?? this.fixed.get(id);
  }

  isDefined = (id: string): boolean => this.local.has(id) || this.fixed.has(id);

  isResolved = (id: string): boolean => this.isDefined(id) || this.scan.fixedReferences.has(id);

  /** 固定先だけで解決できるか（入力記録の「参照する ID」） */
  isFixedResolved = (id: string): boolean =>
    this.fixed.has(id) || this.scan.fixedReferences.has(id);

  /** すべての定義（このリポジトリ、固定先の順。ID ごとに最初の 1 つ） */
  all(): Definition[] {
    return [
      ...this.local.values(),
      ...[...this.fixed.values()].filter((d) => !this.local.has(d.id)),
    ];
  }
}
