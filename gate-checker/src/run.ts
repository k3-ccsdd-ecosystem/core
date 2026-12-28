// 完了条件の読み込みから判定結果（gate-<n>.result.json）の書き出しまで。PR 本文の検査と、入力記録の固定先の取り出しも。

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type ArtifactContext, checkArtifact, finalize, startsWithAny } from "./artifacts.js";
import { checkCountermeasures, checkIgnoreFile } from "./countermeasures.js";
import { checkTokens } from "./dtcg.js";
import { exists, globFiles, matchesAny, readText, stemOf } from "./files.js";
import { checkGenerated, type PinnedSource } from "./generated.js";
import { checkFeature } from "./gherkin.js";
import { git, gitTop, listTree, readBlobs, runGit } from "./git.js";
import { IdClassifier, type IdToken, isDefinitionToken } from "./ids.js";
import {
  checkInputs,
  type ExportOutput,
  exportInputs,
  type InputsState,
  inputsArtifact,
  loadInputs,
  normalizePath,
} from "./inputs.js";
import { checkJson } from "./json.js";
import {
  findFields,
  findSection,
  type MarkdownDoc,
  parseMarkdown,
  parseTables,
  tableHeaderAt,
  unquoteCell,
} from "./markdown.js";
import { checkOpenApi } from "./openapi.js";
import { checkPrBody, type IssueJson, type RequestIssueJson } from "./pr-body.js";
import { checkRelease, checkWorkflow } from "./release.js";
import { type FeatureState, type IdScan, Resolver, scanIds } from "./scan.js";
import { evaluateScopes, type ScopeValue } from "./scopes.js";
import {
  type ArtifactRule,
  type CellRef,
  type CheckResult,
  ConfigError,
  type Finding,
  type GateResult,
  type IdConfig,
  type PreviousRule,
  type StageRules,
} from "./types.js";
import { TOOL_NAME, TOOL_VERSION } from "./version.js";

export interface RunOptions {
  stage: number;
  /** 対象リポジトリのルート */
  root: string;
  /** ids.json と stage-<n>.json を置いたディレクトリ */
  rulesDir: string;
  /** 判定記録（gates/gate-<n>.md）も検査する */
  record?: boolean;
  /** gates/gate-<n>.result.json を書く（既定 true。subitem を指定すると書かない） */
  write?: boolean;
  /** 合否をこの小項目の成果物の検査と、その成果物の中の ID の形式・重複・参照の指摘だけで決める */
  subitem?: string;
  now?: Date;
  /** 固定先の更新の検知（main の取得。警告だけ）を行う（既定 true。前の段階の検査の中では行わない） */
  detectUpdates?: boolean;
  /** 前の段階の検査の結果（段階 → 結果）。入れ子の前の段階の検査で同じ段階を検査し直さないために共有する */
  previousCache?: Map<number, GateResult>;
}

export interface RunOutput {
  result: GateResult;
  /** 書き出したファイル（ルートからの相対パス） */
  written?: string;
}

function isRegExp(p: unknown): boolean {
  if (typeof p !== "string") return false;
  try {
    new RegExp(p, "u");
    return true;
  } catch {
    return false;
  }
}

