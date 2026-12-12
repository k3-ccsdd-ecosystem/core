// デザイントークン（Design Tokens Community Group の Format Module 2025.10 の JSON）の検査:
// 構文、型と値、参照の解決、必須の名前、配色の組のコントラスト比（WCAG 2.2）、ダークモードのファイル。

import { finalize, readCell } from "./artifacts.js";
import { exists, readText } from "./files.js";
import { errorLine } from "./json.js";
import {
  findPlaceholders,
  findSection,
  parseMarkdown,
  parseTables,
  unquoteCell,
} from "./markdown.js";
import type { CheckResult, ContrastPair, Finding, TokenName, TokensRule } from "./types.js";

/** Format Module 2025.10 の型（Color Module の color を含む） */
export const TOKEN_TYPES = [
  "color",
  "dimension",
  "fontFamily",
  "fontWeight",
  "duration",
  "cubicBezier",
  "number",
  "strokeStyle",
  "border",
  "transition",
  "shadow",
  "gradient",
  "typography",
] as const;

/** Color Module 2025.10 の色空間と、成分ごとの範囲（[最小, 最大, 最大を含むか]。undefined は範囲なし） */
type Range = [number, number, boolean] | undefined;
const UNIT: Range = [0, 1, true];
const PERCENT: Range = [0, 100, true];
const HUE: Range = [0, 360, false];
const COLOR_SPACES: Record<string, Range[]> = {
  srgb: [UNIT, UNIT, UNIT],
  "srgb-linear": [UNIT, UNIT, UNIT],
  hsl: [HUE, PERCENT, PERCENT],
  hwb: [HUE, PERCENT, PERCENT],
  lab: [PERCENT, undefined, undefined],
  lch: [PERCENT, [0, Number.POSITIVE_INFINITY, false], HUE],
  oklab: [UNIT, undefined, undefined],
  oklch: [UNIT, [0, Number.POSITIVE_INFINITY, false], HUE],
  "display-p3": [UNIT, UNIT, UNIT],
  "a98-rgb": [UNIT, UNIT, UNIT],
  "prophoto-rgb": [UNIT, UNIT, UNIT],
  rec2020: [UNIT, UNIT, UNIT],
  "xyz-d65": [UNIT, UNIT, UNIT],
  "xyz-d50": [UNIT, UNIT, UNIT],
};

/** コントラスト比を計算できる色空間 */
export const CONTRAST_COLOR_SPACES = ["srgb", "srgb-linear", "hsl", "hwb"];

const FONT_WEIGHTS = [
  "thin",
  "hairline",
  "extra-light",
  "ultra-light",
  "light",
  "normal",
  "regular",
  "book",
  "medium",
  "semi-bold",
  "demi-bold",
  "bold",
  "extra-bold",
  "ultra-bold",
  "black",
  "heavy",
  "extra-black",
  "ultra-black",
];
const STROKE_STYLES = ["solid", "dashed", "dotted", "double", "groove", "ridge", "outset", "inset"];

const GROUP_KEYS = ["$type", "$description", "$extensions", "$deprecated", "$schema"];
const TOKEN_KEYS = ["$value", "$type", "$description", "$extensions", "$deprecated"];
const ALIAS = /^\{([^{}]+)\}$/;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isToken = (v: unknown): v is JsonObject => isObject(v) && "$value" in v;
const hasPlaceholder = (v: unknown) => JSON.stringify(v).includes("{{");

interface TokenNode {
  /** トークンのパス（例: color.background） */
  path: string;
  /** JSON の中の位置（JSON Pointer の区切りの前の各キー） */
  keys: string[];
  raw: JsonObject;
  /** 最も近い親のグループの $type */
  groupType?: string;
}

export interface ParsedTokens {
  tokens: Map<string, TokenNode>;
  problems: string[];
}

