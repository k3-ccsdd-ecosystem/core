// core の配布物を、雛形の種類（spec / fe / be / infra / app）ごとに対象リポジトリへコピーし、core.lock を書く（D5: コピー型 + lockfile、L90、L471）。
// 実行: scripts/sync-core.sh --target <リポジトリ> [--type spec|fe|be|infra|app] [--ref <コミット|タグ>] [--force] [--dry-run | --check]
// Node.js 24 が型を外して直接実行する（依存なし）。

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** core のパス → 対象リポジトリのパス。末尾が / のものはディレクトリ。種類ごとに配るものは classifySources で絞る */
export const MAPPINGS: { from: string; to: string }[] = [
  { from: "claude/", to: ".claude/" },
  { from: "templates/", to: ".ccsdd/templates/" },
  { from: "gate-checker/dist/", to: ".ccsdd/gate-checker/dist/" },
  { from: "gate-checker/rules/", to: ".ccsdd/gate-checker/rules/" },
  // app 用の規則（L474）。種類 app にだけ、同じ名前の全種類の規則の代わりに、同じ配布先へ配る（classifySources）
  { from: "gate-checker/rules-app/", to: ".ccsdd/gate-checker/rules/" },
  // 文書は core の docs/ と同じ相対パスで配る（L252）。how-to は無ければ配る物が無いだけ
  { from: "docs/how-to/stages/", to: ".ccsdd/docs/how-to/stages/" },
  { from: "docs/how-to/common.md", to: ".ccsdd/docs/how-to/common.md" },
  { from: "docs/reference/process/", to: ".ccsdd/docs/reference/process/" },
  { from: "docs/reference/tools/", to: ".ccsdd/docs/reference/tools/" },
  { from: "scripts/run-stage.sh", to: ".ccsdd/scripts/run-stage.sh" },
  { from: "scripts/aws-price.mjs", to: ".ccsdd/scripts/aws-price.mjs" },
  // 輸入物（L175）。vendored/<種類>/skills/<skill 名>/ を .claude/skills/<skill 名>/ へ（vendoredDest）
  { from: "vendored/", to: ".claude/skills/" },
];

export const LOCK_FILE = "core.lock";

/** app のほかの 4 種類。段階と種類の対応、1 つの種類だけに配るスクリプト、輸入物の取り込みの種類はこの中から選ぶ（L471） */
export const BASE_TYPES = ["spec", "fe", "be", "infra"] as const;
export type BaseType = (typeof BASE_TYPES)[number];

/** 雛形の種類。配布物を分ける単位（L90、L282、L471） */
export const TYPES = [...BASE_TYPES, "app"] as const;
export type RepoType = (typeof TYPES)[number];

export function isRepoType(value: unknown): value is RepoType {
  return typeof value === "string" && (TYPES as readonly string[]).includes(value);
}

/** app にも配る種類: 4 種類で決めた配る種類にこのどれかがあれば、app にも配る（settings を除く。L472） */
export const APP_FROM_TYPES: readonly BaseType[] = ["fe", "infra"];

/** 段階番号 → 段階を行う雛形の種類。段階 7〜12 の skill と subagent は infra（と app）だけに配る。表に無い段階は配らない */
export const STAGE_TYPES: Readonly<Record<string, BaseType>> = {
  "1": "spec",
  "2": "spec",
  "3": "fe",
  "4": "be",
  "5": "be",
  "6": "fe",
  "7": "infra",
  "8": "infra",
  "9": "infra",
  "10": "infra",
  "11": "infra",
  "12": "infra",
};

/** 1 つの種類だけに配るスクリプト（core のパス → 種類）。段階 11 の単価の取得は infra（と app）だけ（L359、L472） */
export const SCRIPT_TYPES: Readonly<Record<string, BaseType>> = {
  "scripts/aws-price.mjs": "infra",
};

/** 段階に依らず全種類に配る skill と subagent（L90） */
export const COMMON_SKILLS: readonly string[] = ["ccsdd-gate"];
export const COMMON_AGENTS: readonly string[] = ["reviewer"];