function readJson<T>(path: string): T {
  if (!existsSync(path)) throw new ConfigError(`完了条件のファイルがありません: ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (e) {
    throw new ConfigError(`完了条件のファイルを JSON として読めません: ${path}: ${String(e)}`);
  }
}

/** 段階 3〜7 のキー（docs/reference/tools/gate-checker.md の「規則の書き方」）の形を確かめる */
function validateStageKeys(rules: StageRules, problems: string[]): string[] {
  const kinds: string[] = [];
  const scopes = rules.scopes ?? {};
  for (const a of rules.artifacts ?? []) {
    if ((a.path === undefined) === (a.files === undefined)) {
      problems.push(`成果物 ${a.id} に path か files のどちらか一方が必要です`);
    }
    for (const t of a.tables ?? []) {
      kinds.push(...Object.values(t.kinds ?? {}).flat(), ...(t.noneKinds ?? []));
      if (t.noneKinds !== undefined && !(t.none?.length ?? 0)) {
        problems.push(`成果物 ${a.id} の節 ${t.section} の noneKinds には none が必要です`);
      }
      if (t.lookup !== undefined) {
        const l = t.lookup;
        if (![l.column, l.section, l.key].every((v) => typeof v === "string" && v !== "")) {
          problems.push(
            `成果物 ${a.id} の節 ${t.section} の lookup に column、section、key が必要です`,
          );
        }
        if (Object.keys(l.inputs ?? {}).length > 0 && !(rules.inputs?.length ?? 0)) {
          problems.push("tables[].lookup.inputs を使うとき、inputs[] が必要です");
        }
      }
      const regexes: [string, string][] = [
        ...Object.values(t.kindsOrPatterns ?? {})
          .flat()
          .map((p): [string, string] => ["kindsOrPatterns", p]),
        ...Object.values(t.patterns ?? {})
          .flat()
          .map((p): [string, string] => ["patterns", p]),
        ...(t.rowValues ?? []).flatMap((r): [string, string][] => [
          ...(r.pattern === undefined
            ? []
            : [["rowValues[].pattern", r.pattern] as [string, string]]),
          ...(r.extract === undefined
            ? []
            : [["rowValues[].extract", r.extract] as [string, string]]),
        ]),
      ];
      for (const ref of t.dirs?.alsoListedIn ?? []) {
        if (!ref.file || !ref.section || !ref.column) {
          problems.push(
            `成果物 ${a.id} の節 ${t.section} の dirs.alsoListedIn に file、section、column が必要です`,
          );
        }
      }
      const at = `成果物 ${a.id} の節 ${t.section}`;
      if (t.inBlock !== undefined && (!Array.isArray(t.inBlock.columns) || !t.inBlock.section)) {
        problems.push(`${at} の inBlock に columns（配列）と section が必要です`);
      }
      for (const m of t.memberOf ?? []) {
        if (!m.column || !Array.isArray(m.from) || m.from.length === 0) {
          problems.push(`${at} の memberOf[] に column と from（1 つ以上）が必要です`);
        } else if (m.from.some((r) => !r.section || !r.column)) {
          problems.push(`${at} の memberOf[].from[] に section と column が必要です`);
        }
      }
      if (t.uniqueRows !== undefined && !(Array.isArray(t.uniqueRows) && t.uniqueRows.length > 0)) {
        problems.push(`${at} の uniqueRows は列名の配列にします`);
      }
      const e = t.expectedRows;
      if (
        e !== undefined &&
        (!Array.isArray(e.columns) ||
          e.columns.length !== 2 ||
          !Array.isArray(e.from) ||
          e.from.some((f) => !f.section || !f.column || typeof f.values !== "object"))
      ) {
        problems.push(
          `${at} の expectedRows に columns（2 つ）と from（section、column、values）が必要です`,
        );
      }
      for (const r of t.refRows ?? []) {
        if (![r.column, r.idKind, r.section, r.key].every((v) => typeof v === "string" && v)) {
          problems.push(`${at} の refRows[] に column、idKind、section、key が必要です`);
        }
        kinds.push(r.idKind);
      }
      if (t.lookup?.after !== undefined) {
        const af = t.lookup.after;
        if (![af.column, af.section, af.of].every((v) => typeof v === "string" && v)) {
          problems.push(`${at} の lookup.after に column、section、of が必要です`);
        }
      }
      for (const [key, p] of regexes) {
        try {
          new RegExp(p, "u");
        } catch {
          problems.push(
            `成果物 ${a.id} の節 ${t.section} の ${key} が正規表現として読めません: ${p}`,
          );
        }
      }
    }
    for (const h of a.headings ?? []) {
      if (!isRegExp(h.pattern)) {
        problems.push(
          `成果物 ${a.id} の headings[].pattern が正規表現として読めません: ${h.pattern}`,
        );
      }
    }
    for (const c of a.companions ?? []) {
      const perRow = c.column !== undefined || c.section !== undefined;
      if (typeof c.path !== "string" || c.path === "") {
        problems.push(`成果物 ${a.id} の companions[] に path が必要です`);
      } else if (perRow && (!c.section || !c.column || !c.path.includes("{id}"))) {
        problems.push(
          `成果物 ${a.id} の companions[] で行ごとに置くときは section、column と path の {id} が必要です`,
        );
      } else if (!perRow && c.path.includes("{id}")) {
        problems.push(
          `成果物 ${a.id} の companions[] の path の {id} には section と column が必要です`,
        );
      }
    }
  }
  for (const c of rules.coverage ?? []) {
    if (c.inHeading !== undefined && !isRegExp(c.inHeading)) {
      problems.push(`対応の検査 ${c.id} の inHeading が正規表現として読めません: ${c.inHeading}`);
    }
    const sw = c.skipWhenNone;
    if (sw !== undefined && !(sw.file && sw.section && Array.isArray(sw.none) && sw.none.length)) {
      problems.push(
        `対応の検査 ${c.id} の skipWhenNone に file、section、none（1 つ以上）が必要です`,
      );
    }
    if (c.subitem !== undefined && (typeof c.subitem !== "string" || c.gateOnly === true)) {
      problems.push(
        `対応の検査 ${c.id} の subitem は小項目の文字列で、gateOnly と併せて使えません`,
      );
    }
  }
  for (const a of rules.artifacts ?? []) {
    const nt = a.noneTogether;
    if (
      nt !== undefined &&
      !(
        nt.section &&
        Array.isArray(nt.none) &&
        nt.none.length > 0 &&
        Array.isArray(nt.sections) &&
        nt.sections.length > 0
      )
    ) {
      problems.push(
        `成果物 ${a.id} の noneTogether に section、none（1 つ以上）、sections（1 つ以上）が必要です`,
      );
    }
  }
  const prev = rules.previous;
  if (prev !== undefined) {
    const before = (n: unknown) =>
      Number.isInteger(n) && (n as number) >= 1 && (n as number) < rules.stage;
    if (
      prev.record !== undefined &&
      (!before(prev.record.stage) || !Array.isArray(prev.record.decisions))
    ) {
      problems.push("previous.record に、この段階より前の stage と decisions（配列）が必要です");
    }
    if (
      prev.passing !== undefined &&
      !(Array.isArray(prev.passing) && prev.passing.every(before))
    ) {
      problems.push("previous.passing は、この段階より前の段階番号の配列にします");
    }
  }
  for (const i of rules.inputs ?? []) {
    if (typeof i.path !== "string" || typeof i.subitem !== "string" || !Array.isArray(i.required)) {
      problems.push("inputs[] に path、subitem、required（配列）が必要です");
    }
  }
  if (rules.definitions?.some((d) => d.from === "inputs") && !(rules.inputs?.length ?? 0)) {
    problems.push("definitions[].from が inputs のとき、inputs[] が必要です");
  }
  for (const [name, s] of Object.entries(scopes)) {
    kinds.push(s.kind);
    const refScope = s.childrenOf ?? s.referencing?.scope;
    if (refScope !== undefined && !(refScope in scopes)) {
      problems.push(`範囲 ${name} が参照する範囲 ${refScope} が scopes にありません`);
    }
    if (s.emptyWithoutTable !== undefined && s.childrenOf !== undefined) {
      problems.push(`範囲 ${name} の emptyWithoutTable は childrenOf と併せて使えません`);
    }
    if (s.childrenOf === undefined && (!s.file || !s.section || !s.column)) {
      problems.push(`範囲 ${name} に file、section、column（または childrenOf）が必要です`);
    }
  }
  for (const c of rules.coverage ?? []) {
    if (c.scope !== undefined && !(c.scope in scopes)) {
      problems.push(`対応の検査 ${c.id} の範囲 ${c.scope} が scopes にありません`);
    }
    if (c.definedIn !== undefined && !c.referencedIn?.length) {
      problems.push(`対応の検査 ${c.id} の definedIn には referencedIn が必要です`);
    }
    if (
      c.inRow !== undefined &&
      (typeof c.inRow.column !== "string" ||
        typeof c.inRow.equals !== "string" ||
        !c.referencedIn?.length)
    ) {
      problems.push(`対応の検査 ${c.id} の inRow には column、equals と referencedIn が必要です`);
    }
  }
  const usesInput = (rules.artifacts ?? []).some((a) =>
    (a.tables ?? []).some((t) => (t.rowValues ?? []).some((r) => r.input !== undefined)),
  );
  if (usesInput && !(rules.inputs?.length ?? 0)) {
    problems.push("tables[].rowValues[].input を使うとき、inputs[] が必要です");
  }
  const fieldsUseInput = (rules.artifacts ?? []).some((a) =>
    (a.fields ?? []).some((f) => f.input !== undefined),
  );
  if (fieldsUseInput && !(rules.inputs?.length ?? 0)) {
    problems.push("fields[].input を使うとき、inputs[] が必要です");
  }
  for (const g of rules.generated ?? []) {
    if ([g.id, g.title, g.subitem, g.path, g.input].some((v) => typeof v !== "string")) {
      problems.push("generated[] に id、title、subitem、path、input が必要です");
    }
  }
  if ((rules.generated?.length ?? 0) > 0 && !(rules.inputs?.length ?? 0)) {
    problems.push("generated[] を使うとき、inputs[] が必要です");
  }
  for (const j of rules.json ?? []) {
    if (typeof j.files !== "string") problems.push(`JSON の成果物 ${j.id} に files が必要です`);
  }
  for (const t of rules.tokens ?? []) {
    if (!Array.isArray(t.files) || !Array.isArray(t.required)) {
      problems.push(`デザイントークン ${t.id} に files と required（配列）が必要です`);
    }
  }
  for (const o of rules.openapi ?? []) {
    if (typeof o.path !== "string") problems.push(`OpenAPI の成果物 ${o.id} に path が必要です`);
    kinds.push(o.idKind, ...(o.refKinds ?? []));
  }
  const cm = rules.countermeasures;
  if (cm !== undefined) {
    const filled = (o: object | undefined, keys: string[]) =>
      o !== undefined && keys.every((k) => typeof (o as Record<string, unknown>)[k] === "string");
    if (
      !filled(cm.options, ["file", "section", "threat", "option", "place"]) ||
      !filled(cm.decisions, ["file", "section", "threat", "decision", "option", "chosen"]) ||
      !filled(cm.choice, ["subitem"]) ||
      !Array.isArray(cm.choice?.unselectable)
    ) {
      problems.push(
        "countermeasures に options（file、section、threat、option、place）、decisions（file、section、threat、decision、option、chosen）、choice（subitem、unselectable）が必要です",
      );
    }
    if (
      cm.report !== undefined &&
      (!filled(cm.report, ["subitem", "file", "section", "threat", "decision"]) ||
        !Array.isArray(cm.report.exempt) ||
        Object.values(cm.report.links ?? {}).some((p) => !isRegExp(p)))
    ) {
      problems.push(
        "countermeasures.report に subitem、file、section、threat、decision、links（列名 → 正規表現）、exempt が必要です",
      );
    }
    const m = cm.modules;
    if (
      m !== undefined &&
      (!filled(m, ["subitem", "unlisted"]) || !Array.isArray(m.dirs) || !Array.isArray(m.places))
    ) {
      problems.push("countermeasures.modules に subitem、dirs、unlisted、places が必要です");
    }
    const f = cm.finding;
    if (
      f !== undefined &&
      (!filled(f, ["subitem", "column", "other"]) ||
        !filled(f.scan, ["file", "section", "column"]) ||
        !Array.isArray(f.found))
    ) {
      problems.push(
        "countermeasures.finding に subitem、column、scan（file、section、column）、found、other が必要です",
      );
    }
    if (
      cm.choice?.unselectableFindings !== undefined &&
      (!Array.isArray(cm.choice.unselectableFindings) || f === undefined)
    ) {
      problems.push("countermeasures.choice.unselectableFindings は配列で、finding と使います");
    }
  }
  const ig = rules.ignoreFile;
  if (ig !== undefined) {
    if (
      ![ig.id, ig.title, ig.subitem, ig.path, ig.idKind].every((v) => typeof v === "string") ||
      !Array.isArray(ig.decision?.allowed) ||
      typeof ig.expiry?.file !== "string"
    ) {
      problems.push(
        "ignoreFile に id、title、subitem、path、idKind、decision（allowed を含む）、expiry が必要です",
      );
    }
    kinds.push(ig.idKind);
  }
  const str = (v: unknown) => typeof v === "string" && v !== "";
  const cellRef = (c: unknown) => {
    const r = c as Partial<CellRef> | undefined;
    return (
      [r?.file, r?.section, r?.column, r?.key?.column].every(str) &&
      typeof r?.key?.equals === "string"
    );
  };
  for (const a of rules.artifacts ?? []) {
    if (a.afterGate === true && a.path === undefined) {
      problems.push(`成果物 ${a.id} の afterGate には path が必要です`);
    }
    for (const t of a.tables ?? []) {
      for (const r of t.rowValues ?? []) {
        const at = `成果物 ${a.id} の節 ${t.section} の rowValues（${r.key?.equals}）`;
        if (r.inColumn !== undefined && !(str(r.inColumn.section) && str(r.inColumn.column))) {
          problems.push(`${at} の inColumn に section と column が必要です`);
        }
        if (r.dir !== undefined && !(str(r.dir) && r.dir.includes("{value}"))) {
          problems.push(`${at} の dir に {value} を含むパスが必要です`);
        }
        if (r.history !== undefined && !(str(r.history.file) && str(r.history.input))) {
          problems.push(`${at} の history に file と input が必要です`);
        }
        if (r.severity !== undefined && r.severity !== "error" && r.severity !== "warning") {
          problems.push(`${at} の severity は error か warning です`);
        }
      }
    }
  }
  for (const [name, s] of Object.entries(scopes)) {
    if (
      s.where !== undefined &&
      !(str(s.where.column) && (typeof s.where.equals === "string" || str(s.where.startsWith)))
    ) {
      problems.push(`範囲 ${name} の where に column と、equals か startsWith が必要です`);
    }
  }
  const pinned = rules.previous?.pinned;
  if (
    pinned !== undefined &&
    (!str(pinned.file) ||
      !Array.isArray(pinned.decisions) ||
      !Array.isArray(pinned.rows) ||
      pinned.rows.some((r) => !str(r.input) || !Array.isArray(r.stages)))
  ) {
    problems.push("previous.pinned に file、rows（input と stages）、decisions が必要です");
  }
  if (pinned !== undefined && !(rules.inputs?.length ?? 0)) {
    problems.push("previous.pinned を使うとき、inputs[] が必要です");
  }
  const wf = rules.workflow;
  if (
    wf !== undefined &&
    (![wf.id, wf.title, wf.subitem, wf.file, wf.section].every(str) ||
      ![wf.columns?.operation, wf.columns?.workflow, wf.columns?.inputs, wf.columns?.job].every(
        str,
      ) ||
      ![wf.operations?.dispatch, wf.operations?.approve, wf.operations?.smoke].every(str) ||
      ![wf.workflowFrom?.file, wf.workflowFrom?.section, wf.workflowFrom?.column].every(str) ||
      (wf.environment !== undefined &&
        !(str(wf.environment.input) && cellRef(wf.environment.cell))))
  ) {
    problems.push(
      "workflow に id、title、subitem、file、section、columns（operation、workflow、inputs、job）、operations（dispatch、approve、smoke）、workflowFrom（file、section、column）が必要です（environment には input と cell）",
    );
  }
  const rel = rules.release;
  if (
    rel !== undefined &&
    (![rel.id, rel.title, rel.subitem, rel.file, rel.section, rel.commit, rel.record?.path].every(
      str,
    ) ||
      !Array.isArray(rel.record?.decisions) ||
      !Array.isArray(rel.same) ||
      rel.same.some((s) => !str(s.item) || !cellRef(s.cell)) ||
      (rel.inputs ?? []).some((i) => ![i.item, i.file, i.input].every(str)))
  ) {
    problems.push(
      "release に id、title、subitem、file、section、commit、record（path、decisions）、same（item と cell）が必要です（inputs には item、file、input）",
    );
  }
  return kinds;
}

/** 判定の後に作る成果物のパス（record.target と pr.rejudge から外す。L377） */
export function afterGatePaths(rules: StageRules): string[] {
  return (rules.artifacts ?? []).flatMap((a) =>
    a.afterGate === true && a.path !== undefined ? [a.path] : [],
  );
}

export function loadRules(
  rulesDir: string,
  stage: number,
): { rules: StageRules; ids: IdConfig; rulesFile: string } {
  const ids = readJson<IdConfig>(join(rulesDir, "ids.json"));
  const rulesFile = `stage-${stage}.json`;
  const rules = readJson<StageRules>(join(rulesDir, rulesFile));
  const problems: string[] = [];
  if (!Array.isArray(ids.prefixes) || typeof ids.kinds !== "object") {
    problems.push("ids.json に prefixes と kinds が必要です");
  }
  if (rules.stage !== stage) problems.push(`${rulesFile} の stage が ${stage} ではありません`);
  for (const key of ["gate", "title"] as const) {
    if (typeof rules[key] !== "string") problems.push(`${rulesFile} に ${key} が必要です`);
  }
  for (const key of ["scan", "artifacts", "definitions"] as const) {
    if (!Array.isArray(rules[key])) problems.push(`${rulesFile} に配列 ${key} が必要です`);
  }
  if (typeof rules.record?.path !== "string")
    problems.push(`${rulesFile} に record.path が必要です`);
  if (
    !Array.isArray(rules.record?.handoff) ||
    rules.record.handoff.some((p) => typeof p !== "string" || normalizePath(p) === null)
  )
    problems.push(`${rulesFile} に record.handoff（引き渡し物のパスの配列）が必要です`);
  const omitted = rules.record?.decisionsOmitted;
  if (!Array.isArray(omitted) || omitted.some((d) => typeof d !== "string" || d === "")) {
    problems.push(
      `${rulesFile} に record.decisionsOmitted（段階を行わない判定の値の配列）が必要です`,
    );
  } else {
    const both = omitted.filter((d) => rules.record.decisionsRequiringPass?.includes(d));
    if (both.length > 0) {
      problems.push(
        `${rulesFile} の record.decisionsOmitted の値 ${both.join("、")} が decisionsRequiringPass にもあります`,
      );
    }
  }
  const kinds = new Set(Object.keys(ids.kinds ?? {}));
  const usedKinds = [
    ...(rules.definitions ?? []).map((d) => d.kind),
    ...(rules.coverage ?? []).flatMap((c) => [c.each, ...(c.contextReferences ?? [])]),
    ...(rules.gherkin ?? []).flatMap((g) => [g.featureIdKind, g.scenarioIdKind]),
    ...(rules.consistency ?? []).map((c) => c.valueKind),
    ...validateStageKeys(rules, problems),
  ];
  for (const k of new Set(usedKinds))
    if (!kinds.has(k)) problems.push(`ID の種類 ${k} が ids.json にありません`);
  if (problems.length > 0) throw new ConfigError(problems.join("\n"));
  return { rules, ids, rulesFile };
}

/** US-2 < US-10 の順に並べる */
export function compareIds(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

function check(
  id: string,
  title: string,
  findings: Finding[],
  target?: string,
  subitem?: string,
): CheckResult {
  return finalize({ id, title, subitem, target, status: "pass", findings });
}

/** 小項目の成果物の中にある指摘だけを見る ID の検査（対応の検査は後の小項目に依存するため含めない） */
const SUBITEM_ID_CHECKS = ["ids:format", "ids:duplicate", "ids:unresolved"];

/** 成果物の小項目（判定の小項目を除く）と、その成果物のパス・glob */
export function subitemTargets(rules: StageRules): Map<string, string[]> {
  const targets = new Map<string, string[]>();
  const add = (subitem: string, path: string) =>
    targets.set(subitem, [...(targets.get(subitem) ?? []), path]);
  for (const a of rules.artifacts) add(a.subitem, a.files ?? a.path ?? "");
  for (const g of rules.gherkin ?? []) add(g.subitem, g.files);
  for (const j of rules.json ?? []) add(j.subitem, j.files);
  for (const t of rules.tokens ?? []) for (const f of t.files) add(t.subitem, f);
  for (const o of rules.openapi ?? []) add(o.subitem, o.path);
  for (const i of rules.inputs ?? []) add(i.subitem, i.path);
  return targets;
}

/** 入力記録を Markdown の成果物として読むときの規則（テンプレートの照合に使う） */
export const inputsArtifacts = (rules: StageRules): ArtifactRule[] =>
  (rules.inputs ?? []).map(inputsArtifact);

function selectSubitem(checks: CheckResult[], subitem: string, targets: string[]): CheckResult[] {
  const own = checks.filter((c) => c.subitem === subitem);
  const ids = checks
    .filter((c) => SUBITEM_ID_CHECKS.includes(c.id))
    .map((c) =>
      finalize({
        ...c,
        status: "pass",
        findings: c.findings.filter((f) => f.file !== undefined && matchesAny(f.file, targets)),
      }),
    );
  return [...own, ...ids];
}

/** .feature の検査（gherkin[]）。結果と、ID の走査に使う定義 */
function runGherkin(
  root: string,
  rules: StageRules,
  classifier: IdClassifier,
): { checks: { subitem: string; check: CheckResult }[]; features: FeatureState } {
  const features: FeatureState = { lines: new Map(), definitions: [], broken: new Set() };
  const checks: { subitem: string; check: CheckResult }[] = [];
  for (const g of rules.gherkin ?? []) {
    const files = globFiles(root, [g.files]);
    const findings: Finding[] = [];
    if (files.length < (g.minFiles ?? 1)) {
      findings.push({
        code: "gherkin.files.min",
        severity: "error",
        message: `${g.files} に一致するファイルが ${g.minFiles ?? 1} 件以上必要です（${files.length} 件）`,
      });
    }
    for (const file of files) {
      const r = checkFeature(g, file, readText(root, file), classifier);
      findings.push(...r.findings);
      features.definitions.push(...r.definitions);
      features.lines.set(file, r.lines);
      if (r.broken) features.broken.add(file);
    }
    checks.push({
      subitem: g.subitem,
      check: check(`gherkin:${g.id}`, `${g.subitem} ${g.title}`, findings, g.files, g.subitem),
    });
  }
  return { checks, features };
}

/** 固定先から読む文書: 固定先の定義の文書と、固定先の表から作る範囲の文書 */
function fixedFiles(rules: StageRules): string[] {
  return [
    ...rules.definitions.filter((d) => d.from === "inputs").flatMap((d) => d.files),
    ...Object.values(rules.scopes ?? {}).flatMap((s) =>
      s.from === "inputs" && s.file ? [s.file] : [],
    ),
  ];
}

interface Prepared {
  rules: StageRules;
  ids: IdConfig;
  rulesFile: string;
  classifier: IdClassifier;
  gherkin: ReturnType<typeof runGherkin>;
  inputs: InputsState;
  scan: IdScan;
  resolver: Resolver;
}

/** 完了条件を読み、.feature の検査、固定先の取得、ID の走査まで行う */
function prepare(rulesDir: string, stage: number, root: string, top?: string | null): Prepared {
  const { rules, ids, rulesFile } = loadRules(rulesDir, stage);
  const classifier = new IdClassifier(ids);
  const gherkin = runGherkin(root, rules, classifier);
  const inputs = loadInputs(root, rules, { files: fixedFiles(rules), record: rules.record, top });
  const scan = scanIds(root, rules, classifier, gherkin.features, inputs.docs);
  return {
    rules,
    ids,
    rulesFile,
    classifier,
    gherkin,
    inputs,
    scan,
    resolver: new Resolver(scan),
  };
}

function idChecks(
  root: string,
  p: Prepared,
  scopes: Map<string, ScopeValue>,
  gate: boolean,
): CheckResult[] {
  const { rules, scan, resolver, classifier } = p;
  const { tokens } = scan;
  const results: CheckResult[] = [];

  const format: Finding[] = scan.allTokens
    .filter((t) => t.kind === null)
    .map((t) => ({
      code: "id.format",
      severity: "error",
      message: `ID の形式が不正です: ${t.id}（形式は .ccsdd/docs/reference/process/ids.md）`,
      file: t.file,
      line: t.line,
    }));
  results.push(check("ids:format", "ID の形式", format));

  const duplicate: Finding[] = [];
  for (const d of scan.definitions) {
    const prev = resolver.local.get(d.id);
    if (prev && prev !== d) {
      duplicate.push({
        code: "id.duplicate",
        severity: "error",
        message: `ID ${d.id} が重複して定義されています（最初の定義: ${prev.file}:${prev.line}）`,
        file: d.file,
        line: d.line,
      });
    }
  }
  results.push(check("ids:duplicate", "ID の重複", duplicate));

  const references = tokens.filter(
    (t) => t.kind !== null && !isDefinitionToken(t, scan.definitions),
  );
  const unresolved: Finding[] = references
    .filter((t) => !resolver.isResolved(t.id))
    .map((t) => ({
      code: "id.unresolved",
      severity: "error",
      message: `参照先の ID ${t.id} が定義されていません`,
      file: t.file,
      line: t.line,
    }));
  results.push(check("ids:unresolved", "ID 参照の解決", unresolved));

  const tableCache = new Map<string, ReturnType<typeof parseTables>>();
  const columnOf = (t: IdToken): string | undefined => {
    const doc = scan.docs.get(t.file);
    if (!doc) return undefined;
    if (!tableCache.has(t.file)) tableCache.set(t.file, parseTables(doc));
    return tableHeaderAt(doc, t.line, t.column, tableCache.get(t.file));
  };
  const definitions = resolver.all();

  for (const c of rules.coverage ?? []) {
    if (c.gateOnly && !gate) continue;
    const sw = c.skipWhenNone;
    if (sw) {
      // 表を置かない節で、検査の対象が無いことを示す成果物（例: 再試験をしない再試験結果。L412）
      const doc =
        scan.docs.get(sw.file) ??
        (exists(root, sw.file) ? parseMarkdown(readText(root, sw.file)) : undefined);
      const s = doc ? findSection(doc, sw.section) : undefined;
      if (doc && s && startsWithAny(doc, s, sw.none)) {
        results.push({
          ...check(`coverage:${c.id}`, c.title, [], undefined, c.subitem),
          status: "skip",
          reason: `${sw.file} の節「${sw.section}」が「${sw.none.join("」か「")}」`,
        });
        continue;
      }
    }
    const severity = c.severity ?? "error";
    const findings: Finding[] = [];
    const scope = c.scope === undefined ? undefined : scopes.get(c.scope);
    for (const problem of scope?.problems ?? []) {
      findings.push({
        code: "scope.unresolved",
        severity: "error",
        message: `範囲「${c.scope}」を決められません: ${problem}`,
      });
    }
    const inSection = (t: IdToken) => {
      if (!c.inSection) return true;
      const doc = scan.docs.get(t.file);
      const s = doc ? findSection(doc, c.inSection) : undefined;
      return s !== undefined && t.line >= s.startLine && t.line <= s.endLine;
    };
    const columns =
      c.inColumn === undefined ? undefined : Array.isArray(c.inColumn) ? c.inColumn : [c.inColumn];
    const inColumn = (t: IdToken) => !columns || columns.includes(columnOf(t) ?? "");
    const inBlock = (t: IdToken) =>
      !c.inBlock || scan.docs.get(t.file)?.inFence[t.line - 1] === true;
    const headingRe = c.inHeading === undefined ? undefined : new RegExp(c.inHeading, "u");
    const inHeading = (t: IdToken) => {
      if (!headingRe) return true;
      const h = scan.docs.get(t.file)?.headings.find((x) => x.line === t.line);
      return h !== undefined && headingRe.exec(h.text)?.[1] === t.id;
    };
    // 参照のある行の、別の列の値（例: 結果の表で「結果」が「合格」の行）
    const inRow = (t: IdToken) => {
      if (!c.inRow) return true;
      const doc = scan.docs.get(t.file);
      if (!doc) return false;
      if (!tableCache.has(t.file)) tableCache.set(t.file, parseTables(doc));
      for (const tb of tableCache.get(t.file) ?? []) {
        const row = tb.rows.find((r) => r.line === t.line);
        if (!row) continue;
        const i = tb.header.indexOf(c.inRow.column);
        return i >= 0 && unquoteCell(row.cells[i] ?? "") === c.inRow.equals;
      }
      return false;
    };
    const where = (files: string[]) =>
      `${files.join(", ")}${c.inSection ? ` の節「${c.inSection}」` : ""}${columns ? ` の列「${columns.join("」か「")}」` : ""}${c.inRow ? ` の${c.inRow.column}が「${c.inRow.equals}」の行` : ""}${c.inBlock ? " のコードブロック" : ""}${c.inHeading ? ` の見出し（${c.inHeading}）` : ""}`;
    if (c.definedIn) {
      // 逆向きの検査: 参照のそれぞれが、決まった節で定義されている
      const { file, section } = c.definedIn;
      const doc = scan.docs.get(file);
      const s = doc ? findSection(doc, section) : undefined;
      const seen = new Set<string>();
      for (const t of references) {
        if (t.kind !== c.each || seen.has(`${t.file}:${t.id}`)) continue;
        if (!matchesAny(t.file, c.referencedIn ?? []) || !inSection(t) || !inColumn(t)) continue;
        if (!inRow(t) || !inBlock(t) || !inHeading(t)) continue;
        seen.add(`${t.file}:${t.id}`);
        const d = resolver.local.get(t.id);
        if (d && s && d.file === file && d.line >= s.startLine && d.line <= s.endLine) continue;
        findings.push({
          code: "id.coverage",
          severity,
          message: `${t.id}（${where(c.referencedIn ?? [])}）が ${file} の節「${section}」で定義されていません`,
          file: t.file,
          line: t.line,
        });
      }
      results.push(check(`coverage:${c.id}`, c.title, findings, undefined, c.subitem));
      continue;
    }
    const stems =
      c.files === undefined ? undefined : new Set(globFiles(root, [c.files]).map(stemOf));
    for (const d of definitions) {
      if (d.kind !== c.each) continue;
      if (scope && !scope.ids.has(d.id)) continue;
      if (c.referencedIn) {
        const referenced = references.some(
          (t) =>
            t.id === d.id &&
            matchesAny(t.file, c.referencedIn ?? []) &&
            inSection(t) &&
            inColumn(t) &&
            inRow(t) &&
            inBlock(t) &&
            inHeading(t),
        );
        if (!referenced) {
          findings.push({
            code: "id.coverage",
            severity,
            message: `${d.id} が ${where(c.referencedIn)} で参照されていません`,
            file: d.file,
            line: d.line,
          });
        }
      }
      if (stems && !stems.has(d.id)) {
        findings.push({
          code: "id.file",
          severity,
          message: `${d.id} のファイル（${c.files} のうち名前が ${d.id} のもの）がありません`,
          file: d.file,
          line: d.line,
        });
      }
      for (const kind of c.contextReferences ?? []) {
        const inRange = scan.rangeTokens.some(
          (t) =>
            t.file === d.file &&
            t.line >= d.range[0] &&
            t.line <= d.range[1] &&
            !(t.line === d.line && t.id === d.id) &&
            t.kind === kind,
        );
        if (!inRange) {
          findings.push({
            code: "id.context",
            severity,
            message: `${d.id} の定義（${d.file}:${d.range[0]}-${d.range[1]}）に ${kind} の参照がありません`,
            file: d.file,
            line: d.line,
          });
        }
      }
    }
    results.push(check(`coverage:${c.id}`, c.title, findings, undefined, c.subitem));
  }

  for (const c of rules.consistency ?? []) {
    if (c.gateOnly && !gate) continue;
    const severity = c.severity ?? "error";
    const findings: Finding[] = [];
    const doc = scan.docs.get(c.file);
    const section = doc ? findSection(doc, c.section) : undefined;
    const table =
      doc && section
        ? parseTables(doc, section).find(
            (t) => t.header.includes(c.keyColumn) && t.header.includes(c.valueColumn),
          )
        : undefined;
    // 文書・節・表の欠落は成果物の検査が報告する
    const ki = table?.header.indexOf(c.keyColumn) ?? -1;
    const vi = table?.header.indexOf(c.valueColumn) ?? -1;
    for (const row of table?.rows ?? []) {
      const idsIn = (cell: string | undefined) => classifier.tokens(c.file, [cell ?? ""]);
      const values = idsIn(row.cells[vi]).filter((t) => t.kind === c.valueKind);
      for (const key of idsIn(row.cells[ki]).filter((t) => t.kind !== null)) {
        const d = resolver.definition(key.id);
        if (!d) continue; // 未解決の参照は ids:unresolved が報告する
        for (const v of values) {
          const written = scan.rangeTokens.some(
            (t) =>
              t.file === d.file && t.line >= d.range[0] && t.line <= d.range[1] && t.id === v.id,
          );
          if (!written) {
            findings.push({
              code: "id.consistency",
              severity,
              message: `${key.id} の行の${c.valueColumn} ${v.id} が、${key.id} の定義（${d.file}）に書かれていません`,
              file: c.file,
              line: row.line,
            });
          }
        }
      }
    }
    results.push(check(`consistency:${c.id}`, c.title, findings, c.file, c.subitem));
  }
  return results;
}

function checkRecord(
  root: string,
  rules: StageRules,
  artifactsPassed: boolean,
): { check: CheckResult; decision: string | null } {
  const rule = rules.record;
  const result = checkArtifact(root, { ...rule, required: true }, "record");
  if (!existsSync(join(root, rule.path))) return { check: result, decision: null };
  const doc = parseMarkdown(readText(root, rule.path));
  result.findings.push(...checkRecordTitle(doc, rules), ...checkDecisionCount(doc, rule));
  const decision = findFields(doc, rule.decisionKey)[0];
  if (decision && rule.decisionsRequiringPass.includes(decision.value) && !artifactsPassed) {
    result.findings.push({
      code: "record.decision.inconsistent",
      severity: "error",
      message: `判定が「${decision.value}」ですが、成果物の機械チェックが不合格です`,
      file: rule.path,
      line: decision.line,
    });
  }
  result.findings.push(...checkHandoff(doc, rule), ...checkTarget(root, doc, rules));
  return { check: finalize(result), decision: decision?.value || null };
}

/** 判定記録の題（# 見出し）が GATE-<n> で始まる */
function checkRecordTitle(doc: MarkdownDoc, rules: StageRules): Finding[] {
  const title = doc.headings.find((h) => h.level === 1);
  if (title && new RegExp(`^${rules.gate}(?:[:：\\s]|$)`).test(title.text)) return [];
  return [
    {
      code: "record.gate.id",
      severity: "error",
      message: `判定記録の題（# 見出し）が ${rules.gate} で始まっていません`,
      file: rules.record.path,
      line: title?.line,
    },
  ];
}

