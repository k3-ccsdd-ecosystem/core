// 段階 11 の対策の案の選択と置き場、脆弱性スキャンの除外のファイル（docs/reference/process/gates.md の「段階 11 の完了条件」）。
// 判断記録の判断が「対策」の行の案を、対策一覧の同じ脅威の案の行で引き、その置き場で判断・記録・IaC のディレクトリを確かめる。

import { posix } from "node:path";
import { isScalar, parseDocument, Scalar } from "yaml";
import { columnIn, finalize, readCell, readColumn, tableWith } from "./artifacts.js";
import { exists, globFiles, isDirectory, listDirectories, readText } from "./files.js";
import type { IdClassifier } from "./ids.js";
import { findSection, parseMarkdown, unquoteCell } from "./markdown.js";
import type { CheckResult, CountermeasureRule, Finding, IgnoreFileRule } from "./types.js";

interface Row {
  cells: Map<string, string>;
  line: number;
}

/**
 * ファイルの節の表の行（列名 → 前後の ` を外した値）。ファイル・節・表が無ければ undefined。
 * optional の列は、表にあれば読む（無い列は行の値に入らない）
 */
function rowsOf(
  root: string,
  file: string,
  section: string,
  columns: string[],
  optional: string[] = [],
): Row[] | undefined {
  if (!exists(root, file)) return undefined;
  const table = tableWith(parseMarkdown(readText(root, file)), section, columns);
  if (!table) return undefined;
  const read = [...columns, ...optional.filter((c) => table.header.includes(c))];
  return table.rows.map((r) => ({
    cells: new Map(read.map((c) => [c, unquoteCell(r.cells[table.header.indexOf(c)] ?? "")])),
    line: r.line,
  }));
}

const get = (row: Row, column: string) => row.cells.get(column) ?? "";
const isPlaceholder = (v: string) => /\{\{[^{}]*\}\}/.test(v);
/** 置き場の値をディレクトリの形（末尾の / なし）にそろえる */
const asDir = (v: string) => posix.normalize(v).replace(/\/$/, "");

/** 判断が chosen の各脅威の、選んだ案の行（引けなければ undefined） */
interface Choice {
  threat: string;
  option: string;
  place: string | undefined;
  /** 案の指摘（列が無い古い成果物と、案を引けないときは undefined） */
  finding: string | undefined;
  line: number;
}

function choices(root: string, rule: CountermeasureRule): Choice[] | undefined {
  const o = rule.options;
  const d = rule.decisions;
  const fc = rule.finding?.column;
  const options = rowsOf(root, o.file, o.section, [o.threat, o.option, o.place], fc ? [fc] : []);
  const decisions = rowsOf(root, d.file, d.section, [d.threat, d.decision, d.option]);
  // 文書・節・表の欠落は、成果物の検査が報告する
  if (!options || !decisions) return undefined;
  return decisions
    .filter((r) => get(r, d.decision) === rule.decisions.chosen)
    .map((r) => {
      const threat = get(r, d.threat);
      const option = get(r, d.option);
      const hit = options.find((x) => get(x, o.threat) === threat && get(x, o.option) === option);
      return {
        threat,
        option,
        place: hit ? get(hit, o.place) : undefined,
        finding: hit && fc ? hit.cells.get(fc) : undefined,
        line: r.line,
      };
    });
}