/** トークンとグループをたどり、トークンを集める（構造の誤りは problems に入れる） */
export function collectTokens(doc: JsonObject): ParsedTokens {
  const tokens = new Map<string, TokenNode>();
  const problems: string[] = [];
  const walk = (group: JsonObject, keys: string[], groupType: string | undefined) => {
    const where = keys.length === 0 ? "最上位" : `グループ ${keys.join(".")}`;
    let type = groupType;
    if ("$type" in group) {
      if (typeof group.$type !== "string") problems.push(`${where}の $type が文字列ではありません`);
      else type = group.$type;
    }
    for (const [key, value] of Object.entries(group)) {
      if (key === "$extends") {
        problems.push(`${where}の $extends には対応していません（トークンを直接書く）`);
        continue;
      }
      if (key.startsWith("$") && key !== "$root") {
        if (!GROUP_KEYS.includes(key) || (key === "$schema" && keys.length > 0)) {
          problems.push(`${where}に予約されていないプロパティ ${key} があります`);
        }
        continue;
      }
      if (/[{}.]/.test(key)) {
        problems.push(`${where}の名前「${key}」に { } . のどれかがあります`);
        continue;
      }
      const path = [...keys, key];
      if (!isObject(value)) {
        problems.push(
          `${path.join(".")} がトークン（$value を持つオブジェクト）でもグループでもありません`,
        );
        continue;
      }
      if (isToken(value)) {
        tokens.set(path.join("."), {
          path: path.join("."),
          keys: path,
          raw: value,
          groupType: type,
        });
        for (const k of Object.keys(value)) {
          if (!TOKEN_KEYS.includes(k)) {
            problems.push(
              `トークン ${path.join(".")} に予約されていないプロパティ ${k} があります`,
            );
          }
        }
      } else if (key === "$root") {
        problems.push(`${path.join(".")} に $value がありません`);
      } else {
        walk(value, path, type);
      }
    }
  };
  walk(doc, [], undefined);
  return { tokens, problems };
}

interface Resolved {
  value?: Json;
  type?: string;
  error?: string;
}

/** 参照（{group.token} と $ref の JSON Pointer）を解決し、型を決める */
export class TokenResolver {
  private readonly memo = new Map<string, Resolved>();
  private readonly doc: JsonObject;
  private readonly tokens: Map<string, TokenNode>;
  constructor(doc: JsonObject, tokens: Map<string, TokenNode>) {
    this.doc = doc;
    this.tokens = tokens;
  }

  resolve(path: string, stack: string[] = []): Resolved {
    const done = this.memo.get(path);
    if (done) return done;
    if (stack.includes(path)) {
      return { error: `参照が循環しています（${[...stack, path].join(" → ")}）` };
    }
    const node = this.tokens.get(path);
    if (!node) return { error: `参照先のトークン ${path} がありません` };
    const next = [...stack, path];
    const raw = node.raw.$value as Json;
    let result: Resolved;
    // 値の全体が 1 つのトークンへの参照なら、型も参照先から取る
    const target = this.wholeReference(raw);
    const explicit = typeof node.raw.$type === "string" ? node.raw.$type : undefined;
    if (target !== undefined) {
      const r: Resolved = target.error
        ? { error: target.error }
        : this.resolve(target.path ?? "", next);
      result = r.error
        ? { error: r.error }
        : { value: r.value, type: explicit ?? r.type ?? node.groupType };
    } else {
      const deep = this.deep(raw, next);
      result = deep.error
        ? { error: deep.error }
        : { value: deep.value, type: explicit ?? node.groupType };
    }
    if (!result.error && result.type === undefined) {
      result = { error: "型（$type）がありません（トークンか親のグループに書く）" };
    }
    if (stack.length === 0) this.memo.set(path, result);
    return result;
  }

  /** 値の全体がトークンを指す参照なら、そのトークンのパス */
  private wholeReference(raw: Json): { path?: string; error?: string } | undefined {
    if (typeof raw === "string") {
      const m = ALIAS.exec(raw);
      return m ? { path: m[1] } : undefined;
    }
    if (isObject(raw) && typeof raw.$ref === "string" && Object.keys(raw).length === 1) {
      const p = this.pointer(raw.$ref);
      if (p.error) return { error: p.error };
      if (p.token !== undefined && p.rest.length === 0) return { path: p.token };
    }
    return undefined;
  }

  /** JSON Pointer（#/a/b）をたどる。トークンに着いたら、そのパスと残りのキー */
  private pointer(ref: string): { token?: string; rest: string[]; node?: Json; error?: string } {
    if (!ref.startsWith("#/")) {
      return {
        rest: [],
        error: `$ref「${ref}」は同じファイルの JSON Pointer（#/…）ではありません`,
      };
    }
    const keys = ref
      .slice(2)
      .split("/")
      .map((k) => k.replaceAll("~1", "/").replaceAll("~0", "~"));
    let node = this.doc as Json;
    for (let i = 0; i < keys.length; i++) {
      if (isToken(node)) {
        return { token: keys.slice(0, i).join("."), rest: keys.slice(i) };
      }
      const k = keys[i] ?? "";
      if (Array.isArray(node) && /^\d+$/.test(k) && Number(k) < node.length)
        node = node[Number(k)] ?? null;
      else if (isObject(node) && k in node) node = node[k] ?? null;
      else return { rest: [], error: `$ref「${ref}」の指す場所がありません` };
    }
    if (isToken(node)) return { token: keys.join("."), rest: [] };
    return { rest: [], node };
  }