/**
 * 判定記録の「判定」の箇条（record.decisionKey）が 1 つだけ（L476）。判定の値は最初の箇条で読むため、
 * 2 つ目からの箇条を指摘する。コードブロックと HTML コメントの中は findFields が読まない
 */
function checkDecisionCount(doc: MarkdownDoc, rule: StageRules["record"]): Finding[] {
  const fields = findFields(doc, rule.decisionKey);
  return fields.slice(1).map((f) => ({
    code: "record.decision.multiple",
    severity: "error" as const,
    message: `「${rule.decisionKey}」の箇条が ${fields.length} 件あります（判定は最初の箇条「${fields[0]?.value ?? ""}」で読みます）。「人の判定」の節の 1 件だけを残してください`,
    file: rule.path,
    line: f.line,
  }));
}

/** 判定記録があり、判定が段階を行わない値（record.decisionsOmitted。L469）ならその値。それ以外は null */
function omittedDecision(root: string, rules: StageRules): string | null {
  const rule = rules.record;
  if (!exists(root, rule.path)) return null;
  const value = findFields(parseMarkdown(readText(root, rule.path)), rule.decisionKey)[0]?.value;
  return value !== undefined && rule.decisionsOmitted.includes(value) ? value : null;
}

/**
 * 省略の判定記録の検査（docs/reference/process/gates.md の「判定記録」の「省略の判定記録」。L469）:
 * 記入欄の残り、ツール呼び出しの記法のタグだけの行、題、fields、判定の箇条の数（L476）だけ。節・表・引き渡し物・対象のコミットは求めない
 */
