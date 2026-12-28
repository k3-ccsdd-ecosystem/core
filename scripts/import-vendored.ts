// 輸入物の取り込み（F5-5）: skills-vendored のクローンの指定したコミットの skill のフォルダを、
// core の vendored/<種類>/skills/<skill 名>/ へ無改変で写し、輸入の記録 vendored/vendored.lock を書く（L175〜L177）。
// --check は、vendored/ の下のファイルを輸入の記録と照合する（L176。core の CI が実行する）。
// 実行: node scripts/import-vendored.ts --from <skills-vendored のクローン> --ref <コミット> --skill <skill 名> \
//         --type common|spec|fe|be|infra --license <SPDX の識別子>
//       node scripts/import-vendored.ts --check
// 終了コード: 0 = 成功・合格、1 = 照合の不一致、2 = 引数・入力の誤り。

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BASE_TYPES, git, hashContent, sanitizeUrl } from "./sync-core.ts";

export const VENDORED_DIR = "vendored";
export const VENDORED_LOCK = "vendored/vendored.lock";
/** skills-vendored の lockfile と、skills の CLI が skill を置くディレクトリ */
export const SKILLS_LOCK = "skills-lock.json";
export const SKILLS_DIR = ".agents/skills";
/** 輸入物の種類: common は全種類、spec・fe・be・infra はその種類（L175）。app は取り込みの種類にしない（L471） */
export const VENDORED_TYPES = ["common", ...BASE_TYPES] as const;
export type VendoredType = (typeof VENDORED_TYPES)[number];

const SKILL_NAME = /^[a-z0-9][a-z0-9._-]*$/;
/** ライセンスの写しとみなすファイル名（skill のフォルダの直下） */
const LICENSE_FILE = /^(?:LICEN[CS]E|COPYING)(?:[.-][A-Za-z0-9.]+)?$/i;
const SPDX = /^[A-Za-z0-9.+-]+(?: (?:AND|OR|WITH) [A-Za-z0-9.+-]+)*$/;
const COMMIT = /^[0-9a-f]{40}$/;

export interface VendoredFile {
  /** skill のフォルダの中のパス */
  path: string;
  /** 改行を LF に揃えた SHA-256（L25） */
  sha256: string;
}

export interface VendoredSkill {
  name: string;
  type: VendoredType;
  /** skills-vendored の URL（認証情報を除く）とコミット */
  source: string;
  commit: string;
  /** 上流（skills-vendored の lockfile の記録） */
  upstream: {
    sourceType: string;
    source: string;
    ref?: string;
    /** 上流のリポジトリの中の skill のフォルダ */
    path: string;
    commit: string;
    /** skills の CLI に渡したディレクトリの URL */
    url: string;
    /** skills の CLI のフォルダの hash */
    computedHash?: string;
  };
  /** SPDX の識別子 */
  license: string;
  files: VendoredFile[];
}

export interface VendoredLock {
  schemaVersion: 1;
  skills: VendoredSkill[];
}

/** 引数・入力の誤り（終了コード 2） */
export class ImportError extends Error {}

export function isVendoredType(value: unknown): value is VendoredType {
  return typeof value === "string" && (VENDORED_TYPES as readonly string[]).includes(value);
}

/** 輸入物のフォルダ（core のルートからの相対パス） */
export function skillDir(skill: Pick<VendoredSkill, "name" | "type">): string {
  return `${VENDORED_DIR}/${skill.type}/skills/${skill.name}`;
}

export function readVendoredLock(coreRoot: string): VendoredLock | undefined {
  const p = join(coreRoot, VENDORED_LOCK);
  if (!existsSync(p)) return undefined;
  let lock: VendoredLock;
  try {
    lock = JSON.parse(readFileSync(p, "utf8")) as VendoredLock;
  } catch (e) {
    throw new ImportError(`${VENDORED_LOCK} を読めません: ${(e as Error).message}`);
  }
  if (lock.schemaVersion !== 1 || !Array.isArray(lock.skills)) {
    throw new ImportError(`${VENDORED_LOCK} の形式が違います（schemaVersion 1 と skills の配列）`);
  }
  return lock;
}

function writeVendoredLock(coreRoot: string, lock: VendoredLock): void {
  lock.skills.sort((a, b) => a.name.localeCompare(b.name));
  mkdirSync(join(coreRoot, VENDORED_DIR), { recursive: true });
  writeFileSync(join(coreRoot, VENDORED_LOCK), `${JSON.stringify(lock, null, 2)}\n`);
}

