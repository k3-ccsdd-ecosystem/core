// OpenAPI の YAML（openapi.yaml）: 操作の x-ccsdd-id を定義、x-ccsdd-refs を参照として読む（docs/reference/process/ids.md の「定義と参照の書き方」）。

import { isMap, isScalar, isSeq, LineCounter, type Node, parseDocument } from "yaml";
import { finalize } from "./artifacts.js";
import type { Definition, IdClassifier, IdToken } from "./ids.js";
import { findPlaceholders } from "./markdown.js";
import type { CheckResult, Finding, OpenApiRule } from "./types.js";

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
const ID_KEY = "x-ccsdd-id";
const REFS_KEY = "x-ccsdd-refs";

export interface Operation {
  /** 例: "POST /tasks" */
  label: string;
  line: number;
  endLine: number;
  /** x-ccsdd-id の ID（キーが無ければ null） */
  ids: IdToken[] | null;
  /** x-ccsdd-refs の ID（キーが無ければ null） */
  refs: IdToken[] | null;
  /** responses のキー（ステータス。例: "200"） */
  responses: string[];
}

export interface OpenApiDoc {
  errors: { message: string; line?: number }[];
  operations: Operation[];
  /** x-ccsdd-id と x-ccsdd-refs の ID（それ以外の位置の ID は読まない） */
  tokens: IdToken[];
}

export function parseOpenApi(file: string, text: string, ids: IdClassifier): OpenApiDoc {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: true, prettyErrors: false });
  const lineOf = (offset: number) => lc.linePos(offset).line;
  const errors = doc.errors.map((e) => ({ message: e.message, line: lineOf(e.pos[0]) }));
  const operations: Operation[] = [];
  const tokens: IdToken[] = [];
  if (errors.length > 0) return { errors, operations, tokens };

  /** ノードの下の文字列（スカラー）の ID */
  const idsIn = (node: unknown): IdToken[] => {
    const scalars: Node[] = [];
    const walk = (n: unknown) => {
      if (isScalar(n)) scalars.push(n);
      else if (isSeq(n)) for (const item of n.items) walk(item);
    };
    walk(node);
    const found: IdToken[] = [];
    for (const s of scalars) {
      if (typeof (s as { value: unknown }).value !== "string" || !s.range) continue;
      const pos = lc.linePos(s.range[0]);
      for (const t of ids.tokens(file, [String((s as { value: unknown }).value)])) {
        found.push({ ...t, line: pos.line, column: pos.col + t.column - 1 });
      }
    }
    return found;
  };

  const paths = isMap(doc.contents) ? doc.contents.get("paths", true) : undefined;
  if (isMap(paths)) {
    for (const pathPair of paths.items) {
      const pathItem = pathPair.value;
      if (!isMap(pathItem)) continue;
      for (const opPair of pathItem.items) {
        const method = isScalar(opPair.key) ? String(opPair.key.value) : "";
        const op = opPair.value;
        if (!METHODS.includes(method) || !isMap(op)) continue;
        const keyRange = (opPair.key as Node | null)?.range;
        const start = keyRange ? lineOf(keyRange[0]) : op.range ? lineOf(op.range[0]) : 1;
        const end = op.range ? lineOf(Math.max(op.range[0], op.range[1] - 1)) : start;
        const idNode = op.get(ID_KEY, true);
        const refsNode = op.get(REFS_KEY, true);
        const opIds = op.has(ID_KEY) ? idsIn(idNode) : null;
        const opRefs = op.has(REFS_KEY) ? idsIn(refsNode) : null;
        tokens.push(...(opIds ?? []), ...(opRefs ?? []));
        const pathName = isScalar(pathPair.key) ? String(pathPair.key.value) : "?";
        const responsesNode = op.get("responses", true);
        const responses = isMap(responsesNode)
          ? responsesNode.items.flatMap((p) => (isScalar(p.key) ? [String(p.key.value)] : []))
          : [];
        operations.push({
          label: `${method.toUpperCase()} ${pathName}`,
          line: start,
          endLine: end,
          ids: opIds,
          refs: opRefs,
          responses,
        });
      }
    }
  }
  return { errors, operations, tokens };
}

/** x-ccsdd-id の定義。範囲は操作（consistency の定義の範囲に使う） */
export function openApiDefinitions(
  file: string,
  doc: OpenApiDoc,
  kinds: Set<string>,
): Definition[] {
  const defs: Definition[] = [];
  for (const op of doc.operations) {
    for (const t of op.ids ?? []) {
      if (t.kind && kinds.has(t.kind)) {
        defs.push({ id: t.id, kind: t.kind, file, line: t.line, range: [op.line, op.endLine] });
      }
    }
  }
  return defs;
}

/** openapi[] の検査: YAML の構文、全操作に x-ccsdd-id がちょうど 1 つ、x-ccsdd-refs に refKinds が 1 つ以上、responses に requiredResponses */
export function checkOpenApi(
  rule: OpenApiRule,
  text: string | undefined,
  ids: IdClassifier,
): CheckResult {
  const file = rule.path;
  const findings: Finding[] = [];
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const result: CheckResult = {
    id: `openapi:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: file,
    status: "pass",
    findings,
  };
  if (text === undefined) {
    err("file.missing", `${rule.title}（${file}）がありません`);
    return finalize(result);
  }
  for (const p of findPlaceholders(text.replace(/\r\n?/g, "\n").split("\n"))) {
    err("placeholder.remaining", `記入欄 ${p.text} が残っています`, p.line);
  }
  const doc = parseOpenApi(file, text, ids);
  for (const e of doc.errors) err("yaml.syntax", `YAML の構文エラー: ${e.message}`, e.line);
  for (const op of doc.operations) {
    const own = (op.ids ?? []).filter((t) => t.kind === rule.idKind);
    if (op.ids === null) {
      err("openapi.id.missing", `操作 ${op.label} に ${ID_KEY} がありません`, op.line);
    } else if (own.length !== 1 || op.ids.length !== 1) {
      err(
        "openapi.id.count",
        `操作 ${op.label} の ${ID_KEY} に ${rule.idKind} の ID がちょうど 1 つ必要です（${op.ids.map((t) => t.id).join(", ") || "なし"}）`,
        op.ids[0]?.line ?? op.line,
      );
    }
    const refs = (op.refs ?? []).filter((t) => t.kind !== null && rule.refKinds.includes(t.kind));
    if (refs.length === 0) {
      err(
        "openapi.refs.missing",
        `操作 ${op.label} の ${REFS_KEY} に ${rule.refKinds.join(" / ")} の ID が 1 つ以上必要です`,
        op.refs?.[0]?.line ?? op.line,
      );
    }
    for (const status of rule.requiredResponses ?? []) {
      if (!op.responses.includes(status)) {
        err(
          "openapi.response.missing",
          `操作 ${op.label} の responses に ${status} がありません`,
          op.line,
        );
      }
    }
  }
  return finalize(result);
}