function checkOmittedRecord(root: string, rules: StageRules): CheckResult {
  const rule = rules.record;
  const result = checkArtifact(
    root,
    {
      id: rule.id,
      title: rule.title,
      subitem: rule.subitem,
      path: rule.path,
      required: true,
      fields: rule.fields,
    },
    "record",
  );
  if (!exists(root, rule.path)) return result;
  const doc = parseMarkdown(readText(root, rule.path));
  result.findings.push(...checkRecordTitle(doc, rules), ...checkDecisionCount(doc, rule));
  return finalize(result);
}

/** 表の列の値（前後の ` を外す）と行番号。節か列が無ければ空 */
function columnValues(
  doc: MarkdownDoc,
  sectionName: string,
  column: string,
): { value: string; line: number }[] {
  const section = findSection(doc, sectionName);
  const table = section
    ? parseTables(doc, section).find((t) => t.header.includes(column))
    : undefined;
  if (!table) return [];
  const ci = table.header.indexOf(column);
  return table.rows.map((r) => ({ value: unquoteCell(r.cells[ci] ?? ""), line: r.line }));
}

/** 「引き渡し物」に、段階の文書の「判定と引き渡し物」の表のパスがすべてある（L190） */
function checkHandoff(doc: MarkdownDoc, rule: StageRules["record"]): Finding[] {
  const section = findSection(doc, "引き渡し物");
  if (!section) return []; // 節の欠けは必須節の検査が指摘する
  const handed = new Set(
    columnValues(doc, "引き渡し物", "パス").map((v) => normalizePath(v.value)),
  );
  return rule.handoff
    .filter((p) => !handed.has(normalizePath(p)))
    .map((p) => ({
      code: "record.handoff.missing",
      severity: "error" as const,
      message: `「引き渡し物」にパス ${p} がありません（段階の文書の「判定と引き渡し物」の表）`,
      file: rule.path,
      line: section.heading.line,
    }));
}