/** dir の下のファイル（dir からの相対パス、/ 区切り）。dir が無ければ空 */
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk("");
  return out.sort();
}

export interface ImportOptions {
  coreRoot: string;
  /** skills-vendored のクローン */
  from: string;
  ref: string;
  skill: string;
  type: string;
  license: string;
}

export interface ImportResult {
  skill: VendoredSkill;
  /** 消した古いファイル（core のルートからの相対パス） */
  removed: string[];
}

interface SkillsLockEntry {
  source?: unknown;
  sourceType?: unknown;
  ref?: unknown;
  commit?: unknown;
  skillPath?: unknown;
  computedHash?: unknown;
}

/**
 * skills-vendored のクローンの ref の時点の git の内容（作業ツリーではない）から、skill のフォルダを写し、
 * 輸入の記録を書く。ライセンスの写しが無い skill、core の claude/skills/ と名前が重なる skill は取り込まない。
 */
export function importSkill(opts: ImportOptions): ImportResult {
  const { coreRoot, from, skill: name, license } = opts;
  if (!SKILL_NAME.test(name)) throw new ImportError(`skill 名が不正です: ${name}`);
  if (!isVendoredType(opts.type)) {
    throw new ImportError(`種類が不明です: ${opts.type}（${VENDORED_TYPES.join("、")} のどれか）`);
  }
  const type = opts.type;
  if (!SPDX.test(license))
    throw new ImportError(`ライセンスは SPDX の識別子で指定してください: ${license}`);
  if (existsSync(join(coreRoot, "claude", "skills", name))) {
    throw new ImportError(`core の claude/skills/${name}/ と skill 名が重なるため取り込みません`);
  }

  let commit: string;
  try {
    commit = git(from, ["rev-parse", "--verify", "--quiet", `${opts.ref}^{commit}`])
      .toString()
      .trim();
  } catch {
    throw new ImportError(`${from} にコミット ${opts.ref} がありません`);
  }
  let origin: string;
  try {
    origin = sanitizeUrl(git(from, ["remote", "get-url", "origin"]).toString().trim());
  } catch {
    throw new ImportError(
      `${from} に remote の origin がありません（輸入の記録に URL を書けません）`,
    );
  }

  let entry: SkillsLockEntry | undefined;
  try {
    const skillsLock = JSON.parse(git(from, ["show", `${commit}:${SKILLS_LOCK}`]).toString("utf8"));
    entry = (skillsLock?.skills as Record<string, SkillsLockEntry> | undefined)?.[name];
  } catch {
    throw new ImportError(`コミット ${commit.slice(0, 12)} の ${SKILLS_LOCK} を読めません`);
  }
  if (!entry) throw new ImportError(`${SKILLS_LOCK} に skill ${name} がありません`);
  const { source, sourceType, skillPath } = entry;
  if (sourceType !== "github" || typeof source !== "string") {
    throw new ImportError(
      `${SKILLS_LOCK} の ${name} は GitHub の上流ではありません（sourceType: ${String(sourceType)}）`,
    );
  }
  if (typeof entry.commit !== "string" || !COMMIT.test(entry.commit)) {
    throw new ImportError(`${SKILLS_LOCK} の ${name} に上流のコミットがありません`);
  }
  if (typeof skillPath !== "string" || skillPath === "") {
    throw new ImportError(`${SKILLS_LOCK} の ${name} に skillPath がありません`);
  }
  const ref = typeof entry.ref === "string" && entry.ref !== "" ? entry.ref : undefined;
  const upstreamPath = posix.dirname(skillPath) === "." ? "" : posix.dirname(skillPath);
  const url = `https://github.com/${source}${upstreamPath === "" && !ref ? "" : `/tree/${ref ?? "HEAD"}${upstreamPath === "" ? "" : `/${upstreamPath}`}`}`;

  const prefix = `${SKILLS_DIR}/${name}/`;
  const entries = git(from, ["ls-tree", "-r", "-z", commit, "--", prefix])
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((e) => ({
      mode: e.slice(0, e.indexOf(" ")),
      path: e.slice(e.indexOf("\t") + 1),
    }));
  if (entries.length === 0) {
    throw new ImportError(`コミット ${commit.slice(0, 12)} に ${prefix} がありません`);
  }
  const irregular = entries.filter((e) => e.mode !== "100644" && e.mode !== "100755");
  if (irregular.length > 0) {
    throw new ImportError(
      `${prefix} に通常のファイルでないもの（リンクなど）があります: ${irregular.map((e) => e.path).join("、")}`,
    );
  }
  const rels = entries.map((e) => e.path.slice(prefix.length)).sort();
  if (!rels.includes("SKILL.md")) throw new ImportError(`${prefix} に SKILL.md がありません`);
  if (!rels.some((r) => !r.includes("/") && LICENSE_FILE.test(r))) {
    throw new ImportError(
      `${prefix} にライセンスの写し（LICENSE など）が無いため取り込みません（L177）`,
    );
  }

  const lock = readVendoredLock(coreRoot) ?? { schemaVersion: 1, skills: [] };
  const previous = lock.skills.find((s) => s.name === name);
  const dest = skillDir({ name, type });
  const removed: string[] = [];
  // 種類を変えたときは古い置き場を消す。同じ置き場の、新しいコミットに無いファイルも消す
  if (previous && isVendoredType(previous.type) && previous.type !== type) {
    const old = skillDir(previous);
    for (const f of listFiles(join(coreRoot, old))) removed.push(`${old}/${f}`);
    rmSync(join(coreRoot, old), { recursive: true, force: true });
  }
  for (const f of listFiles(join(coreRoot, dest))) {
    if (!rels.includes(f)) {
      rmSync(join(coreRoot, dest, f));
      removed.push(`${dest}/${f}`);
    }
  }
  const files: VendoredFile[] = [];
  for (const rel of rels) {
    const content = git(from, ["show", `${commit}:${prefix}${rel}`]);
    const out = join(coreRoot, dest, rel);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, content);
    files.push({ path: rel, sha256: hashContent(content) });
  }

  const skill: VendoredSkill = {
    name,
    type,
    source: origin,
    commit,
    upstream: {
      sourceType,
      source,
      ...(ref ? { ref } : {}),
      path: upstreamPath,
      commit: entry.commit,
      url,
      ...(typeof entry.computedHash === "string" ? { computedHash: entry.computedHash } : {}),
    },
    license,
    files,
  };
  lock.skills = [...lock.skills.filter((s) => s.name !== name), skill];
  writeVendoredLock(coreRoot, lock);
  return { skill, removed: removed.sort() };
}