/** 種類ごとの settings（claude/settings.json は spec、claude/settings.<種類>.json はその種類）の配布先 */
export const SETTINGS_DEST = ".claude/settings.json";
const SETTINGS_SOURCE = /^claude\/settings(?:\.([^./]+))?\.json$/;
const SKILL_SOURCE = /^claude\/skills\/([^/]+)\//;
const AGENT_SOURCE = /^claude\/agents\/([^/]+)\.md$/;
const TEMPLATE_SOURCE = /^templates\/([^/]+)\//;
/** 全種類の完了条件の規則と、種類 app にだけ配る規則（app 用の規則。L474）の置き場 */
export const RULES_DIR = "gate-checker/rules/";
export const APP_RULES_DIR = "gate-checker/rules-app/";
/** 輸入物のファイル: vendored/<種類>/skills/<skill 名>/<フォルダの中のパス>（L175） */
export const VENDORED_SOURCE = /^vendored\/([^/]+)\/skills\/([^/]+)\/(.+)$/;

/** 輸入物の配布先（.claude/skills/<skill 名>/<フォルダの中のパス>）。輸入物でなければ undefined */
export function vendoredDest(source: string): string | undefined {
  const m = VENDORED_SOURCE.exec(source);
  return m ? `.claude/skills/${m[2]}/${m[3]}` : undefined;
}

const ALL_TYPES: ReadonlySet<RepoType> = new Set(TYPES);
const NO_TYPES: ReadonlySet<RepoType> = new Set();
const APP_ONLY: ReadonlySet<RepoType> = new Set(["app"]);
const WITHOUT_APP: ReadonlySet<RepoType> = new Set(BASE_TYPES);

/** 4 種類で決めた配る種類に APP_FROM_TYPES のどれかがあれば、app を足す（L472） */
function withApp(types: ReadonlySet<RepoType>): ReadonlySet<RepoType> {
  if (types.has("app") || !APP_FROM_TYPES.some((t) => types.has(t))) return types;
  return new Set([...types, "app"]);
}

/** Markdown の先頭の YAML frontmatter の行（無ければ空） */
function frontmatterLines(text: string): string[] {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return m?.[1] === undefined ? [] : m[1].split(/\r?\n/);
}

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2");