/** 段階の成果物の置き場（docs/<段階番号 2 桁>-<英名>/。L1）の git の pathspec */
export const stageDocsPathspec = (stage: number) =>
  `:(glob)docs/${String(stage).padStart(2, "0")}-*/**`;

/**
 * 「対象」のコミットが HEAD の履歴にあり、そのコミットと作業ツリーの間で段階の成果物の置き場に差が無い（L191。
 * 判定の後に作る成果物は除く）。
 * ルートが git の作業ツリーのトップでないとき（git 管理外、別のリポジトリの中の試験の資材など）と、
 * コミットが 1 つも無いリポジトリ（判定記録がまだコミットされていない）では検査しない。
 */
function checkTarget(root: string, doc: MarkdownDoc, rules: StageRules): Finding[] {
  if (
    git(root, ["rev-parse", "--show-prefix"]) !== "" ||
    git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]) === null
  )
    return [];
  const findings: Finding[] = [];
  const file = rules.record.path;
  const err = (code: string, message: string, line: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const spec = stageDocsPathspec(rules.stage);
  const seen = new Set<string>();
  for (const { value, line } of columnValues(doc, "対象", "コミット")) {
    if (value === "" || seen.has(value)) continue; // 空の欄は表の検査が指摘する
    seen.add(value);
    const commit = /^[0-9a-f]{7,40}$/.test(value)
      ? git(root, ["rev-parse", "--verify", "--quiet", `${value}^{commit}`])
      : null;
    if (commit === null) {
      err("record.target.commit", `「対象」のコミット ${value} がリポジトリにありません`, line);
      continue;
    }
    if (!runGit(root, ["merge-base", "--is-ancestor", commit, "HEAD"]).ok) {
      err(
        "record.target.commit",
        `「対象」のコミット ${value} が HEAD の履歴にありません（判定の PR を squash か rebase でマージしたときに起きる）`,
        line,
      );
      continue;
    }
    const changed = git(root, ["diff", "--name-only", "--no-renames", commit, "--", spec]);
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "--", spec]);
    // 判定の後に作る成果物（例: 段階 12 のリリース記録）の変更は数えない（L377）
    const after = new Set(afterGatePaths(rules).map(normalizePath));
    const files = [...(changed ?? "").split("\n"), ...(untracked ?? "").split("\n")].filter(
      (f) => f !== "" && !after.has(normalizePath(f)),
    );
    if (changed === null || untracked === null) {
      err("record.target.commit", `「対象」のコミット ${value} との差分を読めません`, line);
    } else if (files.length > 0) {
      const shown =
        files.slice(0, 5).join("、") + (files.length > 5 ? ` ほか ${files.length - 5} 件` : "");
      err(
        "record.target.changed",
        `「対象」のコミット ${value.slice(0, 12)} の後に段階の成果物が変わっています（${shown}）。判定の小項目を起動し直して判定記録を書き直す`,
        line,
      );
    }
  }
  return findings;
}