export type ProblemKind = "changed" | "missing" | "extra" | "license" | "invalid";

export interface Problem {
  path: string;
  problem: ProblemKind;
  reason: string;
}

/**
 * vendored/ の下のファイルを輸入の記録と照合する（L176）。
 * hash の違い、記録のファイルが無い、記録に無いファイル、ライセンスの写しの無い記録、記録の形の誤りを返す。
 */
export function checkVendored(coreRoot: string): { lock: VendoredLock; problems: Problem[] } {
  const lock = readVendoredLock(coreRoot) ?? { schemaVersion: 1, skills: [] };
  const problems: Problem[] = [];
  const expected = new Set<string>([VENDORED_LOCK]);
  const names = new Set<string>();
  for (const s of lock.skills) {
    const label = `${VENDORED_LOCK}#${String(s.name)}`;
    if (typeof s.name !== "string" || !SKILL_NAME.test(s.name) || !isVendoredType(s.type)) {
      problems.push({ path: label, problem: "invalid", reason: "skill 名か種類が不正" });
      continue;
    }
    if (names.has(s.name)) {
      problems.push({ path: label, problem: "invalid", reason: "同じ skill 名の記録が複数ある" });
      continue;
    }
    names.add(s.name);
    if (existsSync(join(coreRoot, "claude", "skills", s.name))) {
      problems.push({
        path: label,
        problem: "invalid",
        reason: "claude/skills/ の skill 名と重なる",
      });
    }
    if (typeof s.license !== "string" || !SPDX.test(s.license)) {
      problems.push({
        path: label,
        problem: "invalid",
        reason: "ライセンスが SPDX の識別子でない",
      });
    }
    const files = (Array.isArray(s.files) ? s.files : []).filter(
      (f) => typeof f?.path === "string" && typeof f.sha256 === "string",
    );
    if (!files.some((f) => !f.path.includes("/") && LICENSE_FILE.test(f.path))) {
      problems.push({ path: label, problem: "license", reason: "ライセンスの写しが記録に無い" });
    }
    const dir = skillDir(s);
    for (const f of files) {
      const p = `${dir}/${f.path}`;
      expected.add(p);
      const abs = join(coreRoot, p);
      if (!existsSync(abs)) {
        problems.push({ path: p, problem: "missing", reason: "記録のファイルが無い" });
      } else if (hashContent(readFileSync(abs)) !== f.sha256) {
        problems.push({ path: p, problem: "changed", reason: "記録の hash と違う" });
      }
    }
  }
  for (const f of listFiles(join(coreRoot, VENDORED_DIR))) {
    const p = `${VENDORED_DIR}/${f}`;
    if (!expected.has(p))
      problems.push({ path: p, problem: "extra", reason: "輸入の記録に無いファイル" });
  }
  problems.sort((a, b) => a.path.localeCompare(b.path));
  return { lock, problems };
}