/** 案の指摘の検査（L410）: スキャンの指摘にある脅威の案は found のどれか、ほかの案は other */
function checkFinding(
  root: string,
  rule: CountermeasureRule,
  f: NonNullable<CountermeasureRule["finding"]>,
): CheckResult {
  const findings: Finding[] = [];
  const o = rule.options;
  const result: CheckResult = {
    id: "countermeasures:finding",
    title: `${f.subitem} 案の指摘がスキャンの指摘と合う`,
    subitem: f.subitem,
    target: o.file,
    status: "pass",
    findings,
  };
  const options = rowsOf(root, o.file, o.section, [o.threat, o.option], [f.column]);
  const scanned = scanThreats(root, f.scan);
  // 文書・節・表・列の欠落は、成果物の検査が報告する
  if (!options || scanned === undefined) return finalize(result);
  for (const row of options) {
    const value = row.cells.get(f.column);
    const threat = get(row, o.threat);
    if (value === undefined || threat === "" || isPlaceholder(value)) continue;
    const want = scanned.has(threat) ? f.found : [f.other];
    // 値の候補に無い値は、表の検査（allowedValues）が報告する
    if (![...f.found, f.other].includes(value) || want.includes(value)) continue;
    findings.push({
      code: "countermeasure.finding",
      severity: "error",
      message: `節「${o.section}」の ${threat} の${o.option}「${get(row, o.option)}」の${f.column}「${value}」は、${threat} が ${f.scan.file} の節「${f.scan.section}」の${f.scan.column}に${scanned.has(threat) ? "あるため" : "無いため"} ${want.join(" か ")} にします`,
      file: o.file,
      line: row.line,
    });
  }
  return finalize(result);
}

/**
 * スキャンの指摘の表の脅威の集まり。節の本文が表でなければ（「なし（理由）」）空。
 * 文書・節が無ければ undefined
 */
function scanThreats(
  root: string,
  scan: { file: string; section: string; column: string },
): Set<string> | undefined {
  if (!exists(root, scan.file)) return undefined;
  const doc = parseMarkdown(readText(root, scan.file));
  if (!findSection(doc, scan.section)) return undefined;
  return new Set(columnIn(doc, scan.section, scan.column) ?? []);
}

/** 判断の検査: 選んだ案が案の表の同じ脅威にあり、置き場が選べるもの */
function checkChoice(root: string, rule: CountermeasureRule): CheckResult {
  const findings: Finding[] = [];
  const d = rule.decisions;
  for (const c of choices(root, rule) ?? []) {
    if (c.threat === "" || c.option === "" || isPlaceholder(c.option)) continue;
    const at = `${d.section}の ${c.threat} の${d.option}「${c.option}」`;
    if (c.place === undefined) {
      findings.push({
        code: "choice.missing",
        severity: "error",
        message: `${at}が、${rule.options.file} の節「${rule.options.section}」の ${c.threat} の${rule.options.option}にありません`,
        file: d.file,
        line: c.line,
      });
    } else if (rule.choice.unselectable.includes(c.place)) {
      findings.push({
        code: "choice.unselectable",
        severity: "error",
        message: `${at}は${rule.options.place}が「${c.place}」のため、${d.decision}「${d.chosen}」で選べません（追加しないなら別の判断にする）`,
        file: d.file,
        line: c.line,
      });
    } else if (
      c.finding !== undefined &&
      rule.finding !== undefined &&
      (rule.choice.unselectableFindings ?? []).includes(c.finding)
    ) {
      findings.push({
        code: "choice.finding",
        severity: "error",
        message: `${at}は${rule.finding.column}が「${c.finding}」のため、${d.decision}「${d.chosen}」で選べません（指摘が残る案は、受容か見送りにする）`,
        file: d.file,
        line: c.line,
      });
    }
  }
  return finalize({
    id: "countermeasures:choice",
    title: `${rule.choice.subitem} 選んだ案が対策一覧にある`,
    subitem: rule.choice.subitem,
    target: d.file,
    status: "pass",
    findings,
  });
}

/** 記録の検査: 判断が chosen で、選んだ案の置き場が exempt でない行に、Issue と PR の URL がある */
function checkReport(
  root: string,
  rule: CountermeasureRule,
  r: NonNullable<CountermeasureRule["report"]>,
): CheckResult {
  const findings: Finding[] = [];
  const linkColumns = Object.keys(r.links);
  const rows = rowsOf(root, r.file, r.section, [r.threat, r.decision, ...linkColumns]);
  const placeOf = new Map((choices(root, rule) ?? []).map((c) => [c.threat, c.place]));
  for (const row of rows ?? []) {
    if (get(row, r.decision) !== rule.decisions.chosen) continue;
    const threat = get(row, r.threat);
    const place = placeOf.get(threat);
    // 選んだ案を引けない行は、判断の検査と、判断の一致の検査が報告する
    if (place === undefined || r.exempt.includes(place)) continue;
    for (const [column, pattern] of Object.entries(r.links)) {
      const v = get(row, column);
      if (isPlaceholder(v) || new RegExp(pattern, "u").test(v)) continue;
      findings.push({
        code: "choice.link",
        severity: "error",
        message: `節「${r.section}」の ${threat} の行の列「${column}」の値「${v}」が形式 ${pattern} に合いません（置き場が「${place}」の対策）`,
        file: r.file,
        line: row.line,
      });
    }
  }
  return finalize({
    id: "countermeasures:report",
    title: `${r.subitem} 対策の Issue と PR`,
    subitem: r.subitem,
    target: r.file,
    status: "pass",
    findings,
  });
}