export const resultPath = (stage: number) => `gates/gate-${stage}.result.json`;

function summarize(checks: CheckResult[]): GateResult["summary"] {
  const findings = checks.flatMap((c) => c.findings);
  return {
    checks: checks.length,
    failed: checks.filter((c) => c.status === "fail").length,
    skipped: checks.filter((c) => c.status === "skip").length,
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
  };
}

/** 入力記録の「入力」→ その行のコミット（40 桁の形の行だけ。同じ名前の行が複数あれば最初の行） */
function inputCommits(inputs: InputsState): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of inputs.records) {
    for (const st of r.rows ?? []) {
      const { input, commit } = st.row;
      if (input !== "" && /^[0-9a-f]{40}$/.test(commit) && !map.has(input)) map.set(input, commit);
    }
  }
  return map;
}

/** 入力記録の「入力」→ その行のリポジトリ、コミット、パス（同じ名前の行が複数あれば最初の行） */
function inputSources(inputs: InputsState): Map<string, PinnedSource> {
  const map = new Map<string, PinnedSource>();
  for (const r of inputs.records) {
    for (const st of r.rows ?? []) {
      const { input, repo, commit, path } = st.row;
      if (input !== "" && !map.has(input)) map.set(input, { repo, commit, path });
    }
  }
  return map;
}

/**
 * 同じリポジトリの前の段階（docs/reference/process/gates.md の段階 9 の「前の段階」。L340）:
 * 判定記録の判定の値と、前の段階の完了条件の検査（判定記録を含む。PR ごとの検査と同じ形）の合否
 */