/** SKILL.md の metadata.ccsdd-stage（例: "3 4 6"）。無ければ undefined */
export function skillStages(text: string): string[] | undefined {
  for (const line of frontmatterLines(text)) {
    const m = /^\s*ccsdd-stage:(.*)$/.exec(line);
    if (m)
      return unquote((m[1] ?? "").replace(/\s#.*$/, ""))
        .split(/\s+/)
        .filter(Boolean);
  }
  return undefined;
}

/** subagent の frontmatter の skills（ブロックの列と [a, b] の両方を読む） */
export function agentSkills(text: string): string[] {
  const lines = frontmatterLines(text);
  const at = lines.findIndex((l) => /^skills:/.test(l));
  if (at < 0) return [];
  const inline = (lines[at] ?? "")
    .slice("skills:".length)
    .replace(/\s#.*$/, "")
    .trim();
  if (inline !== "") {
    return inline
      .replace(/^\[(.*)\]$/, "$1")
      .split(",")
      .map(unquote)
      .filter(Boolean);
  }
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const item = /^\s+-\s+(.*?)\s*(?:\s#.*)?$/.exec(line);
    if (item) out.push(unquote(item[1] ?? ""));
    else if (!/^\s*(?:#.*)?$/.test(line)) break;
  }
  return out.filter(Boolean);
}

/**
 * core のパスごとに、配る雛形の種類を決める（L90）。
 * - settings: claude/settings.json は spec、claude/settings.<種類>.json はその種類
 * - skill: COMMON_SKILLS は全種類。ほかは SKILL.md の metadata.ccsdd-stage の段階の種類（STAGE_TYPES）
 * - subagent: COMMON_AGENTS は全種類。ほかは frontmatter の skills の種類の共通部分（全種類の skill は除いて数える）
 * - テンプレート: templates/common/ は全種類、templates/<種類>/ はその種類
 * - 輸入物（L175）: vendored/common/skills/ は全種類、vendored/<種類>/skills/ はその種類。
 *   vendored/ のほかのファイル（輸入の記録 vendored.lock など）は配らない（L176）
 * - 段階のスクリプト: SCRIPT_TYPES の種類（例: 単価の取得 aws-price.mjs は infra）
 * - それ以外（rule、gate-checker、工程定義書、run-stage.sh）は全種類
 * - app（L472）: settings のほかは、上の決め方を app のほかの 4 種類で当てた結果に fe か infra があれば、app にも配る
 *   （subagent も、4 種類の skill の種類の共通部分に当てる）。templates/app/ と vendored/app/skills/ は app だけ
 * - app 用の規則（L474）: gate-checker/rules-app/<名前> は app だけ。同じ名前の gate-checker/rules/<名前> は app に配らない
 *   （spec・fe・be・infra には今のとおり配る）
 * 輸入物の skill 名が claude/skills/ の skill 名と重なれば誤り（L175）。
 * read は ref の時点のファイルの内容を返す（無ければ undefined）。
 */
export function classifySources(
  sources: string[],
  read: (path: string) => string | undefined,
): Map<string, ReadonlySet<RepoType>> {
  const skillTypes = new Map<string, ReadonlySet<RepoType>>();
  const typesOfSkill = (name: string): ReadonlySet<RepoType> | undefined => {
    if (COMMON_SKILLS.includes(name)) return ALL_TYPES;
    const cached = skillTypes.get(name);
    if (cached) return cached;
    const text = read(`claude/skills/${name}/SKILL.md`);
    if (text === undefined) return undefined;
    const stages = skillStages(text);
    if (!stages || stages.length === 0) {
      throw new Error(
        `claude/skills/${name}/SKILL.md に metadata.ccsdd-stage が無いため、配る種類を決められません`,
      );
    }
    const bad = stages.filter((s) => !/^[1-9][0-9]*$/.test(s));
    if (bad.length > 0) {
      throw new Error(
        `claude/skills/${name}/SKILL.md の metadata.ccsdd-stage が段階番号ではありません: ${bad.join(" ")}`,
      );
    }
    const types = new Set(
      stages.map((s) => STAGE_TYPES[s]).filter((t): t is BaseType => t !== undefined),
    );
    skillTypes.set(name, types);
    return types;
  };

  const ownSkills = new Set(
    sources.map((s) => SKILL_SOURCE.exec(s)?.[1]).filter((n): n is string => n !== undefined),
  );
  const collisions = [
    ...new Set(
      sources
        .map((s) => VENDORED_SOURCE.exec(s)?.[2])
        .filter((n): n is string => n !== undefined && ownSkills.has(n)),
    ),
  ];
  if (collisions.length > 0) {
    throw new Error(
      `輸入物（vendored/）の skill 名が claude/skills/ の skill 名と重なっています: ${collisions.sort().join("、")}`,
    );
  }

  const appRules = new Set(
    sources.filter((s) => s.startsWith(APP_RULES_DIR)).map((s) => s.slice(APP_RULES_DIR.length)),
  );

  const result = new Map<string, ReadonlySet<RepoType>>();
  for (const source of sources) {
    // app 用の規則と、それと同じ名前の全種類の規則は、withApp を当てずに決める（L474）
    if (source.startsWith(APP_RULES_DIR)) {
      result.set(source, APP_ONLY);
      continue;
    }
    if (source.startsWith(RULES_DIR) && appRules.has(source.slice(RULES_DIR.length))) {
      result.set(source, WITHOUT_APP);
      continue;
    }
    const settings = SETTINGS_SOURCE.exec(source);
    const skill = SKILL_SOURCE.exec(source);
    const agent = AGENT_SOURCE.exec(source);
    const template = TEMPLATE_SOURCE.exec(source);
    const vendored = VENDORED_SOURCE.exec(source);
    let types: ReadonlySet<RepoType>;
    if (vendored) {
      const dir = vendored[1] ?? "";
      types = dir === "common" ? ALL_TYPES : isRepoType(dir) ? new Set([dir]) : NO_TYPES;
    } else if (source.startsWith("vendored/")) types = NO_TYPES;
    else if (settings) {
      const t = settings[1] ?? "spec";
      types = isRepoType(t) ? new Set([t]) : NO_TYPES;
    } else if (skill) {
      const name = skill[1] ?? "";
      const found = typesOfSkill(name);
      if (!found) throw new Error(`claude/skills/${name}/ に SKILL.md がありません`);
      types = found;
    } else if (agent) {
      const name = agent[1] ?? "";
      if (COMMON_AGENTS.includes(name)) types = ALL_TYPES;
      else {
        let acc: Set<RepoType> = new Set(BASE_TYPES);
        for (const s of agentSkills(read(source) ?? "")) {
          if (COMMON_SKILLS.includes(s)) continue;
          const t = typesOfSkill(s);
          // core に無い skill は種類を決める材料にしない
          if (t) acc = new Set([...acc].filter((x) => t.has(x)));
        }
        types = acc;
      }
    } else if (template) {
      const dir = template[1] ?? "";
      types = dir === "common" ? ALL_TYPES : isRepoType(dir) ? new Set([dir]) : NO_TYPES;
    } else if (SCRIPT_TYPES[source]) types = new Set([SCRIPT_TYPES[source]]);
    else types = ALL_TYPES;
    // settings は種類ごとのファイルだけを配り、fe と infra の settings を app に配らない（L473）
    result.set(source, settings ? types : withApp(types));
  }
  return result;
}

export interface LockEntry {
  path: string;
  source: string;
  sha256: string;
  /** core で実行権限（100755）を持つファイル */
  executable?: true;
}

export interface Lock {
  schemaVersion: 1;
  /** 雛形の種類。無い core.lock（種類で分ける前の版）は spec とみなす */
  type?: RepoType;
  source: string;
  /** --ref の値。省略時は core の現在のブランチ名（detached HEAD ならコミット） */
  ref: string;
  commit: string;
  syncedAt: string;
  files: LockEntry[];
}

export type Action =
  | "added"
  | "updated"
  | "unchanged"
  | "overwritten"
  | "skipped"
  | "removed"
  | "kept";

export interface SyncResult {
  lock: Lock;
  actions: { path: string; action: Action; reason?: string }[];
  /** ローカルで変更されていたため更新しなかったファイルがある */
  conflicts: boolean;
}

export interface SyncOptions {
  coreRoot: string;
  target: string;
  /** 雛形の種類。初回は必須。省略時は core.lock の type（無ければ spec） */
  type?: string;
  ref?: string;
  force?: boolean;
  dryRun?: boolean;
  now?: Date;
}

/** 改行を LF に揃えた内容の SHA-256（Windows の自動変換で CRLF になっても同じ値になる） */
export function hashContent(content: Buffer): string {
  const normalized = content.toString("latin1").replace(/\r\n/g, "\n");
  return createHash("sha256").update(Buffer.from(normalized, "latin1")).digest("hex");
}

/** URL から認証情報（user:token@）を除く */
export function sanitizeUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, "$1");
}

export function git(cwd: string, args: string[]): Buffer {
  return execFileSync("git", ["-C", cwd, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export interface Source {
  source: string;
  path: string;
  executable: boolean;
}

/** ref の時点で、種類 type に配るファイルの一覧（core のパス、対象のパス、実行権限） */
export function listSources(coreRoot: string, ref: string, type: RepoType): Source[] {
  const out = git(coreRoot, ["ls-tree", "-r", "-z", ref, "--", ...MAPPINGS.map((m) => m.from)]);
  // 各項目は「<mode> <type> <object>TAB<path>」
  const entries = out
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((entry) => ({
      mode: entry.slice(0, entry.indexOf(" ")),
      source: entry.slice(entry.indexOf("\t") + 1),
    }));
  const present = new Set(entries.map((e) => e.source));
  const read = (p: string) =>
    present.has(p) ? git(coreRoot, ["show", `${ref}:${p}`]).toString("utf8") : undefined;
  const types = classifySources(
    entries.map((e) => e.source),
    read,
  );
  const sources = entries
    .filter((e) => types.get(e.source)?.has(type))
    .map(({ mode, source }) => {
      const m = MAPPINGS.find((x) =>
        x.from.endsWith("/") ? source.startsWith(x.from) : source === x.from,
      );
      if (!m) return undefined;
      const path = SETTINGS_SOURCE.test(source)
        ? SETTINGS_DEST
        : (vendoredDest(source) ?? m.to + source.slice(m.from.length));
      return { source, path, executable: mode === "100755" };
    })
    .filter((x): x is Source => x !== undefined)
    .sort((a, b) => a.path.localeCompare(b.path));
  const dup = sources.find((s, i) => i > 0 && sources[i - 1]?.path === s.path);
  if (dup) throw new Error(`種類 ${type} の配布先 ${dup.path} に配るファイルが複数あります`);
  return sources;
}

function isGitWorkTree(dir: string): boolean {
  try {
    return git(dir, ["rev-parse", "--is-inside-work-tree"]).toString().trim() === "true";
  } catch {
    return false;
  }
}

/** ref を省略したときに core.lock に書く値: 現在のブランチ名、detached HEAD ならコミット */
function currentRef(coreRoot: string, commit: string): string {
  try {
    const branch = git(coreRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).toString().trim();
    return branch === "" || branch === "HEAD" ? commit : branch;
  } catch {
    return commit;
  }
}

function readLock(target: string): Lock | undefined {
  const p = join(target, LOCK_FILE);
  if (!existsSync(p)) return undefined;
  return JSON.parse(readFileSync(p, "utf8")) as Lock;
}

const TYPE_HINT = `種類は ${TYPES.join("、")} のどれか`;

/** core.lock の種類。type の無い core.lock（種類で分ける前の版）は spec */
export function lockType(lock: Lock): RepoType {
  const t: unknown = lock.type ?? "spec";
  if (!isRepoType(t)) throw new Error(`core.lock の type が不明です: ${String(t)}（${TYPE_HINT}）`);
  return t;
}

/**
 * 配る種類を決める。初回（core.lock が無い）は --type が必須。
 * core.lock があれば、その種類と違う --type は誤りにする（種類を変えると配布物の大半が入れ替わるため）
 */
export function resolveType(requested: string | undefined, lock: Lock | undefined): RepoType {
  if (requested !== undefined && !isRepoType(requested)) {
    throw new Error(`--type が不明です: ${requested}（${TYPE_HINT}）`);
  }
  if (!lock) {
    if (requested === undefined) {
      throw new Error(
        `core.lock が無いため、初回は --type で雛形の種類を指定してください（${TYPE_HINT}）`,
      );
    }
    return requested;
  }
  const recorded = lockType(lock);
  if (requested !== undefined && requested !== recorded) {
    throw new Error(
      `--type ${requested} は core.lock の type（${recorded}${lock.type === undefined ? "。type の無い core.lock は spec" : ""}）と違います。種類を変えるときは、core.lock の type を書き換えてから配り直してください`,
    );
  }
  return recorded;
}

export function syncCore(options: SyncOptions): SyncResult {
  const coreRoot = resolve(options.coreRoot);
  const target = resolve(options.target);
  if (!existsSync(target)) throw new Error(`対象リポジトリがありません: ${target}`);
  const old = readLock(target);
  const type = resolveType(options.type, old);
  const commit = git(coreRoot, ["rev-parse", "--verify", `${options.ref ?? "HEAD"}^{commit}`])
    .toString()
    .trim();
  const ref = options.ref ?? currentRef(coreRoot, commit);
  let source = coreRoot;
  try {
    source = sanitizeUrl(git(coreRoot, ["remote", "get-url", "origin"]).toString().trim());
  } catch {
    // origin が無ければローカルのパスを記録する
  }

  const oldHash = new Map((old?.files ?? []).map((f) => [f.path, f.sha256]));
  const actions: SyncResult["actions"] = [];
  const entries: LockEntry[] = [];
  const executables: string[] = [];
  const write = (rel: string, content: Buffer, executable: boolean) => {
    if (options.dryRun) return;
    mkdirSync(dirname(join(target, rel)), { recursive: true });
    writeFileSync(join(target, rel), content);
    chmodSync(join(target, rel), executable ? 0o755 : 0o644);
  };

  const sources = listSources(coreRoot, commit, type);
  for (const { source: src, path, executable } of sources) {
    const content = git(coreRoot, ["show", `${commit}:${src}`]);
    const hash = hashContent(content);
    entries.push({ path, source: src, sha256: hash, ...(executable ? { executable: true } : {}) });
    if (executable) executables.push(path);
    const dest = join(target, path);
    if (!existsSync(dest)) {
      write(path, content, executable);
      actions.push({ path, action: "added" });
      continue;
    }
    const current = hashContent(readFileSync(dest));
    if (current === hash) actions.push({ path, action: "unchanged" });
    else if (oldHash.get(path) === current) {
      write(path, content, executable);
      actions.push({ path, action: "updated" });
    } else if (options.force) {
      write(path, content, executable);
      actions.push({ path, action: "overwritten" });
    } else {
      actions.push({
        path,
        action: "skipped",
        reason: oldHash.has(path)
          ? "前回のコピーから変更されている"
          : "core.lock に無いファイルが既にある",
      });
    }
  }

  const newPaths = new Set(sources.map((s) => s.path));
  for (const [path, hash] of oldHash) {
    if (newPaths.has(path)) continue;
    const dest = join(target, path);
    if (!existsSync(dest)) continue;
    if (options.force || hashContent(readFileSync(dest)) === hash) {
      if (!options.dryRun) rmSync(dest);
      actions.push({ path, action: "removed" });
    } else {
      actions.push({
        path,
        action: "kept",
        reason: "core から削除されたが、ローカルで変更されている",
      });
    }
  }

  const lock: Lock = {
    schemaVersion: 1,
    type,
    source,
    ref,
    commit,
    syncedAt: (options.now ?? new Date()).toISOString(),
    files: entries,
  };
  if (!options.dryRun) {
    writeFileSync(join(target, LOCK_FILE), `${JSON.stringify(lock, null, 2)}\n`, "utf8");
    // 実行権限は、core.filemode が false（Windows の既定）でも index に 100755 で載せる
    const present = executables.filter((p) => existsSync(join(target, p)));
    for (const p of present) chmodSync(join(target, p), 0o755);
    if (present.length > 0 && isGitWorkTree(target)) {
      git(target, ["add", "--chmod=+x", "--", ...present]);
    }
  }
  return {
    lock,
    actions,
    conflicts: actions.some((a) => a.action === "skipped" || a.action === "kept"),
  };
}

export type Problem = "changed" | "missing" | "extra" | "mode";

export interface CheckResult {
  lock: Lock;
  /** 照合した種類（core.lock の type。無ければ spec） */
  type: RepoType;
  problems: { path: string; problem: Problem; reason: string }[];
}

/** 配布先のうち core.lock の対象にしない置き場: 実行の記録と、入力の取り出し先（L55、L91） */
const UNTRACKED_DIRS = [".ccsdd/runs/", ".ccsdd/inputs/"];

/** core.lock の対象になるパス（配布先のうち、実行の記録 .ccsdd/runs/、入力の取り出し先 .ccsdd/inputs/、個人設定を除く） */
export function isDistributedPath(path: string): boolean {
  if (path === ".claude/settings.local.json") return false;
  return (
    path.startsWith(".claude/") ||
    (path.startsWith(".ccsdd/") && !UNTRACKED_DIRS.some((d) => path.startsWith(d)))
  );
}

function walk(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  const out: string[] = [];
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out;
}

/** 対象リポジトリのファイル（git なら追跡中と、無視されていない未追跡） */
function targetFiles(target: string): string[] {
  if (isGitWorkTree(target)) {
    const out = git(target, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    return out.toString("utf8").split("\0").filter(Boolean);
  }
  return [...walk(target, ".claude"), ...walk(target, ".ccsdd")].map((p) =>
    relative(target, join(target, p)).split(sep).join("/"),
  );
}

/** git の index のファイルとモード（「<mode> <object> <stage>TAB<path>」の mode） */
function indexModes(target: string): Map<string, string> {
  const out = git(target, ["ls-files", "-s", "-z"]).toString("utf8");
  const modes = new Map<string, string>();
  for (const entry of out.split("\0").filter(Boolean)) {
    modes.set(entry.slice(entry.indexOf("\t") + 1), entry.slice(0, entry.indexOf(" ")));
  }
  return modes;
}

/**
 * 配布先のファイルが core.lock と一致するかを検査する（ファイルは書かない）。
 * 種類は core.lock の type（無ければ spec）。expectedType を渡すと、それとの一致も確かめる。
 * 対象が git リポジトリなら、git の index に無いファイル（コミットに入らない）も missing にする。
 */
export function checkTarget(targetDir: string, expectedType?: string): CheckResult {
  const target = resolve(targetDir);
  const lockPath = join(target, LOCK_FILE);
  if (!existsSync(lockPath)) throw new Error(`core.lock がありません: ${lockPath}`);
  const lock = JSON.parse(readFileSync(lockPath, "utf8")) as Lock;
  if (lock.schemaVersion !== 1 || !Array.isArray(lock.files)) {
    throw new Error("core.lock の形式が違います（schemaVersion 1 と files が必要）");
  }
  const type = resolveType(expectedType, lock);
  const problems: CheckResult["problems"] = [];
  const index = isGitWorkTree(target) ? indexModes(target) : undefined;
  for (const f of lock.files) {
    const p = join(target, f.path);
    if (!existsSync(p)) {
      problems.push({
        path: f.path,
        problem: "missing",
        reason: "core.lock にあるがファイルが無い",
      });
      continue;
    }
    if (index && !index.has(f.path)) {
      problems.push({
        path: f.path,
        problem: "missing",
        reason: "ファイルはあるが git の index に無い（コミットに入らない）",
      });
      continue;
    }
    if (hashContent(readFileSync(p)) !== f.sha256) {
      problems.push({
        path: f.path,
        problem: "changed",
        reason: "core.lock の sha256 と一致しない",
      });
    }
    if (f.executable && index) {
      const mode = index.get(f.path);
      if (mode !== "100755") {
        problems.push({
          path: f.path,
          problem: "mode",
          reason: "git の index で実行権限（100755）が無い",
        });
      }
    }
  }
  const locked = new Set(lock.files.map((f) => f.path));
  for (const path of targetFiles(target)) {
    if (isDistributedPath(path) && !locked.has(path)) {
      problems.push({ path, problem: "extra", reason: "core.lock に無いファイル" });
    }
  }
  problems.sort((a, b) => a.path.localeCompare(b.path));
  return { lock, type, problems };
}

const USAGE = `使い方: sync-core.sh --target <リポジトリ> [--type spec|fe|be|infra|app] [--ref <コミット|タグ>] [--force] [--dry-run | --check]

core の配布物を、雛形の種類（--type）に応じて対象リポジトリへコピーし、core.lock（種類、core のコミット、コピーしたファイルと hash）を書く。
  全種類: claude/rules/、reviewer、ccsdd-gate、templates/common/、gate-checker の dist/ と rules/、docs の工程定義書と gate-checker リファレンス、run-stage.sh
  種類ごと: その種類の段階の skill（SKILL.md の metadata.ccsdd-stage）と subagent、templates/<種類>/、
            settings（spec は claude/settings.json、fe・be・infra・app は claude/settings.<種類>.json を .claude/settings.json に）
  app: fe か infra に配るもの（settings を除く）と、claude/settings.app.json。
       gate-checker/rules-app/ の規則は app だけに、同じ名前の gate-checker/rules/ の規則の代わりに .ccsdd/gate-checker/rules/ へ
  輸入物: vendored/<種類>/skills/<skill 名>/ を .claude/skills/<skill 名>/ に（vendored/common/ は全種類）。
          skill 名が claude/skills/ の skill 名と重なれば誤り（終了コード 2）
--type は初回（core.lock が無いとき）に必須。2 回目からは省略でき、core.lock の type を使う（type の無い core.lock は spec）。
core.lock の type と違う --type は誤り（終了コード 2）。
再実行すると、前回のコピーから変更されていないファイルだけを更新する。
ローカルで変更されたファイルは更新せずに報告し、終了コード 1 を返す（--force で上書き）。
--check は書き込まずに、配布先のファイルと core.lock の hash・実行権限を照合し、core.lock に無いファイル
（.ccsdd/runs/、.ccsdd/inputs/、.claude/settings.local.json を除く）と、無いか git の index に無いファイルを報告する
（不一致なら終了コード 1）。--type を付けると、core.lock の type との一致も確かめる。`;

export function main(argv: string[]): number {
  let values: {
    target?: string;
    type?: string;
    ref?: string;
    force?: boolean;
    "dry-run"?: boolean;
    check?: boolean;
    help?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        target: { type: "string" },
        type: { type: "string" },
        ref: { type: "string" },
        force: { type: "boolean" },
        "dry-run": { type: "boolean" },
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
  if (!values.target) {
    console.error(`--target を指定してください\n\n${USAGE}`);
    return 2;
  }
  if (values.check) {
    if (values.ref || values.force || values["dry-run"]) {
      console.error(`--check は --ref、--force、--dry-run と併用できません\n\n${USAGE}`);
      return 2;
    }
    let checked: CheckResult;
    try {
      checked = checkTarget(values.target, values.type);
    } catch (e) {
      console.error((e as Error).message);
      return 2;
    }
    for (const p of checked.problems) console.log(`${p.problem}\t${p.path}\t${p.reason}`);
    console.log(
      `core ${String(checked.lock.commit).slice(0, 12)}（${checked.lock.ref}）、種類 ${checked.type}${checked.lock.type === undefined ? "（core.lock に type が無いため spec とみなす）" : ""}: core.lock ${checked.lock.files.length} 件、不一致 ${checked.problems.length} 件`,
    );
    return checked.problems.length > 0 ? 1 : 0;
  }
  const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  let result: SyncResult;
  try {
    result = syncCore({
      coreRoot,
      target: values.target,
      type: values.type,
      ref: values.ref,
      force: values.force,
      dryRun: values["dry-run"],
    });
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const count = (a: Action) => result.actions.filter((x) => x.action === a).length;
  for (const a of result.actions) {
    if (a.action !== "unchanged")
      console.log(`${a.action}\t${a.path}${a.reason ? `\t${a.reason}` : ""}`);
  }
  console.log(
    `core ${result.lock.commit.slice(0, 12)}（${result.lock.ref}）、種類 ${result.lock.type}: 追加 ${count("added")}、更新 ${count("updated")}、上書き ${count("overwritten")}、変更なし ${count("unchanged")}、削除 ${count("removed")}、未更新 ${count("skipped") + count("kept")}${values["dry-run"] ? "（--dry-run のため書き込みなし）" : ""}`,
  );
  if (result.conflicts) {
    console.error(
      "ローカルで変更されたファイルを更新していません。差分を確かめ、上流へ反映するか --force で上書きしてください",
    );
    return 1;
  }
  return 0;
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