/** 置き場のディレクトリの検査（判定でだけ） */
function checkModules(
  root: string,
  rule: CountermeasureRule,
  m: NonNullable<CountermeasureRule["modules"]>,
): CheckResult {
  const findings: Finding[] = [];
  const places = [
    ...(choices(root, rule) ?? []).flatMap((c) =>
      c.place === undefined ? [] : [{ value: c.place, from: rule.decisions.file }],
    ),
    ...m.places.flatMap((ref) =>
      (readColumn(root, ref) ?? []).map((value) => ({ value, from: ref.file })),
    ),
  ].filter((p) => p.value !== "" && !isPlaceholder(p.value));
  const listed = new Set<string>();
  for (const p of places) {
    const dir = asDir(p.value);
    const parent = m.dirs.find(
      (d) => dir.startsWith(`${d}/`) && !dir.slice(d.length + 1).includes("/"),
    );
    if (parent === undefined) continue;
    listed.add(dir);
    if (!isDirectory(root, dir)) {
      findings.push({
        code: "module.missing",
        severity: "error",
        message: `置き場 ${dir}/（${p.from}）がリポジトリにありません`,
        file: p.from,
      });
    }
  }
  for (const d of listDirectories(root, m.unlisted)) {
    if (listed.has(`${m.unlisted}/${d}`)) continue;
    findings.push({
      code: "module.unlisted",
      severity: "error",
      message: `${m.unlisted}/${d}/ が、選んだ案の置き場にも ${m.places.map((r) => `${r.file} の節「${r.section}」の列「${r.column}」`).join("、")}にもありません`,
    });
  }
  if (m.resource) {
    const { in: ref, type } = m.resource;
    const re = new RegExp(`resource\\s+"${type}"`);
    for (const value of new Set(readColumn(root, ref) ?? [])) {
      if (value === "" || isPlaceholder(value)) continue;
      const path = asDir(value);
      const files = isDirectory(root, path)
        ? globFiles(root, [`${path}/**/*.tf`])
        : exists(root, path)
          ? [path]
          : [];
      if (files.some((f) => re.test(readText(root, f)))) continue;
      findings.push({
        code: "module.resource",
        severity: "error",
        message: `${ref.file} の節「${ref.section}」の${ref.column} ${value} に ${type} のリソースがありません${files.length === 0 ? "（ファイルかディレクトリがありません）" : ""}`,
        file: ref.file,
      });
    }
  }
  return finalize({
    id: "countermeasures:modules",
    title: `${m.subitem} 対策のモジュール`,
    subitem: m.subitem,
    target: m.unlisted,
    status: "pass",
    findings,
  });
}

/** 対策の案の選択と置き場の検査。置き場のディレクトリの検査は判定でだけ行う */
export function checkCountermeasures(
  root: string,
  rule: CountermeasureRule,
  gate: boolean,
): CheckResult[] {
  const out = [checkChoice(root, rule)];
  if (rule.finding) out.unshift(checkFinding(root, rule, rule.finding));
  if (rule.report) out.push(checkReport(root, rule, rule.report));
  if (rule.modules && gate) out.push(checkModules(root, rule, rule.modules));
  return out;
}

/**
 * 除外のファイルで使う指摘の種類（トップレベルのキー）。Trivy の形のうち、actions の trivy-scan が使う設定の検査と
 * 脆弱性の検査の 2 つだけ（ほかの種類は trivy-scan が形の違う除外として失敗にする）
 */
const IGNORE_KINDS = ["misconfigurations", "vulnerabilities"];