  /** 値の中の参照を解決した値 */
  private deep(raw: Json, stack: string[]): { value?: Json; error?: string } {
    if (typeof raw === "string") {
      const m = ALIAS.exec(raw);
      if (!m) return { value: raw };
      const r = this.resolve(m[1] ?? "", stack);
      return r.error ? { error: r.error } : { value: r.value };
    }
    if (Array.isArray(raw)) {
      const out: Json[] = [];
      for (const item of raw) {
        const r = this.deep(item, stack);
        if (r.error) return r;
        out.push(r.value ?? null);
      }
      return { value: out };
    }
    if (isObject(raw)) {
      if (typeof raw.$ref === "string" && Object.keys(raw).length === 1) {
        const p = this.pointer(raw.$ref);
        if (p.error) return { error: p.error };
        if (p.token === undefined) return this.deep(p.node ?? null, stack);
        const r = this.resolve(p.token, stack);
        if (r.error) return { error: r.error };
        if (p.rest.length === 0) return { value: r.value };
        if (p.rest[0] !== "$value") {
          return { error: `$ref「${raw.$ref}」はトークンの $value の外を指しています` };
        }
        let v: Json = r.value ?? null;
        for (const k of p.rest.slice(1)) {
          if (Array.isArray(v) && /^\d+$/.test(k)) v = v[Number(k)] ?? null;
          else if (isObject(v) && k in v) v = v[k] ?? null;
          else return { error: `$ref「${raw.$ref}」の指す場所がありません` };
        }
        return { value: v };
      }
      const out: JsonObject = {};
      for (const [k, item] of Object.entries(raw)) {
        const r = this.deep(item, stack);
        if (r.error) return r;
        out[k] = r.value ?? null;
      }
      return { value: out };
    }
    return { value: raw };
  }
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function checkRange(v: number, r: Range): boolean {
  if (!r) return true;
  const [min, max, inclusive] = r;
  return v >= min && (inclusive ? v <= max : v < max);
}

/** 型ごとの値の形の誤り。正しければ undefined */
export function valueProblem(type: string, v: Json): string | undefined {
  switch (type) {
    case "color": {
      if (!isObject(v)) return "色の値が colorSpace と components を持つオブジェクトではありません";
      const space = v.colorSpace;
      if (typeof space !== "string" || !(space in COLOR_SPACES)) {
        return `色空間（colorSpace）「${String(space)}」は Color Module 2025.10 の色空間ではありません`;
      }
      const ranges = COLOR_SPACES[space] ?? [];
      const c = v.components;
      if (!Array.isArray(c) || c.length !== 3)
        return "components が 3 つの成分の配列ではありません";
      for (let i = 0; i < 3; i++) {
        const x = c[i];
        if (x === "none") continue;
        if (!isNumber(x) || !checkRange(x, ranges[i])) {
          return `components の ${i + 1} つ目の値 ${JSON.stringify(x)} が色空間 ${space} の範囲外です`;
        }
      }
      if ("alpha" in v && (!isNumber(v.alpha) || v.alpha < 0 || v.alpha > 1)) {
        return `alpha ${JSON.stringify(v.alpha)} が 0〜1 の数ではありません`;
      }
      if ("hex" in v && (typeof v.hex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(v.hex))) {
        return `hex ${JSON.stringify(v.hex)} が 6 桁の # 形式ではありません`;
      }
      return undefined;
    }
    case "dimension":
      return isObject(v) && isNumber(v.value) && (v.unit === "px" || v.unit === "rem")
        ? undefined
        : "寸法の値が value（数）と unit（px / rem）を持つオブジェクトではありません";
    case "duration":
      return isObject(v) && isNumber(v.value) && (v.unit === "ms" || v.unit === "s")
        ? undefined
        : "時間の値が value（数）と unit（ms / s）を持つオブジェクトではありません";
    case "fontFamily":
      return (typeof v === "string" && v.trim() !== "") ||
        (Array.isArray(v) &&
          v.length > 0 &&
          v.every((x) => typeof x === "string" && x.trim() !== ""))
        ? undefined
        : "書体の値が、書体の名前か、名前の配列ではありません";
    case "fontWeight":
      return (isNumber(v) && v >= 1 && v <= 1000) ||
        (typeof v === "string" && FONT_WEIGHTS.includes(v))
        ? undefined
        : "文字の太さの値が 1〜1000 の数か、決まった語ではありません";
    case "cubicBezier":
      return Array.isArray(v) &&
        v.length === 4 &&
        v.every(isNumber) &&
        checkRange(v[0] as number, UNIT) &&
        checkRange(v[2] as number, UNIT)
        ? undefined
        : "cubicBezier の値が 4 つの数の配列（1 つ目と 3 つ目は 0〜1）ではありません";
    case "number":
      return isNumber(v) ? undefined : "数の値が数ではありません";
    case "strokeStyle":
      return (typeof v === "string" && STROKE_STYLES.includes(v)) || isObject(v)
        ? undefined
        : "線の形の値が決まった語かオブジェクトではありません";
    case "border":
    case "transition":
    case "typography":
      return isObject(v) ? undefined : `${type} の値がオブジェクトではありません`;
    case "shadow":
      return isObject(v) || (Array.isArray(v) && v.every(isObject))
        ? undefined
        : "影の値がオブジェクトかオブジェクトの配列ではありません";
    case "gradient":
      return Array.isArray(v) ? undefined : "グラデーションの値が配列ではありません";
    default:
      return `型「${type}」は Format Module 2025.10 の型ではありません`;
  }
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function hslToSrgb(h: number, s: number, l: number): number[] {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/** 色の相対輝度（WCAG 2.2）。計算できなければ理由の文 */
export function relativeLuminance(v: Json): number | string {
  if (!isObject(v) || !Array.isArray(v.components)) return "色の値ではありません";
  const space = String(v.colorSpace);
  if (isNumber(v.alpha) && v.alpha < 1) {
    return "alpha が 1 未満の色は、重なる色で見え方が変わるため比を計算できません（alpha を書かない）";
  }
  const [a = 0, b = 0, c = 0] = v.components.map((x) => (isNumber(x) ? x : 0));
  let linear: number[];
  switch (space) {
    case "srgb":
      linear = [a, b, c].map(srgbToLinear);
      break;
    case "srgb-linear":
      linear = [a, b, c];
      break;
    case "hsl":
      linear = hslToSrgb(a, b, c).map(srgbToLinear);
      break;
    case "hwb": {
      const w = b / 100;
      const k = c / 100;
      const rgb =
        w + k >= 1
          ? [w / (w + k), w / (w + k), w / (w + k)]
          : hslToSrgb(a, 100, 50).map((x) => x * (1 - w - k) + w);
      linear = rgb.map(srgbToLinear);
      break;
    }
    default:
      return `色空間 ${space} の比の計算に対応していません（${CONTRAST_COLOR_SPACES.join("、")} のどれかで書く）`;
  }
  const [r = 0, g = 0, bl = 0] = linear;
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

/** 2 つの相対輝度のコントラスト比（WCAG 2.2。丸めない） */
export const contrastRatio = (l1: number, l2: number) =>
  (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

/** トークンのファイル 1 つの検査 */
export function checkTokenFile(
  root: string,
  file: string,
  required: TokenName[],
  contrast: ContrastPair[],
): Finding[] {
  const findings: Finding[] = [];
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const text = readText(root, file).replace(/\r\n?/g, "\n");
  for (const p of findPlaceholders(text.split("\n"))) {
    err("placeholder.remaining", `記入欄 ${p.text} が残っています`, p.line);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    const message = (e as Error).message;
    err("json.syntax", `JSON の構文エラー: ${message}`, errorLine(text, message));
    return findings;
  }
  if (!isObject(data)) {
    err("json.type", "JSON の最上位がオブジェクトではありません");
    return findings;
  }
  const { tokens, problems } = collectTokens(data);
  for (const p of problems) err("tokens.structure", p);
  const resolver = new TokenResolver(data, tokens);
  const values = new Map<string, Resolved>();
  for (const [path, node] of tokens) {
    // 記入欄のままの値は placeholder.remaining だけを報告する
    if (hasPlaceholder(node.raw.$value)) continue;
    const r = resolver.resolve(path);
    if (r.error) {
      err(r.error.startsWith("型") ? "tokens.type" : "tokens.reference", `${path}: ${r.error}`);
      continue;
    }
    const problem = valueProblem(r.type ?? "", r.value ?? null);
    if (problem) {
      err(problem.startsWith("型") ? "tokens.type" : "tokens.value", `${path}: ${problem}`);
      continue;
    }
    values.set(path, r);
  }
  for (const n of required) {
    const node = tokens.get(n.name);
    if (!node) {
      err("tokens.required.missing", `必須の名前 ${n.name}（型 ${n.type}）のトークンがありません`);
      continue;
    }
    const type = values.get(n.name)?.type;
    if (type !== undefined && type !== n.type) {
      err("tokens.required.type", `${n.name} の型が ${type} です（テンプレートの型は ${n.type}）`);
    }
  }
  for (const pair of contrast) {
    const fg = values.get(pair.foreground);
    const bg = values.get(pair.background);
    // トークンの欠け・誤りは上で報告した
    if (fg?.type !== "color" || bg?.type !== "color") continue;
    const lf = relativeLuminance(fg.value ?? null);
    const lb = relativeLuminance(bg.value ?? null);
    const unsupported = [
      [pair.foreground, lf],
      [pair.background, lb],
    ].filter(([, l]) => typeof l === "string");
    for (const [name, reason] of unsupported) {
      err("tokens.color.unsupported", `${name}: ${reason}`);
    }
    if (typeof lf !== "number" || typeof lb !== "number") continue;
    const ratio = contrastRatio(lf, lb);
    if (ratio < pair.min) {
      err(
        "tokens.contrast",
        `${pair.foreground} と ${pair.background} のコントラスト比 ${Math.floor(ratio * 100) / 100}:1 が基準 ${pair.min}:1 未満です`,
      );
    }
  }
  return findings;
}

/** 表の列に書いたパス（前後の ` を外したもの。記入欄と空欄を除く） */
function listedPaths(root: string, ref: TokensRule["listedIn"]): string[] {
  if (!ref || !exists(root, ref.file)) return [];
  const doc = parseMarkdown(readText(root, ref.file));
  const section = findSection(doc, ref.section);
  const table = section && parseTables(doc, section).find((t) => t.header.includes(ref.column));
  if (!table) return [];
  const i = table.header.indexOf(ref.column);
  return table.rows
    .map((r) => unquoteCell(r.cells[i] ?? ""))
    .filter((v) => v !== "" && !v.includes("{{"));
}

const DTCG_EXT = ".dtcg.json";

/** デザイントークンの検査（必須のファイル、表に書いたファイル、ダークモードのファイル） */
export function checkTokens(root: string, rule: TokensRule): CheckResult {
  const findings: Finding[] = [];
  const result: CheckResult = {
    id: `tokens:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.files.join(", "),
    status: "pass",
    findings,
  };
  const files: string[] = [];
  for (const f of rule.files) {
    if (exists(root, f)) files.push(f);
    else {
      findings.push({
        code: "file.missing",
        severity: "error",
        message: `${rule.title}（${f}）がありません`,
        file: f,
      });
    }
  }
  // 表に書いたパスが無いことは、その表の検査（tables[].paths）が報告する
  for (const f of listedPaths(root, rule.listedIn)) {
    if (!files.includes(f) && exists(root, f)) files.push(f);
  }
  const contrast = rule.contrast ?? [];
  const dark = rule.dark;
  const darkNeeded = dark !== undefined && readCell(root, dark.when) === dark.when.equals;
  const darkRequired = (dark?.required ?? []).map((name) => ({
    name,
    type: rule.required.find((r) => r.name === name)?.type ?? "color",
  }));
  for (const file of files) {
    if (!file.endsWith(DTCG_EXT)) {
      findings.push({
        code: "tokens.filename",
        severity: "error",
        message: `${file} の名前が ${DTCG_EXT} で終わりません`,
        file,
      });
      continue;
    }
    findings.push(...checkTokenFile(root, file, rule.required, contrast));
    if (!dark || !darkNeeded) continue;
    const darkFile = `${file.slice(0, -DTCG_EXT.length)}${dark.suffix}`;
    if (!exists(root, darkFile)) {
      findings.push({
        code: "file.missing",
        severity: "error",
        message: `ダークモードのファイル ${darkFile} がありません（${dark.when.file} の「${dark.when.key.equals}」が「${dark.when.equals}」）`,
        file: darkFile,
      });
      continue;
    }
    findings.push(...checkTokenFile(root, darkFile, darkRequired, contrast));
  }
  return finalize(result);
}