function checkPrevious(options: RunOptions, rule: PreviousRule, inputs: InputsState): CheckResult {
  const { root } = options;
  const findings: Finding[] = [];
  if (rule.pinned) findings.push(...checkPinnedRecords(rule.pinned, inputs));
  if (rule.record) {
    const { stage, decisions } = rule.record;
    const path = `gates/gate-${stage}.md`;
    if (!exists(root, path)) {
      findings.push({
        code: "previous.record.missing",
        severity: "error",
        message: `段階 ${stage} の判定記録 ${path} がありません`,
        file: path,
      });
    } else {
      const doc = parseMarkdown(readText(root, path));
      const decision = findFields(doc, "判定")[0];
      if (!decision || !decisions.includes(decision.value)) {
        findings.push({
          code: "previous.record.decision",
          severity: "error",
          message: `段階 ${stage} の判定記録の判定が「${decision?.value ?? ""}」です（${decisions.join(" か ")} が必要）`,
          file: path,
          line: decision?.line,
        });
      }
    }
  }
  const cache = options.previousCache ?? new Map<number, GateResult>();
  for (const stage of rule.passing ?? []) {
    const result =
      cache.get(stage) ??
      runGate({
        stage,
        root,
        rulesDir: options.rulesDir,
        record: true,
        write: false,
        now: options.now,
        // 更新の検知は警告だけで合否を変えないため、前の段階の検査では main を取得しない
        detectUpdates: false,
        previousCache: cache,
      }).result;
    cache.set(stage, result);
    if (result.passed) continue;
    const failed = result.checks.filter((c) => c.status === "fail").map((c) => c.title);
    const shown =
      failed.slice(0, 5).join("、") + (failed.length > 5 ? ` ほか ${failed.length - 5} 件` : "");
    findings.push({
      code: "previous.failed",
      severity: "error",
      message: `段階 ${stage}（${result.gate} ${result.title}）の完了条件の検査が不合格です（不合格の検査: ${shown}）。再判定が要る段階のため、段階 ${stage} を再判定する（.ccsdd/docs/reference/process/common.md の「再判定」）`,
    });
  }
  return check("previous", "前の段階", findings);
}

/**
 * 他リポジトリの段階の判定記録（docs/reference/process/gates.md の段階 12 の「前の段階」。L376）:
 * 入力記録の行の固定先のコミットにある gates/gate-<n>.md の判定の値
 */
function checkPinnedRecords(
  rule: NonNullable<PreviousRule["pinned"]>,
  inputs: InputsState,
): Finding[] {
  const findings: Finding[] = [];
  const file = rule.file;
  const err = (code: string, message: string, line?: number) =>
    findings.push({ code, severity: "error", message, file, line });
  const rows = inputs.records.find((r) => normalizePath(r.rule.path) === normalizePath(file))?.rows;
  for (const { input, stages } of rule.rows) {
    const st = rows?.find((r) => r.row.input === input);
    if (!st) {
      err("previous.pinned.missing", `入力記録 ${file} に「${input}」の行がありません`);
      continue;
    }
    const { repo, commit, line } = st.row;
    if (!st.available || inputs.top === null) {
      // 形式と取得の失敗は入力記録の検査が報告する
      err(
        "previous.pinned.unavailable",
        `「${input}」の固定先（${repo} のコミット ${commit.slice(0, 7)}）を読めないため、段階 ${stages.join("・")} の判定記録を確かめられません`,
        line,
      );
      continue;
    }
    const paths = stages.map((n) => `gates/gate-${n}.md`);
    const blobs = readBlobs(inputs.top, commit, paths);
    for (const path of paths) {
      const blob = blobs.get(path);
      if (!blob) {
        err(
          "previous.pinned.missing",
          `「${input}」の固定先（${repo} のコミット ${commit.slice(0, 7)}）に判定記録 ${path} がありません`,
          line,
        );
        continue;
      }
      const decision = findFields(parseMarkdown(blob.toString("utf8")), "判定")[0]?.value ?? "";
      if (!rule.decisions.includes(decision)) {
        err(
          "previous.pinned.decision",
          `「${input}」の固定先（${repo} のコミット ${commit.slice(0, 7)}）の ${path} の判定が「${decision}」です（${rule.decisions.join(" か ")} が必要）`,
          line,
        );
      }
    }
  }
  return findings;
}

export function runGate(options: RunOptions): RunOutput {
  const { stage, root, subitem } = options;
  const loaded = loadRules(options.rulesDir, stage);
  const targets = subitem === undefined ? undefined : subitemTargets(loaded.rules).get(subitem);
  if (subitem !== undefined) {
    if (options.record) throw new ConfigError("--subitem と --record は同時に指定できません");
    if (!targets) {
      const known = [...subitemTargets(loaded.rules).keys()].sort(compareIds).join(", ");
      throw new ConfigError(
        `小項目 ${subitem} は段階 ${stage} の成果物の小項目ではありません（成果物の小項目: ${known}）`,
      );
    }
  }
  if (options.record) {
    // 省略の判定記録の段階は、成果物・入力記録・ID と前の段階を検査しない（L469）
    const omitted = omittedDecision(root, loaded.rules);
    if (omitted !== null) {
      const record = checkOmittedRecord(root, loaded.rules);
      return finishGate(options, loaded, {
        checks: [record],
        passed: record.status !== "fail",
        artifactsPassed: true,
        decision: omitted,
        ids: {},
      });
    }
  }
  const p = prepare(options.rulesDir, stage, root);
  const { rules, classifier, resolver, inputs } = p;
  const gate = subitem === undefined;
  const ctx: ArtifactContext = {
    gate,
    ids: classifier,
    inputNames: (rules.inputs?.length ?? 0) > 0 ? inputs.names : undefined,
    inputCommits: inputCommits(inputs),
    isDefined: resolver.isDefined,
    root,
  };

  // 成果物の検査は小項目の順に並べる
  const bySubitem: { subitem: string; check: CheckResult }[] = [];
  for (const a of rules.artifacts)
    bySubitem.push({ subitem: a.subitem, check: checkArtifact(root, a, "artifact", ctx) });
  bySubitem.push(...p.gherkin.checks);
  for (const j of rules.json ?? [])
    bySubitem.push({ subitem: j.subitem, check: checkJson(root, j, ctx.inputNames) });
  for (const t of rules.tokens ?? [])
    bySubitem.push({ subitem: t.subitem, check: checkTokens(root, t) });
  for (const o of rules.openapi ?? []) {
    const text = exists(root, o.path) ? readText(root, o.path) : undefined;
    bySubitem.push({ subitem: o.subitem, check: checkOpenApi(o, text, classifier) });
  }
  const sources = inputSources(inputs);
  for (const g of rules.generated ?? [])
    bySubitem.push({
      subitem: g.subitem,
      check: checkGenerated(root, g, sources.get(g.input), gate),
    });
  if (rules.countermeasures) {
    for (const c of checkCountermeasures(root, rules.countermeasures, gate)) {
      bySubitem.push({ subitem: c.subitem ?? "", check: c });
    }
  }
  if (rules.ignoreFile) {
    bySubitem.push({
      subitem: rules.ignoreFile.subitem,
      check: checkIgnoreFile(root, rules.ignoreFile, classifier),
    });
  }
  if (rules.workflow)
    bySubitem.push({ subitem: rules.workflow.subitem, check: checkWorkflow(root, rules.workflow) });
  if (rules.release)
    bySubitem.push({ subitem: rules.release.subitem, check: checkRelease(root, rules.release) });
  for (const r of inputs.records) {
    // 固定先の更新の検知（main の取得）は、入力記録を検査するときだけ行う
    const detectUpdates = options.detectUpdates !== false && (gate || subitem === r.rule.subitem);
    bySubitem.push({
      subitem: r.rule.subitem,
      check: checkInputs(root, r, inputs, classifier, resolver.isFixedResolved, { detectUpdates }),
    });
  }
  let checks = bySubitem.sort((a, b) => compareIds(a.subitem, b.subitem)).map((x) => x.check);
  // 前の段階の検査は判定でだけ行う（小項目の機械チェックの合否に含めないため、前の段階の検査も動かさない）
  if (gate && rules.previous) checks.unshift(checkPrevious(options, rules.previous, inputs));

  const scopes = evaluateScopes(
    rules.scopes ?? {},
    (file, fromInputs) => {
      if (fromInputs) {
        const d = inputs.docs.find((x) => x.inRows && x.path === file);
        const doc = d ? p.scan.docs.get(d.label) : undefined;
        return d && doc ? { doc, label: d.label } : undefined;
      }
      const doc =
        p.scan.docs.get(file) ??
        (exists(root, file) ? parseMarkdown(readText(root, file)) : undefined);
      return doc ? { doc, label: file } : undefined;
    },
    classifier,
    resolver.all().map((d) => d.id),
  );
  checks.push(...idChecks(root, p, scopes, gate));
  if (subitem !== undefined && targets) checks = selectSubitem(checks, subitem, targets);

  const artifactsPassed = checks.every((c) => c.status !== "fail");
  let passed = artifactsPassed;
  let decision: string | null = null;
  if (options.record) {
    const record = checkRecord(root, rules, artifactsPassed);
    checks.push(record.check);
    decision = record.decision;
    // 保留・No-Go は成果物の合格を前提にしない（docs/reference/process/gates.md の「判定の値」と「判定記録」）
    const requiresPass =
      decision === null || rules.record.decisionsRequiringPass.includes(decision);
    passed = record.check.status !== "fail" && (artifactsPassed || !requiresPass);
  }

  const defined: Record<string, string[]> = {};
  for (const id of new Set(p.scan.definitions.map((d) => d.id))) {
    const kind = classifier.classify(id) ?? "unknown";
    defined[kind] = [...(defined[kind] ?? []), id];
  }
  for (const k of Object.keys(defined)) defined[k]?.sort(compareIds);

  return finishGate(options, p, { checks, passed, artifactsPassed, decision, ids: defined });
}