const dateText = (v: unknown): string | undefined =>
  typeof v === "string" ? v : v instanceof Date ? v.toISOString().slice(0, 10) : undefined;

/** 脆弱性スキャンの除外のファイルの検査。ファイルが無ければ検査しない */
export function checkIgnoreFile(
  root: string,
  rule: IgnoreFileRule,
  classifier: IdClassifier,
): CheckResult {
  const findings: Finding[] = [];
  const err = (code: string, message: string) =>
    findings.push({ code, severity: "error", message, file: rule.path });
  const result: CheckResult = {
    id: `ignore:${rule.id}`,
    title: `${rule.subitem} ${rule.title}`,
    subitem: rule.subitem,
    target: rule.path,
    status: "pass",
    findings,
  };
  if (!exists(root, rule.path)) {
    result.status = "skip";
    result.reason = "除外のファイルが無い";
    return result;
  }
  let data: unknown;
  const doc = parseDocument(readText(root, rule.path));
  try {
    if (doc.errors.length > 0) throw doc.errors[0];
    data = doc.toJS();
  } catch (e) {
    err("ignore.format", `YAML として読めません: ${e instanceof Error ? e.message : String(e)}`);
    return finalize(result);
  }
  if (data !== null && (typeof data !== "object" || Array.isArray(data))) {
    err("ignore.format", "トップレベルが、指摘の種類をキーにした対応ではありません");
    return finalize(result);
  }
  const d = rule.decision;
  const decisions = rowsOf(root, d.file, d.section, [d.key, d.column]);
  const expiry = readCell(root, rule.expiry);
  for (const [kind, entries] of Object.entries((data ?? {}) as Record<string, unknown>)) {
    if (!IGNORE_KINDS.includes(kind)) {
      err(
        "ignore.format",
        `指摘の種類「${kind}」は ${IGNORE_KINDS.join(" / ")} のどれでもありません`,
      );
      continue;
    }
    if (!Array.isArray(entries)) {
      err("ignore.format", `${kind} が指摘の並びではありません`);
      continue;
    }
    entries.forEach((entry: unknown, n) => {
      const at = `${kind} の ${n + 1} 番目の指摘`;
      const e = (entry ?? {}) as Record<string, unknown>;
      if (typeof e.id !== "string" || e.id === "") err("ignore.format", `${at}に id がありません`);
      const statement = typeof e.statement === "string" ? e.statement : "";
      const first = classifier.tokens(rule.path, [statement])[0];
      const id =
        first && first.kind === rule.idKind && statement.startsWith(first.id)
          ? first.id
          : undefined;
      if (id === undefined) {
        err(
          "ignore.statement",
          `${at}（${String(e.id ?? "")}）の statement が ${rule.idKind} の ID で始まっていません`,
        );
      } else if (decisions) {
        const row = decisions.find((r) => get(r, d.key) === id);
        const value = row ? get(row, d.column) : undefined;
        if (value === undefined || !d.allowed.includes(value)) {
          err(
            "ignore.decision",
            `${at}（${String(e.id ?? "")}）の ${id} の、${d.file} の${d.column}が「${value ?? "（行なし）"}」です（${d.allowed.join(" か ")} が必要）`,
          );
        }
      }
      // trivy-scan は引用符なしの日付を求める（引用符付きの日付を Trivy が読むかは確かめていない）
      const expiredNode = doc.getIn([kind, n, "expired_at"], true);
      if (isScalar(expiredNode) && expiredNode.type !== Scalar.PLAIN) {
        err(
          "ignore.format",
          `${at}（${String(e.id ?? "")}）の expired_at が引用符で囲まれています（引用符なしの YYYY-MM-DD で書く）`,
        );
      }
      const expired = dateText(e.expired_at);
      if (expiry !== undefined && !isPlaceholder(expiry) && expired !== expiry) {
        err(
          "ignore.expiry",
          `${at}（${String(e.id ?? "")}）の expired_at「${expired ?? ""}」が、${rule.expiry.file} の「${rule.expiry.key.equals}」の${rule.expiry.column}「${expiry}」と違います`,
        );
      }
    });
  }
  return finalize(result);
}