const USAGE = `使い方:
  node scripts/import-vendored.ts --from <skills-vendored のクローン> --ref <コミット> --skill <skill 名> --type common|spec|fe|be|infra --license <SPDX の識別子>
  node scripts/import-vendored.ts --check

取り込み: skills-vendored のクローンの --ref の時点の git の内容（作業ツリーではない）から、
${SKILLS_DIR}/<skill 名>/ を core の ${VENDORED_DIR}/<種類>/skills/<skill 名>/ へ無改変で写し、
${VENDORED_LOCK} に skill 名、種類、skills-vendored の URL とコミット、上流（${SKILLS_LOCK} の記録）、ライセンス、
ファイルごとの hash を書く。種類 common は全種類、spec・fe・be・infra はその種類の雛形に配る（fe と infra は app にも。sync-core）。
ライセンスの写し（LICENSE など）の無い skill、core の claude/skills/ と名前が重なる skill は取り込まない（終了コード 2）。
--check: ${VENDORED_DIR}/ の下のファイルを ${VENDORED_LOCK} と照合し、hash の違い、記録のファイルが無い、記録に無いファイルを報告する
（不一致なら終了コード 1）。`;

export function main(argv: string[], coreRoot = defaultCoreRoot()): number {
  let values: {
    from?: string;
    ref?: string;
    skill?: string;
    type?: string;
    license?: string;
    check?: boolean;
    help?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        from: { type: "string" },
        ref: { type: "string" },
        skill: { type: "string" },
        type: { type: "string" },
        license: { type: "string" },
        check: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (e) {
    console.error(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const importArgs = [values.from, values.ref, values.skill, values.type, values.license];
  if (values.check) {
    if (importArgs.some((v) => v !== undefined)) {
      console.error(`--check は取り込みの引数と併用できません\n\n${USAGE}`);
      return 2;
    }
    let checked: ReturnType<typeof checkVendored>;
    try {
      checked = checkVendored(coreRoot);
    } catch (e) {
      console.error((e as Error).message);
      return 2;
    }
    for (const p of checked.problems) console.log(`${p.problem}\t${p.path}\t${p.reason}`);
    console.log(`輸入物 ${checked.lock.skills.length} 件: 不一致 ${checked.problems.length} 件`);
    return checked.problems.length > 0 ? 1 : 0;
  }
  const { from, ref, skill, type, license } = values;
  if (!from || !ref || !skill || !type || !license) {
    console.error(`--from、--ref、--skill、--type、--license を指定してください\n\n${USAGE}`);
    return 2;
  }
  let result: ImportResult;
  try {
    result = importSkill({ coreRoot, from, ref, skill, type, license });
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  for (const p of result.removed) console.log(`removed\t${p}`);
  const s = result.skill;
  console.log(
    `${s.name}（${s.type}）: skills-vendored ${s.commit.slice(0, 12)}、上流 ${s.upstream.source} ${s.upstream.commit.slice(0, 12)}、${s.license}、${s.files.length} ファイル → ${skillDir(s)}/`,
  );
  return 0;
}

function defaultCoreRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

function isEntryPoint(): boolean {
  try {
    const invoked = process.argv[1];
    return (
      invoked !== undefined &&
      realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isEntryPoint()) process.exitCode = main(process.argv.slice(2));