/** 検査の結果を GateResult にまとめ、指定があれば gates/gate-<n>.result.json に書く */
function finishGate(
  options: RunOptions,
  loaded: { rules: StageRules; rulesFile: string },
  outcome: Pick<GateResult, "checks" | "passed" | "artifactsPassed" | "decision" | "ids">,
): RunOutput {
  const { stage, root, subitem } = options;
  const out = resultPath(stage);
  const commit = git(root, ["rev-parse", "HEAD"]);
  const status = git(root, ["status", "--porcelain", "--", ".", `:(exclude)${out}`]);
  const result: GateResult = {
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    stage,
    gate: loaded.rules.gate,
    title: loaded.rules.title,
    mode: options.record ? "record" : "artifacts",
    checkedAt: (options.now ?? new Date()).toISOString(),
    commit,
    dirty: status === null ? null : status !== "",
    rules: loaded.rulesFile,
    ...(subitem === undefined ? {} : { subitem }),
    passed: outcome.passed,
    artifactsPassed: outcome.artifactsPassed,
    decision: outcome.decision,
    summary: summarize(outcome.checks),
    checks: outcome.checks,
    ids: outcome.ids,
  };

  if (options.write === false || subitem !== undefined) return { result };
  mkdirSync(join(root, "gates"), { recursive: true });
  writeFileSync(join(root, out), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  return { result, written: out };
}

export interface PrBodyOptions {
  stage: number;
  root: string;
  rulesDir: string;
  /** PR の本文 */
  body: string;
  /** PR の本文のファイル（指摘に書く名前） */
  bodyFile: string;
  issue: IssueJson;
  /** Issue のコメントの取り込みの行が指す依頼の Issue（L434。無ければ空として扱う） */
  requestIssues?: RequestIssueJson[];
  /** ID の定義も読むディレクトリ（例: 作業ブランチ stage-<n> の取り出し先） */
  defsRoot?: string;
  /** ID の定義も読む、root のリポジトリの git の ref（例: origin/stage-<n>。defsRoot と排他。L399） */
  defsRef?: string;
  now?: Date;
}

/**
 * root のリポジトリの ref の木を一時ディレクトリに取り出し、fn に渡す（終われば消す）。
 * ref のコミットを読めなければ ConfigError
 */
function withRefTree<T>(root: string, ref: string, fn: (dir: string, top: string) => T): T {
  const top = gitTop(root);
  if (top === null)
    throw new ConfigError(`--defs-ref には git の作業ツリーの --root が要ります: ${root}`);
  const commit = /^-/.test(ref)
    ? null
    : git(top, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (!commit) throw new ConfigError(`--defs-ref の ref のコミットを読めません: ${ref}`);
  const entries = (listTree(top, commit, ".") ?? []).filter((e) => e.type === "blob");
  const dir = mkdtempSync(join(tmpdir(), "gate-check-ref-"));
  try {
    for (const [path, buf] of readBlobs(
      top,
      commit,
      entries.map((e) => e.path),
    )) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, buf);
    }
    return fn(dir, top);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** ID の解決に使う固定先を読めなかった理由（警告として並べる） */
function inputProblems(p: Prepared): Finding[] {
  return p.inputs.records.flatMap((r) =>
    r.rows === null
      ? [
          {
            code: "inputs.missing",
            severity: "warning" as const,
            message: `入力記録 ${r.rule.path} が無いため、固定先の ID を解決に使えません`,
            file: r.rule.path,
          },
        ]
      : r.findings.filter((f) => f.code === "inputs.fetch.failed" || f.code === "inputs.git"),
  );
}

/** 実装の PR の本文を、Issue と照らして検査する（成果物の検査はしない。結果はファイルに書かない） */
export function runPrBody(options: PrBodyOptions): GateResult {
  const { stage, root } = options;
  const p = prepare(options.rulesDir, stage, root);
  let loadProblems = inputProblems(p);
  let isResolved = p.resolver.isResolved;
  // 定義も読む木（作業ブランチの取り出し先か ref）。どちらかで定義されていれば解決とし、
  // 固定先を読めなかった警告は、どちらでも読めなかった入力記録の分だけを残す
  const useDefs = (d: Prepared) => {
    const failed = new Set(inputProblems(d).map((f) => f.file));
    loadProblems = loadProblems.filter((f) => failed.has(f.file));
    isResolved = (id) => p.resolver.isResolved(id) || d.resolver.isResolved(id);
  };
  if (options.defsRoot !== undefined && options.defsRef !== undefined) {
    throw new ConfigError("--defs-root と --defs-ref は同時に指定できません");
  }
  if (options.defsRoot !== undefined) useDefs(prepare(options.rulesDir, stage, options.defsRoot));
  if (options.defsRef !== undefined) {
    // 取り出し先は検査の後に消す。定義は prepare で読み終えている（固定先は --root の git で取得する）
    withRefTree(root, options.defsRef, (dir, top) =>
      useDefs(prepare(options.rulesDir, stage, dir, top)),
    );
  }
  const checks = checkPrBody(
    options.body,
    options.issue,
    p.classifier,
    isResolved,
    loadProblems,
    options.bodyFile,
    options.requestIssues,
  );
  const passed = checks.every((c) => c.status !== "fail");
  return {
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    stage,
    gate: p.rules.gate,
    title: p.rules.title,
    mode: "pr-body",
    checkedAt: (options.now ?? new Date()).toISOString(),
    commit: git(root, ["rev-parse", "HEAD"]),
    dirty: null,
    rules: p.rulesFile,
    passed,
    artifactsPassed: passed,
    decision: null,
    summary: summarize(checks),
    checks,
    ids: {},
  };
}

/** 段階の入力記録の固定先を <outDir>/<段階番号 2 桁>/<リポジトリ名>/<パス> に取り出す（検査はしない） */
export function runExportInputs(options: {
  stage: number;
  root: string;
  rulesDir: string;
  outDir: string;
}): ExportOutput {
  const { rules } = loadRules(options.rulesDir, options.stage);
  if (!(rules.inputs?.length ?? 0)) {
    throw new ConfigError(`段階 ${options.stage} の完了条件に入力記録（inputs）がありません`);
  }
  return exportInputs(options.root, rules, options.outDir);
}
