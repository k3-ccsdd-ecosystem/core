// 外の版と脆弱性の見張り（F5-8。L442〜L445、L457）: 読む場所の表（docs/reference/ecosystem/watch-upstream.yaml）のとおりに、
// core と --repo で渡したリポジトリのクローンから外のものの版を読み、上流の最新の版と、GitHub Advisory Database の
// 脆弱性の公表と比べ、表と渡したクローンを照らして、結果の JSON を標準出力に書く。
// --check は上流へ取りに行かずに、表と渡したクローンを照らすだけを行う。
// 実行: npm run watch-upstream -- [--root <core のパス>] [--repo <リポジトリ名>=<クローンのパス> ...] [--kind <種類> ...] [--check]
// GitHub の REST API には、環境変数 GITHUB_TOKEN があれば付ける（ほかの入口には付けない）。
// トークンを付けた要求が上限でない 403 で終わったら、認証なしで 1 回やり直す。
// 終了コード: 0 = すべて取れて不一致が無い、1 = 取れなかったものか不一致がある、2 = 引数か表の誤り、クローンを読めない。

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isScalar, parseDocument, parse as parseYaml } from "yaml";
import { listRepoFiles, parseRepoOptions, pathPattern } from "./check-spec-assets.ts";

export const TABLE_FILE = "docs/reference/ecosystem/watch-upstream.yaml";
/** 常に読むリポジトリ（--root） */
export const CORE_REPO = "core";
const SCHEMA_VERSION = 1;
const RESULT_SCHEMA_VERSION = 1;

/** 読む場所の表の種類（スクリプトの読み方はこの名前で決まる） */
export const KIND_IDS = [
  "npm-lock",
  "skills-lock",
  "actions-uses",
  "tool-defaults",
  "terraform-provider-lock",
  "tflint-plugin",
  "node-major",
  "skills-cli",
  "terraform-version-constraint",
  "vendored-upstream",
  "gate-checker-bundle",
] as const;
export type KindId = (typeof KIND_IDS)[number];

export const ECOSYSTEMS = ["npm", "actions", "go"] as const;
export type Ecosystem = (typeof ECOSYSTEMS)[number];

/** 種類ごとに、引ける脆弱性の公表の区分（null は引かない） */
const ALLOWED_ADVISORIES: Record<KindId, Ecosystem | null> = {
  "npm-lock": "npm",
  "skills-lock": null,
  "actions-uses": "actions",
  "tool-defaults": "go",
  "terraform-provider-lock": "go",
  "tflint-plugin": "go",
  "node-major": null,
  "skills-cli": null,
  "terraform-version-constraint": null,
  "vendored-upstream": null,
  "gate-checker-bundle": null,
};

// 値の形（上流から取った値と、版を書いた場所から読んだ値を、結果に入れる前に確かめる）
const VERSION = /^v?[0-9]+(?:\.[0-9]+)*(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{40}$/;
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GO_MODULE = /^[a-z0-9.-]+\.[a-z]{2,}(?:\/[A-Za-z0-9_.~-]+)+$/;
const GHSA_ID = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const GIT_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9.+ -]*$/;
const INPUT_NAME = /^[a-z0-9][a-z0-9-]*$/;
const REPO_NAME = /^[a-z0-9][a-z0-9.-]*$/;

/** GitHub Advisory Database の 1 回の要求に並べる数の上限（List global security advisories の affects）と、URL の長さの目安 */
export const ADVISORY_MAX_PACKAGES = 1000;
export const ADVISORY_MAX_URL = 4000;
const ADVISORY_MAX_PAGES = 10;
const GITHUB_API = "https://api.github.com/";

/** 読む場所の表か引数の誤り（終了コード 2） */
export class TableError extends Error {}

export type ToolLatest =
  | { type: "github-release"; repo: string }
  | { type: "hashicorp-releases"; product: string }
  | { type: "node-lts-major" };

export interface Tool {
  input: string;
  tool: string;
  latest: ToolLatest;
  goModule: string | null;
}

export interface Kind {
  id: KindId;
  /** リポジトリ名 → パス（* と ** は glob） */
  files: Map<string, string[]>;
  compare: boolean;
  advisories: Ecosystem | null;
  tools: Tool[];
}

export interface Table {
  kinds: Kind[];
  ignore: { repo: string; path: string }[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function text(v: unknown, where: string): string {
  if (typeof v !== "string" || v.trim() === "") {
    throw new TableError(`${where}: 空でない文字列にしてください`);
  }
  return v;
}

function relPath(p: unknown, where: string): string {
  const s = text(p, where);
  if (s.startsWith("/") || s.includes("\\") || s.split("/").includes("..")) {
    throw new TableError(`${where}: リポジトリのルートからの相対パスにしてください: ${s}`);
  }
  return s;
}

function repoName(r: string, where: string): string {
  if (!REPO_NAME.test(r)) throw new TableError(`${where}: リポジトリ名の形式が違います: ${r}`);
  return r;
}

function parseToolLatest(v: unknown, where: string): ToolLatest {
  const s = text(v, where);
  if (s === "node-lts-major") return { type: "node-lts-major" };
  const at = s.indexOf(":");
  const type = s.slice(0, at);
  const arg = s.slice(at + 1);
  if (type === "github-release" && GITHUB_REPO.test(arg)) return { type, repo: arg };
  if (type === "hashicorp-releases" && /^[a-z0-9-]+$/.test(arg)) return { type, product: arg };
  throw new TableError(
    `${where}: github-release:<owner>/<repo>、hashicorp-releases:<製品>、node-lts-major のどれかにしてください: ${s}`,
  );
}

function parseTools(v: unknown, where: string): Tool[] {
  if (!Array.isArray(v) || v.length === 0)
    throw new TableError(`${where}: 1 つ以上の配列にしてください`);
  const seen = new Set<string>();
  return v.map((t, i) => {
    const at = `${where}[${i}]`;
    if (!isObject(t))
      throw new TableError(`${at}: { input, tool, latest, goModule } にしてください`);
    const input = text(t.input, `${at}.input`);
    if (!INPUT_NAME.test(input)) throw new TableError(`${at}.input: 入力の名前の形式が違います`);
    if (seen.has(input)) throw new TableError(`${at}.input: ${input} が 2 回あります`);
    seen.add(input);
    const tool = text(t.tool, `${at}.tool`);
    if (!TOOL_NAME.test(tool)) throw new TableError(`${at}.tool: ツールの名前の形式が違います`);
    if (t.goModule !== null && (typeof t.goModule !== "string" || !GO_MODULE.test(t.goModule))) {
      throw new TableError(`${at}.goModule: Go のモジュールの名前か null にしてください`);
    }
    return {
      input,
      tool,
      latest: parseToolLatest(t.latest, `${at}.latest`),
      goModule: t.goModule,
    };
  });
}

/** 読む場所の表を読み、形式を確かめる */
export function parseTable(source: string): Table {
  let data: unknown;
  try {
    data = parseYaml(source);
  } catch (e) {
    throw new TableError(`${TABLE_FILE} を YAML として読めません: ${(e as Error).message}`);
  }
  if (!isObject(data) || data.schemaVersion !== SCHEMA_VERSION) {
    throw new TableError(`${TABLE_FILE}: schemaVersion: ${SCHEMA_VERSION} が必要です`);
  }
  if (!Array.isArray(data.kinds))
    throw new TableError(`${TABLE_FILE}: kinds（種類の配列）が必要です`);
  const seen = new Set<string>();
  const kinds = data.kinds.map((k, i): Kind => {
    const at = `kinds[${i}]`;
    if (!isObject(k)) throw new TableError(`${at}: 種類の欄を持つ対応にしてください`);
    const id = text(k.id, `${at}.id`);
    if (!(KIND_IDS as readonly string[]).includes(id)) {
      throw new TableError(`${at}.id: スクリプトに読み方の無い種類です: ${id}`);
    }
    if (seen.has(id)) throw new TableError(`${at}.id: ${id} が 2 回あります`);
    seen.add(id);
    const kindId = id as KindId;
    text(k.title, `${at}.title`);
    text(k.read, `${at}.read`);
    if (typeof k.compare !== "boolean")
      throw new TableError(`${at}.compare: true か false にしてください`);
    if (!isObject(k.files))
      throw new TableError(`${at}.files: リポジトリ名 → パスの配列にしてください`);
    const files = new Map<string, string[]>();
    for (const [repo, paths] of Object.entries(k.files)) {
      repoName(repo, `${at}.files`);
      if (!Array.isArray(paths) || paths.length === 0) {
        throw new TableError(`${at}.files.${repo}: 1 つ以上のパスの配列にしてください`);
      }
      files.set(
        repo,
        paths.map((p, j) => relPath(p, `${at}.files.${repo}[${j}]`)),
      );
    }
    if (files.size === 0) throw new TableError(`${at}.files: 1 つ以上のリポジトリが必要です`);
    let advisories: Ecosystem | null = null;
    if (k.compare) {
      text(k.latest, `${at}.latest`);
      if (k.advisories === null) text(k.advisoriesReason, `${at}.advisoriesReason`);
      else {
        if (k.advisories !== ALLOWED_ADVISORIES[kindId]) {
          throw new TableError(
            `${at}.advisories: ${id} で引ける区分は ${ALLOWED_ADVISORIES[kindId] ?? "無し（null）"} です`,
          );
        }
        advisories = k.advisories as Ecosystem;
        text(k.names, `${at}.names`);
      }
    } else {
      text(k.reason, `${at}.reason`);
      if (k.advisories !== undefined && k.advisories !== null) {
        throw new TableError(`${at}.advisories: 比べない種類は脆弱性の公表を引きません`);
      }
    }
    const tools = kindId === "tool-defaults" ? parseTools(k.tools, `${at}.tools`) : [];
    if (kindId !== "tool-defaults" && k.tools !== undefined) {
      throw new TableError(`${at}.tools: tools は tool-defaults だけに書きます`);
    }
    return { id: kindId, files, compare: k.compare, advisories, tools };
  });
  const ignore = (Array.isArray(data.ignore) ? data.ignore : []).map((e, i) => {
    const at = `ignore[${i}]`;
    if (!isObject(e)) throw new TableError(`${at}: { repo, path, reason } にしてください`);
    text(e.reason, `${at}.reason`);
    return {
      repo: repoName(text(e.repo, `${at}.repo`), `${at}.repo`),
      path: relPath(e.path, `${at}.path`),
    };
  });
  if (data.ignore !== undefined && !Array.isArray(data.ignore)) {
    throw new TableError(`${TABLE_FILE}: ignore は配列にしてください`);
  }
  return { kinds, ignore };
}

// ---- 版の比べ方 ----

interface ParsedVersion {
  nums: number[];
  pre: string[] | null;
}

function parseVersion(v: string): ParsedVersion | null {
  if (!VERSION.test(v)) return null;
  const core = v.replace(/^v/, "").replace(/\+.*$/, "");
  const dash = core.indexOf("-");
  const main = dash < 0 ? core : core.slice(0, dash);
  return {
    nums: main.split(".").map(Number),
    pre: dash < 0 ? null : core.slice(dash + 1).split("."),
  };
}

function comparePre(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^[0-9]+$/.test(x);
    const yn = /^[0-9]+$/.test(y);
    if (xn && yn && Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** 版を数の並びで比べる（先頭の v を除く。プレリリースは同じ数の版より古い）。形に合わなければ null */
export function compareVersions(a: string, b: string): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x.pre === null || y.pre === null) {
    if (x.pre === y.pre) return 0;
    return x.pre === null ? 1 : -1;
  }
  return comparePre(x.pre, y.pre);
}

/** GitHub Advisory Database の vulnerable_version_range（例 ">= 1.0.0, < 1.2.6"）に版が入るか。読めなければ null */
export function inRange(version: string, range: string): boolean | null {
  const parts = range.split(",").map((s) => s.trim());
  let inside = true;
  for (const part of parts) {
    const m = /^(>=|<=|>|<|=)\s*(\S+)$/.exec(part);
    if (!m) return null;
    const c = compareVersions(version, m[2] as string);
    if (c === null) return null;
    const op = m[1];
    const ok =
      (op === ">=" && c >= 0) ||
      (op === "<=" && c <= 0) ||
      (op === ">" && c > 0) ||
      (op === "<" && c < 0) ||
      (op === "=" && c === 0);
    if (!ok) inside = false;
  }
  return inside;
}

// ---- 取得の層 ----

export interface HttpResponse {
  status: number;
  body: string;
  /** 小文字の名前（link、x-ratelimit-remaining、retry-after）だけ */
  headers: Record<string, string | undefined>;
}

/** 認証なしの GET（headers は要求のヘッダ）。試験は見本の応答を返す関数に差し替える */
export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

export const fetchGet: HttpGet = async (url, headers) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  return {
    status: res.status,
    body: await res.text(),
    headers: {
      link: res.headers.get("link") ?? undefined,
      "x-ratelimit-remaining": res.headers.get("x-ratelimit-remaining") ?? undefined,
      "retry-after": res.headers.get("retry-after") ?? undefined,
    },
  };
};

type Fetched =
  | { ok: true; data: unknown; link: string | undefined }
  | { ok: false; reason: string };

/** 取れなかったものの理由に足す、GitHub の REST API の応答の message の長さ（字） */
export const GITHUB_MESSAGE_MAX = 200;
const GITHUB_LIMITED = "GitHub の REST API の上限に当たった";
const GITHUB_LIMITED_SKIPPED = "GitHub の REST API の上限に当たったため、要求を送らなかった";

/** GitHub の REST API の応答の本文の message（本文が JSON で、message が文字列のときだけ） */
function githubMessage(res: HttpResponse): string | undefined {
  try {
    const body: unknown = JSON.parse(res.body);
    return isObject(body) && typeof body.message === "string" ? body.message : undefined;
  } catch {
    return undefined;
  }
}

/**
 * GitHub の REST API の上限（L457）: 429。または 403 で、x-ratelimit-remaining が 0、retry-after のヘッダがある、
 * 本文の message に rate limit がある（大文字と小文字を区別しない）のどれか（secondary rate limit を含む）
 */
const isGithubLimit = (res: HttpResponse) =>
  res.status === 429 ||
  (res.status === 403 &&
    (res.headers["x-ratelimit-remaining"] === "0" ||
      res.headers["retry-after"] !== undefined ||
      /rate limit/i.test(githubMessage(res) ?? "")));

/**
 * 200 でない応答の理由。GitHub の REST API で、本文が JSON で message が文字列なら、
 * 改行と制御文字を空白 1 つにし、古い形の workflow のコマンド（##[）を崩し、200 字で切って足す（L457）
 */
export function httpReason(res: HttpResponse, github: boolean): string {
  const reason = `HTTP ${res.status}`;
  if (!github) return reason;
  const message = githubMessage(res);
  if (message === undefined) return reason;
  // 制御文字（\p{Cc}。改行とタブを含む）と、行と段落の区切り
  const flat = message.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  if (flat === "") return reason;
  // runner は、行の途中の ##[<コマンド>] も、workflow のコマンドの古い形として読む
  const safe = flat.replaceAll("##[", "## [");
  return `${reason}（${Array.from(safe).slice(0, GITHUB_MESSAGE_MAX).join("")}）`;
}

/**
 * 上流への要求。同じ URL は 1 回だけ送る（トークンを付けた GitHub の REST API の要求が、上限でない 403 で
 * 終わったときだけ、認証なしで 1 回やり直す）。初めの GitHub の要求で上限に当たったら、残りの GitHub の要求を送らない。
 * 認証なしのやり直しで上限に当たったら、残りのやり直しだけを送らない（L457）
 */
export class Upstream {
  readonly #get: HttpGet;
  readonly #token: string | undefined;
  readonly #cache = new Map<string, Promise<Fetched>>();
  #githubLimited = false;
  #anonymousLimited = false;
  /** 送った要求の URL（認証なしのやり直しを含む。試験と件数の報告に使う） */
  readonly requested: string[] = [];
  /** 認証なしでやり直した要求の URL と、初めの要求の理由（実行のログに出す） */
  readonly retried: { url: string; reason: string }[] = [];

  constructor(get: HttpGet, token?: string) {
    this.#get = get;
    this.#token = token && token.trim() !== "" ? token : undefined;
  }

  json(url: string): Promise<Fetched> {
    let p = this.#cache.get(url);
    if (!p) {
      p = this.#send(url);
      this.#cache.set(url, p);
    }
    return p;
  }

  async #send(url: string): Promise<Fetched> {
    const github = url.startsWith(GITHUB_API);
    if (github && this.#githubLimited) {
      return { ok: false, reason: GITHUB_LIMITED_SKIPPED };
    }
    const headers: Record<string, string> = { "User-Agent": "ccsdd-watch-upstream" };
    if (github) {
      headers.Accept = "application/vnd.github+json";
      headers["X-GitHub-Api-Version"] = "2022-11-28";
      if (this.#token) headers.Authorization = `Bearer ${this.#token}`;
    }
    const res = await this.#request(url, headers);
    if (typeof res === "string") return { ok: false, reason: res };
    if (github && isGithubLimit(res)) {
      this.#githubLimited = true;
      return { ok: false, reason: GITHUB_LIMITED };
    }
    if (github && res.status === 403 && headers.Authorization !== undefined) {
      return this.#retryAnonymous(url, headers, httpReason(res, github));
    }
    return parse(res, github);
  }

  /** トークンを付けた要求が上限でない 403 で終わったときの、認証なしのやり直し（1 回だけ） */
  async #retryAnonymous(
    url: string,
    headers: Record<string, string>,
    reason: string,
  ): Promise<Fetched> {
    const failed = (r: string): Fetched => ({
      ok: false,
      reason: `${reason}。認証なしのやり直し: ${r}`,
    });
    if (this.#anonymousLimited) return failed(GITHUB_LIMITED_SKIPPED);
    const anonymous = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== "Authorization"),
    );
    this.retried.push({ url, reason });
    const res = await this.#request(url, anonymous);
    if (typeof res === "string") return failed(res);
    if (isGithubLimit(res)) {
      this.#anonymousLimited = true;
      return failed(GITHUB_LIMITED);
    }
    // 200 でないか、本文が JSON でないときも、初めの要求の理由を付ける
    const fetched = parse(res, true);
    return fetched.ok ? fetched : failed(fetched.reason);
  }

  /** 要求を 1 回送る（送った URL を数える）。送れなければ理由を返す */
  async #request(url: string, headers: Record<string, string>): Promise<HttpResponse | string> {
    this.requested.push(url);
    try {
      return await this.#get(url, headers);
    } catch (e) {
      return `要求が失敗した（${(e as Error).name}）`;
    }
  }
}

function parse(res: HttpResponse, github: boolean): Fetched {
  if (res.status !== 200) return { ok: false, reason: httpReason(res, github) };
  try {
    return { ok: true, data: JSON.parse(res.body), link: res.headers.link };
  } catch {
    return { ok: false, reason: "応答が JSON でない" };
  }
}

// ---- 結果 ----

export interface Location {
  repo: string;
  path: string;
  line?: number;
}

export interface Update {
  kind: KindId;
  name: string;
  current: string;
  latest: string;
  url: string;
  locations: Location[];
}

export interface Advisory {
  kind: KindId;
  ecosystem: Ecosystem;
  id: string;
  name: string;
  version: string;
  url: string;
  locations: Location[];
}

export interface Failure {
  kind: KindId;
  name: string;
  reason: string;
  locations: Location[];
}

/** 表と実物の不一致（照らし合わせの 1 件） */
export interface Mismatch {
  code: CheckCode;
  repo: string;
  path: string;
  line?: number;
  message: string;
}

export interface Result {
  schemaVersion: number;
  /** 読んだリポジトリと、そのコミット（git の HEAD） */
  repos: { name: string; commit: string }[];
  /** 表にあるが、渡されず読まなかったリポジトリ */
  skippedRepos: string[];
  updates: Update[];
  advisories: Advisory[];
  errors: Failure[];
  /** 表と、渡したクローンの不一致（--check と同じ照らし合わせ） */
  mismatches: Mismatch[];
}

/** 読むリポジトリ: 追跡中のファイルと、ファイルの読み方 */
export interface RepoSource {
  commit: string;
  files: string[];
  read(path: string): string;
}

interface AdvisoryItem {
  kind: KindId;
  ecosystem: Ecosystem;
  name: string;
  version: string;
  locations: Location[];
}

/** 1 つの比べ（上流の値を取り、差か取れなかったものを返す） */
interface Subject {
  kind: KindId;
  name: string;
  current: string;
  locations: Location[];
  check(
    up: Upstream,
  ): Promise<
    { update?: Omit<Update, "kind" | "name" | "current" | "locations"> } | { failure: string }
  >;
}

class Collector {
  readonly subjects = new Map<string, Subject>();
  readonly advisoryItems = new Map<string, AdvisoryItem>();
  readonly failures: Failure[] = [];

  subject(s: Subject, key: string): void {
    const found = this.subjects.get(key);
    if (found) found.locations.push(...s.locations);
    else this.subjects.set(key, s);
  }

  advisory(item: AdvisoryItem): void {
    const key = `${item.ecosystem}\0${item.name}\0${item.version}`;
    const found = this.advisoryItems.get(key);
    if (found) found.locations.push(...item.locations);
    else this.advisoryItems.set(key, item);
  }

  fail(kind: KindId, name: string, reason: string, locations: Location[]): void {
    this.failures.push({ kind, name, reason, locations });
  }
}

const lineOf = (lines: string[], re: RegExp, from = 0): number | undefined => {
  for (let i = from; i < lines.length; i++) if (re.test(lines[i] as string)) return i + 1;
  return undefined;
};

const stripV = (v: string) => v.replace(/^v/, "");
const unquote = (v: string) => v.replace(/^(["'])(.*)\1$/, "$2");

/** 上流の版の書き方を、今の版の書き方（先頭の v の有無）にそろえる */
export function alignV(current: string, latest: string): string {
  return current.startsWith("v") ? `v${stripV(latest)}` : stripV(latest);
}

/** 上流の版が今の版より新しければ差。形に合わなければ取れなかったもの。URL は上流の版のまま組み立てる */
function newer(current: string, latest: unknown, url: (latest: string) => string) {
  if (typeof latest !== "string" || !VERSION.test(latest)) {
    return { failure: "上流の版が形に合わない" };
  }
  const c = compareVersions(latest, current);
  if (c === null) return { failure: "今の版か上流の版が形に合わない" };
  return c > 0 ? { update: { latest: alignV(current, latest), url: url(latest) } } : {};
}

function githubLatestRelease(repo: string, current: string) {
  return async (up: Upstream) => {
    const r = await up.json(`${GITHUB_API}repos/${repo}/releases/latest`);
    if (!r.ok) return { failure: r.reason };
    const tag = isObject(r.data) ? r.data.tag_name : undefined;
    return newer(current, tag, (t) => `https://github.com/${repo}/releases/tag/${t}`);
  };
}

function npmLatest(name: string, current: string) {
  return async (up: Upstream) => {
    const r = await up.json(`https://registry.npmjs.org/${name.replace("/", "%2F")}/latest`);
    if (!r.ok) return { failure: r.reason };
    const v = isObject(r.data) ? r.data.version : undefined;
    return newer(current, v, (l) => `https://www.npmjs.com/package/${name}/v/${l}`);
  };
}

/** Node.js の配布の一覧の、LTS のメジャーの最大 */
async function nodeLtsMajor(up: Upstream): Promise<number | string> {
  const r = await up.json("https://nodejs.org/dist/index.json");
  if (!r.ok) return r.reason;
  if (!Array.isArray(r.data)) return "Node.js の配布の一覧が形に合わない";
  let max = -1;
  for (const e of r.data) {
    if (!isObject(e) || typeof e.version !== "string") continue;
    const m = /^v([0-9]+)\.[0-9]+\.[0-9]+$/.exec(e.version);
    if (m && e.lts !== false && e.lts !== undefined && e.lts !== null)
      max = Math.max(max, Number(m[1]));
  }
  return max < 0 ? "Node.js の配布の一覧に LTS の版が無い" : max;
}

function nodeMajorCheck(current: string) {
  return async (up: Upstream) => {
    const major = await nodeLtsMajor(up);
    if (typeof major === "string") return { failure: major };
    return major > Number(current)
      ? { update: { latest: String(major), url: `https://nodejs.org/dist/latest-v${major}.x/` } }
      : {};
  };
}

// ---- 種類ごとの読み方 ----

type Reader = (c: Collector, kind: Kind, repo: string, path: string, content: string) => void;

const readNpmLock: Reader = (c, kind, repo, path, content) => {
  const at: Location = { repo, path };
  let lock: unknown;
  try {
    lock = JSON.parse(content);
  } catch {
    c.fail(kind.id, path, "lock を JSON として読めない", [at]);
    return;
  }
  if (!isObject(lock) || !isObject(lock.packages)) {
    c.fail(kind.id, path, "lock に packages が無い（lockfileVersion 2 以上の形でない）", [at]);
    return;
  }
  const packages = lock.packages;
  for (const [key, entry] of Object.entries(packages)) {
    if (key === "" || !isObject(entry) || entry.link === true) continue;
    const name = typeof entry.name === "string" ? entry.name : key.split("node_modules/").pop();
    const version = entry.version;
    if (
      typeof name !== "string" ||
      !NPM_NAME.test(name) ||
      typeof version !== "string" ||
      !VERSION.test(version)
    ) {
      c.fail(kind.id, key, "lock のパッケージの名前か版が形に合わない", [at]);
      continue;
    }
    if (kind.advisories) {
      c.advisory({
        kind: kind.id,
        ecosystem: kind.advisories,
        name,
        version,
        locations: [{ ...at }],
      });
    }
  }
};

/** npm の lock と同じディレクトリの package.json の直接の依存を、lock の版で比べる */
function readNpmDirect(
  c: Collector,
  kind: Kind,
  src: RepoSource,
  repo: string,
  path: string,
): void {
  const at: Location = { repo, path };
  const manifestPath = posix.join(posix.dirname(path), "package.json");
  let manifest: unknown;
  let lock: unknown;
  try {
    manifest = JSON.parse(src.read(manifestPath));
    lock = JSON.parse(src.read(path));
  } catch {
    c.fail(kind.id, manifestPath, "package.json か lock を JSON として読めない", [at]);
    return;
  }
  if (!isObject(manifest) || !isObject(lock) || !isObject(lock.packages)) return;
  const packages = lock.packages;
  const names = [
    ...Object.keys(isObject(manifest.dependencies) ? manifest.dependencies : {}),
    ...Object.keys(isObject(manifest.devDependencies) ? manifest.devDependencies : {}),
  ];
  for (const name of names) {
    const entry = packages[`node_modules/${name}`];
    const current = isObject(entry) ? entry.version : undefined;
    if (!NPM_NAME.test(name) || typeof current !== "string" || !VERSION.test(current)) {
      c.fail(kind.id, name, "package.json の依存の版が lock に無いか、形に合わない", [at]);
      continue;
    }
    c.subject(
      { kind: kind.id, name, current, locations: [{ ...at }], check: npmLatest(name, current) },
      `${kind.id}\0${name}\0${current}`,
    );
  }
}

const readSkillsLock: Reader = (c, kind, repo, path, content) => {
  const at: Location = { repo, path };
  let lock: unknown;
  try {
    lock = JSON.parse(content);
  } catch {
    c.fail(kind.id, path, "skills の lock を JSON として読めない", [at]);
    return;
  }
  const skills = isObject(lock) && isObject(lock.skills) ? lock.skills : {};
  for (const [name, s] of Object.entries(skills)) {
    const ok =
      SKILL_NAME.test(name) &&
      isObject(s) &&
      s.sourceType === "github" &&
      typeof s.source === "string" &&
      GITHUB_REPO.test(s.source) &&
      typeof s.ref === "string" &&
      GIT_REF.test(s.ref) &&
      typeof s.commit === "string" &&
      SHA.test(s.commit) &&
      typeof s.skillPath === "string" &&
      s.skillPath.endsWith("/SKILL.md");
    if (!ok) {
      c.fail(kind.id, name, "skill の source、ref、commit、skillPath が形に合わない", [at]);
      continue;
    }
    const source = s.source as string;
    const ref = s.ref as string;
    const commit = s.commit as string;
    const dir = posix.dirname(s.skillPath as string);
    c.subject(
      {
        kind: kind.id,
        name,
        current: commit,
        locations: [{ ...at }],
        check: async (up) => {
          const r = await up.json(
            `${GITHUB_API}repos/${source}/commits?path=${encodeURIComponent(dir)}&sha=${encodeURIComponent(ref)}&per_page=1`,
          );
          if (!r.ok) return { failure: r.reason };
          const first = Array.isArray(r.data) ? r.data[0] : undefined;
          const latest = isObject(first) ? first.sha : undefined;
          if (typeof latest !== "string" || !SHA.test(latest)) {
            return { failure: "パスを変えたコミットが形に合わない" };
          }
          if (latest === commit) return {};
          const cmp = await up.json(`${GITHUB_API}repos/${source}/compare/${commit}...${latest}`);
          if (!cmp.ok) return { failure: cmp.reason };
          const status = isObject(cmp.data) ? cmp.data.status : undefined;
          if (status === "behind" || status === "identical") return {};
          if (status === "ahead" || status === "diverged") {
            return {
              update: { latest, url: `https://github.com/${source}/compare/${commit}...${latest}` },
            };
          }
          return { failure: "コミットの比べの結果が形に合わない" };
        },
      },
      `${kind.id}\0${source}\0${dir}\0${commit}`,
    );
  }
};

const USES_LINE = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/;
const USES_EXTERNAL = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^@\s]*)?@([0-9a-f]{40})$/;

/** uses の値が外の Action か（./ と組織の中の部品は外のものではない） */
export function isExternalUses(value: string): boolean {
  return !value.startsWith("./") && !value.startsWith("k3-ccsdd-ecosystem/");
}

const readActionsUses: Reader = (c, kind, repo, path, content) => {
  const lines = content.split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = USES_LINE.exec(line);
    if (!m) return;
    const value = unquote(m[1] as string);
    if (!isExternalUses(value)) return;
    const at: Location = { repo, path, line: i + 1 };
    const ext = USES_EXTERNAL.exec(value);
    const comment = /^\s*#\s*(\S+)\s*$/.exec(m[2] ?? "");
    const version = comment?.[1];
    if (!ext || !version || !VERSION.test(version)) {
      c.fail(kind.id, value, "40 桁の SHA と、同じ行の版のコメントで固定していない", [at]);
      return;
    }
    const name = ext[1] as string;
    const sha = ext[2] as string;
    c.subject(
      {
        kind: kind.id,
        name,
        current: version,
        locations: [at],
        check: githubLatestRelease(name, version),
      },
      `${kind.id}\0release\0${name}\0${version}`,
    );
    c.subject(
      {
        kind: kind.id,
        name,
        current: sha,
        locations: [{ ...at }],
        check: async (up) => {
          const r = await up.json(
            `${GITHUB_API}repos/${name}/git/ref/tags/${encodeURIComponent(version)}`,
          );
          if (!r.ok) return { failure: r.reason };
          let object = isObject(r.data) && isObject(r.data.object) ? r.data.object : undefined;
          if (object?.type === "tag" && typeof object.sha === "string" && SHA.test(object.sha)) {
            const t = await up.json(`${GITHUB_API}repos/${name}/git/tags/${object.sha}`);
            if (!t.ok) return { failure: t.reason };
            object = isObject(t.data) && isObject(t.data.object) ? t.data.object : undefined;
          }
          const tagged = object?.type === "commit" ? object.sha : undefined;
          if (typeof tagged !== "string" || !SHA.test(tagged)) {
            return { failure: "版のタグの指すコミットが形に合わない" };
          }
          return tagged === sha
            ? {}
            : {
                update: {
                  latest: tagged,
                  url: `https://github.com/${name}/releases/tag/${version}`,
                },
              };
        },
      },
      `${kind.id}\0tag\0${name}\0${version}\0${sha}`,
    );
    if (kind.advisories) {
      c.advisory({
        kind: kind.id,
        ecosystem: kind.advisories,
        name,
        version: stripV(version),
        locations: [{ ...at }],
      });
    }
  });
};

function toolCheck(tool: Tool, current: string) {
  switch (tool.latest.type) {
    case "github-release":
      return githubLatestRelease(tool.latest.repo, current);
    case "hashicorp-releases": {
      const product = tool.latest.product;
      return async (up: Upstream) => {
        const r = await up.json(`https://api.releases.hashicorp.com/v1/releases/${product}/latest`);
        if (!r.ok) return { failure: r.reason };
        const v = isObject(r.data) ? r.data.version : undefined;
        return newer(current, v, (l) => `https://releases.hashicorp.com/${product}/${l}/`);
      };
    }
    case "node-lts-major":
      return nodeMajorCheck(current);
  }
}

const readToolDefaults: Reader = (c, kind, repo, path, content) => {
  const doc = parseDocument(content);
  if (doc.errors.length > 0) {
    c.fail(kind.id, path, "部品の action.yml を YAML として読めない", [{ repo, path }]);
    return;
  }
  const lines = content.split(/\r?\n/);
  for (const tool of kind.tools) {
    // 既定は YAML の値にせず、書いてある文字のまま読む（引用符の無い 1.10 を 1.1 にしない。引用符は除かれる）
    const node = doc.getIn(["inputs", tool.input, "default"], true);
    if (node === undefined || node === null) continue;
    const start = lineOf(lines, new RegExp(`^\\s+${tool.input}:\\s*$`));
    const line = start === undefined ? undefined : lineOf(lines, /^\s+default:/, start);
    const at: Location = line === undefined ? { repo, path } : { repo, path, line };
    const current = isScalar(node) && typeof node.source === "string" ? node.source : "";
    if (
      !VERSION.test(current) ||
      (tool.latest.type === "node-lts-major" && !/^[0-9]+$/.test(current))
    ) {
      c.fail(kind.id, tool.tool, `入力 ${tool.input} の既定の版が形に合わない`, [at]);
      continue;
    }
    c.subject(
      { kind: kind.id, name: tool.tool, current, locations: [at], check: toolCheck(tool, current) },
      `${kind.id}\0${tool.input}\0${current}`,
    );
    if (kind.advisories && tool.goModule) {
      c.advisory({
        kind: kind.id,
        ecosystem: kind.advisories,
        name: tool.goModule,
        version: stripV(current),
        locations: [{ ...at }],
      });
    }
  }
};

/** HCL のブロック（"<種類> "<名前>" { … }"）の名前、中身、開始の行 */
function hclBlocks(content: string, type: string): { label: string; body: string; line: number }[] {
  const re = new RegExp(`^${type}\\s+"([^"]+)"\\s*\\{([^}]*)\\}`, "gm");
  const blocks: { label: string; body: string; line: number }[] = [];
  for (const m of content.matchAll(re)) {
    blocks.push({
      label: m[1] as string,
      body: m[2] as string,
      line: content.slice(0, m.index).split("\n").length,
    });
  }
  return blocks;
}

const hclString = (body: string, key: string) =>
  new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m").exec(body)?.[1];

const readProviderLock: Reader = (c, kind, repo, path, content) => {
  for (const b of hclBlocks(content, "provider")) {
    const at: Location = { repo, path, line: b.line };
    const m = /^registry\.terraform\.io\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(b.label);
    const current = hclString(b.body, "version");
    if (!m || !current || !VERSION.test(current)) {
      c.fail(
        kind.id,
        b.label,
        "provider が Terraform のレジストリのものでないか、版が形に合わない",
        [at],
      );
      continue;
    }
    const namespace = m[1] as string;
    const type = m[2] as string;
    const name = `${namespace}/${type}`;
    c.subject(
      {
        kind: kind.id,
        name,
        current,
        locations: [at],
        check: async (up) => {
          const r = await up.json(`https://registry.terraform.io/v1/providers/${name}`);
          if (!r.ok) return { failure: r.reason };
          const v = isObject(r.data) ? r.data.version : undefined;
          return newer(current, v, (l) => `https://registry.terraform.io/providers/${name}/${l}`);
        },
      },
      `${kind.id}\0${name}\0${current}`,
    );
    if (kind.advisories) {
      c.advisory({
        kind: kind.id,
        ecosystem: kind.advisories,
        name: `github.com/${namespace}/terraform-provider-${type}`,
        version: current,
        locations: [{ ...at }],
      });
    }
  }
};

const readTflintPlugin: Reader = (c, kind, repo, path, content) => {
  for (const b of hclBlocks(content, "plugin")) {
    const at: Location = { repo, path, line: b.line };
    const current = hclString(b.body, "version");
    const source = hclString(b.body, "source");
    // source の無いブロック（tflint に同梱のプラグインか、手で入れたプラグイン）は、版を書いていないので読まない
    if (source === undefined) continue;
    const m = /^github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.exec(source);
    if (!m || !current || !VERSION.test(current)) {
      c.fail(
        kind.id,
        b.label,
        "プラグインの source が GitHub のリポジトリでないか、版が形に合わない",
        [at],
      );
      continue;
    }
    c.subject(
      {
        kind: kind.id,
        name: source,
        current,
        locations: [at],
        check: githubLatestRelease(m[1] as string, current),
      },
      `${kind.id}\0${source}\0${current}`,
    );
    if (kind.advisories) {
      c.advisory({
        kind: kind.id,
        ecosystem: kind.advisories,
        name: source,
        version: stripV(current),
        locations: [{ ...at }],
      });
    }
  }
};

const NODE_LINE = /^\s*(?:-\s+)?node-version:\s*(.+?)\s*$/;

const readNodeMajor: Reader = (c, kind, repo, path, content) => {
  content.split(/\r?\n/).forEach((line, i) => {
    const m = NODE_LINE.exec(line);
    if (!m) return;
    const value = unquote(m[1] as string);
    if (value.startsWith("${{")) return;
    const at: Location = { repo, path, line: i + 1 };
    if (!/^[0-9]+$/.test(value)) {
      c.fail(kind.id, "Node.js", "node-version がメジャーだけの数でない", [at]);
      return;
    }
    c.subject(
      {
        kind: kind.id,
        name: "Node.js",
        current: value,
        locations: [at],
        check: nodeMajorCheck(value),
      },
      `${kind.id}\0${value}`,
    );
  });
};

const readSkillsCli: Reader = (c, kind, repo, path, content) => {
  content.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(/(?<![A-Za-z0-9-])skills@([0-9][0-9A-Za-z.+-]*)/g)) {
      const current = m[1] as string;
      const at: Location = { repo, path, line: i + 1 };
      if (!VERSION.test(current)) {
        c.fail(kind.id, "skills", "skills の CLI の版が形に合わない", [at]);
        continue;
      }
      c.subject(
        {
          kind: kind.id,
          name: "skills",
          current,
          locations: [at],
          check: npmLatest("skills", current),
        },
        `${kind.id}\0${current}`,
      );
    }
  });
};

const READERS: Partial<Record<KindId, Reader>> = {
  "npm-lock": readNpmLock,
  "skills-lock": readSkillsLock,
  "actions-uses": readActionsUses,
  "tool-defaults": readToolDefaults,
  "terraform-provider-lock": readProviderLock,
  "tflint-plugin": readTflintPlugin,
  "node-major": readNodeMajor,
  "skills-cli": readSkillsCli,
};

/** 表の種類の、そのリポジトリのパスに当たるファイル */
export function matchFiles(patterns: string[], files: string[]): string[] {
  const res = patterns.map(pathPattern);
  return files.filter((f) => res.some((re) => re.test(f)));
}

// ---- 脆弱性の公表 ----

/**
 * 公表の名前を照らすときの形。Go と GitHub Actions は大文字と小文字を区別しない（GitHub は affects の名前を
 * 区別せずに当て、応答に上流の表記の名前を返す）。npm は区別する
 */
export function advisoryNameKey(ecosystem: Ecosystem, name: string): string {
  return ecosystem === "npm" ? name : name.toLowerCase();
}

/** 区分ごとの項目を、1 回の要求に同じ名前が 2 つ無く、数と URL の長さが上限の内になるように分ける */
export function advisoryBatches(ecosystem: Ecosystem, items: AdvisoryItem[]): AdvisoryItem[][] {
  const base = `${GITHUB_API}advisories?ecosystem=${ecosystem}&per_page=100&affects=`.length;
  const batches: { items: AdvisoryItem[]; names: Set<string>; length: number }[] = [];
  for (const item of items) {
    const len = encodeURIComponent(`${item.name}@${item.version}`).length + 1;
    const key = advisoryNameKey(ecosystem, item.name);
    let batch = batches.find(
      (b) =>
        !b.names.has(key) &&
        b.items.length < ADVISORY_MAX_PACKAGES &&
        b.length + len <= ADVISORY_MAX_URL,
    );
    if (!batch) {
      batch = { items: [], names: new Set(), length: base };
      batches.push(batch);
    }
    batch.items.push(item);
    batch.names.add(key);
    batch.length += len;
  }
  return batches.map((b) => b.items);
}

async function queryAdvisories(
  up: Upstream,
  ecosystem: Ecosystem,
  batch: AdvisoryItem[],
  out: Map<string, Advisory>,
  failures: Failure[],
): Promise<void> {
  const byName = new Map(batch.map((i) => [advisoryNameKey(ecosystem, i.name), i]));
  const failAll = (reason: string) => {
    for (const i of batch)
      failures.push({
        kind: i.kind,
        name: `${i.name}@${i.version}`,
        reason,
        locations: i.locations,
      });
  };
  let url: string | undefined =
    `${GITHUB_API}advisories?ecosystem=${ecosystem}&per_page=100&affects=` +
    batch.map((i) => encodeURIComponent(`${i.name}@${i.version}`)).join(",");
  for (let page = 0; url; page++) {
    if (page >= ADVISORY_MAX_PAGES) {
      failAll(`公表の頁が ${ADVISORY_MAX_PAGES} を超えた`);
      return;
    }
    const r = await up.json(url);
    if (!r.ok) {
      failAll(r.reason);
      return;
    }
    if (!Array.isArray(r.data)) {
      failAll("公表の一覧が形に合わない");
      return;
    }
    for (const adv of r.data) {
      if (!isObject(adv) || (adv.withdrawn_at !== null && adv.withdrawn_at !== undefined)) continue;
      const vulns = Array.isArray(adv.vulnerabilities) ? adv.vulnerabilities : [];
      for (const v of vulns) {
        if (!isObject(v) || !isObject(v.package) || v.package.ecosystem !== ecosystem) continue;
        const item =
          typeof v.package.name === "string"
            ? byName.get(advisoryNameKey(ecosystem, v.package.name))
            : undefined;
        if (!item) continue;
        const range = v.vulnerable_version_range;
        if (typeof range === "string" && inRange(item.version, range) === false) continue;
        const id = adv.ghsa_id;
        if (
          typeof id !== "string" ||
          !GHSA_ID.test(id) ||
          adv.html_url !== `https://github.com/advisories/${id}`
        ) {
          failures.push({
            kind: item.kind,
            name: `${item.name}@${item.version}`,
            reason: "公表の ID か URL が形に合わない",
            locations: item.locations,
          });
          continue;
        }
        const key = `${id}\0${item.name}\0${item.version}`;
        if (!out.has(key)) {
          out.set(key, {
            kind: item.kind,
            ecosystem,
            id,
            name: item.name,
            version: item.version,
            url: `https://github.com/advisories/${id}`,
            locations: item.locations,
          });
        }
      }
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(r.link ?? "")?.[1];
    if (next !== undefined && !next.startsWith(`${GITHUB_API}advisories?`)) {
      failAll("公表の次の頁の URL が形に合わない");
      return;
    }
    url = next;
  }
}

// ---- 実行 ----

export interface WatchOptions {
  /** 読む種類（省略はすべて） */
  kinds?: KindId[];
}

const byLocation = (a: Location, b: Location) =>
  a.repo.localeCompare(b.repo) || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0);

/** 表のとおりに版を読み、上流と比べ、表と渡したクローンを照らす */
export async function watch(
  table: Table,
  repos: Map<string, RepoSource>,
  up: Upstream,
  options: WatchOptions = {},
): Promise<Result> {
  const c = new Collector();
  const named = new Set<string>();
  for (const kind of table.kinds) {
    if (!kind.compare || (options.kinds && !options.kinds.includes(kind.id))) continue;
    const reader = READERS[kind.id];
    if (!reader) continue;
    for (const [repo, patterns] of kind.files) {
      named.add(repo);
      const src = repos.get(repo);
      if (!src) continue;
      // 表のパスに当たるファイルが無いことは、照らし合わせが mismatches（path.missing）に出す
      for (const path of matchFiles(patterns, src.files)) {
        let content: string;
        try {
          content = src.read(path);
        } catch {
          c.fail(kind.id, path, "ファイルを読めない", [{ repo, path }]);
          continue;
        }
        reader(c, kind, repo, path, content);
        if (kind.id === "npm-lock") readNpmDirect(c, kind, src, repo, path);
      }
    }
  }

  const updates: Update[] = [];
  const failures: Failure[] = [...c.failures];
  for (const s of c.subjects.values()) {
    const r = await s.check(up);
    if ("failure" in r) {
      failures.push({ kind: s.kind, name: s.name, reason: r.failure, locations: s.locations });
    } else if (r.update) {
      updates.push({
        kind: s.kind,
        name: s.name,
        current: s.current,
        locations: s.locations,
        ...r.update,
      });
    }
  }

  const found = new Map<string, Advisory>();
  for (const ecosystem of ECOSYSTEMS) {
    const items = [...c.advisoryItems.values()]
      .filter((i) => i.ecosystem === ecosystem)
      .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
    for (const batch of advisoryBatches(ecosystem, items)) {
      await queryAdvisories(up, ecosystem, batch, found, failures);
    }
  }

  for (const x of [...updates, ...found.values(), ...failures]) x.locations.sort(byLocation);
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    repos: [...repos]
      .map(([name, s]) => ({ name, commit: s.commit }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    skippedRepos: [...named].filter((r) => !repos.has(r)).sort(),
    updates: updates.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
    advisories: [...found.values()].sort(
      (a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name),
    ),
    errors: failures.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)),
    // --kind で絞っても、表のすべての種類と、渡したクローンを照らす
    mismatches: checkTable(table, repos),
  };
}

// ---- 表と実物の照らし合わせ（--check と、上流へ取りに行く実行） ----

export type CheckCode = "path.missing" | "file.unlisted" | "line.unlisted" | "tool.unlisted";

/** 版を書いた場所を「<リポジトリ名>:<パス>[:<行>]」で書く */
export function locationLabel(l: { repo: string; path: string; line?: number }): string {
  return `${l.repo}:${l.path}${l.line === undefined ? "" : `:${l.line}`}`;
}

/** 版を書いた場所の形のファイル（lock など）の名前 */
export const LOCK_SHAPED =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|skills-lock\.json|\.terraform\.lock\.hcl|\.tflint\.hcl|versions\.tf|go\.mod|go\.sum|Gemfile\.lock|Cargo\.lock|poetry\.lock|requirements[^/]*\.txt|\.nvmrc|\.node-version|\.tool-versions|dependabot\.ya?ml|[^/]+\.lock)$/;

/**
 * 表のファイルの場所が実物に無いこと、表に無い lock の形のファイル、表の対象のファイルの外にある、外の Action の
 * uses の行と node-version の行、表に無いツールの版の入力を出す
 */
export function checkTable(table: Table, repos: Map<string, RepoSource>): Mismatch[] {
  const problems: Mismatch[] = [];
  const kind = (id: KindId) => table.kinds.find((k) => k.id === id);
  for (const [repo, src] of repos) {
    const listed: RegExp[] = [];
    for (const k of table.kinds) {
      for (const p of k.files.get(repo) ?? []) {
        listed.push(pathPattern(p));
        if (matchFiles([p], src.files).length === 0) {
          problems.push({
            code: "path.missing",
            repo,
            path: p,
            message: `${k.id} のパスに当たるファイルが無い`,
          });
        }
      }
    }
    const ignored = table.ignore.filter((e) => e.repo === repo).map((e) => pathPattern(e.path));
    for (const e of table.ignore.filter((x) => x.repo === repo)) {
      if (matchFiles([e.path], src.files).length === 0) {
        problems.push({
          code: "path.missing",
          repo,
          path: e.path,
          message: "ignore のパスに当たるファイルが無い",
        });
      }
    }
    for (const f of src.files) {
      if (
        LOCK_SHAPED.test(f) &&
        !listed.some((re) => re.test(f)) &&
        !ignored.some((re) => re.test(f))
      ) {
        problems.push({
          code: "file.unlisted",
          repo,
          path: f,
          message: "版を書いた場所の形のファイルが、表のどの種類にも ignore にも無い",
        });
      }
    }
    const usesFiles = new Set(matchFiles(kind("actions-uses")?.files.get(repo) ?? [], src.files));
    const nodeFiles = new Set(matchFiles(kind("node-major")?.files.get(repo) ?? [], src.files));
    for (const f of src.files.filter((x) => /\.ya?ml$/.test(x))) {
      if (usesFiles.has(f) && nodeFiles.has(f)) continue;
      let lines: string[];
      try {
        lines = src.read(f).split(/\r?\n/);
      } catch {
        continue;
      }
      lines.forEach((line, i) => {
        const u = USES_LINE.exec(line);
        if (u && !usesFiles.has(f) && isExternalUses(unquote(u[1] as string))) {
          problems.push({
            code: "line.unlisted",
            repo,
            path: f,
            line: i + 1,
            message: "外の Action の uses が、actions-uses のパスの外にある",
          });
        }
        const n = NODE_LINE.exec(line);
        if (n && !nodeFiles.has(f) && !unquote(n[1] as string).startsWith("${{")) {
          problems.push({
            code: "line.unlisted",
            repo,
            path: f,
            line: i + 1,
            message: "node-version が、node-major のパスの外にある",
          });
        }
      });
    }
    const tools = kind("tool-defaults");
    const known = new Set(tools?.tools.map((t) => t.input) ?? []);
    for (const f of matchFiles(tools?.files.get(repo) ?? [], src.files)) {
      let action: unknown;
      try {
        action = parseYaml(src.read(f));
      } catch {
        continue;
      }
      const inputs = isObject(action) && isObject(action.inputs) ? action.inputs : {};
      for (const input of Object.keys(inputs)) {
        if (input.endsWith("-version") && !known.has(input)) {
          problems.push({
            code: "tool.unlisted",
            repo,
            path: f,
            message: `部品の入力 ${input} が tool-defaults の tools に無い`,
          });
        }
      }
    }
  }
  return problems;
}

// ---- CLI ----

function gitHead(root: string): string {
  return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
    stdio: ["ignore", "pipe", "pipe"],
  })
    .toString("utf8")
    .trim();
}

/** クローンのルートから、追跡中のファイルと作業ツリーの読み方を作る */
export function cloneSource(repo: string, root: string): RepoSource {
  let files: string[];
  let commit: string;
  try {
    files = listRepoFiles(repo, root);
    commit = gitHead(root);
  } catch (e) {
    throw new TableError(`${repo} のクローン（${root}）を読めません: ${(e as Error).message}`);
  }
  return { commit, files, read: (path) => readFileSync(join(root, path), "utf8") };
}

const USAGE = `使い方: watch-upstream [--root <core のパス>] [--repo <リポジトリ名>=<クローンのパス> ...] [--kind <種類> ...] [--check]

読む場所の表（${TABLE_FILE}）のとおりに、core と --repo で渡したクローンの追跡中のファイルから外のものの版を読み、
上流の最新の版と脆弱性の公表と比べ、表と渡したクローンを照らして、結果の JSON を標準出力に書く（例: --repo template-fe=../template-fe）。
--kind で読む種類を絞る（照らし合わせは絞らない）。--check は上流へ取りに行かずに、表と渡したクローンを照らすだけを行う。
GitHub の REST API には、環境変数 GITHUB_TOKEN があれば付ける。
終了コード: 0 = すべて取れて不一致が無い、1 = 取れなかったものか不一致がある、2 = 引数か表の誤り、クローンを読めない。`;

export interface MainDeps {
  get?: HttpGet;
  env?: Record<string, string | undefined>;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  /** クローンの読み方（試験で差し替える） */
  source?: (repo: string, root: string) => RepoSource;
}

export async function main(argv: string[], deps: MainDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(s));
  const err = deps.stderr ?? ((s: string) => process.stderr.write(s));
  let values: { root?: string; repo?: string[]; kind?: string[]; check?: boolean; help?: boolean };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: "string" },
        repo: { type: "string", multiple: true },
        kind: { type: "string", multiple: true },
        check: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (e) {
    err(`${(e as Error).message}\n\n${USAGE}\n`);
    return 2;
  }
  if (values.help) {
    out(`${USAGE}\n`);
    return 0;
  }
  const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  let table: Table;
  const repos = new Map<string, RepoSource>();
  try {
    let tableText: string;
    try {
      tableText = readFileSync(join(root, TABLE_FILE), "utf8");
    } catch (e) {
      throw new TableError(`${TABLE_FILE} を読めません: ${(e as Error).message}`);
    }
    table = parseTable(tableText);
    const unknown = (values.kind ?? []).filter((k) => !table.kinds.some((x) => x.id === k));
    if (unknown.length > 0) throw new TableError(`--kind の種類が表に無い: ${unknown.join("、")}`);
    let options: Map<string, string>;
    try {
      options = parseRepoOptions(values.repo ?? []);
    } catch (e) {
      throw new TableError((e as Error).message);
    }
    const source = deps.source ?? cloneSource;
    repos.set(CORE_REPO, source(CORE_REPO, root));
    for (const [repo, path] of options) repos.set(repo, source(repo, path));
  } catch (e) {
    if (e instanceof TableError) {
      err(`${e.message}\n`);
      return 2;
    }
    throw e;
  }

  if (values.check) {
    const problems = checkTable(table, repos);
    for (const p of problems) out(`${p.code}\t${locationLabel(p)}\t${p.message}\n`);
    const named = new Set(table.kinds.flatMap((k) => [...k.files.keys()]));
    const skipped = [...named].filter((r) => !repos.has(r)).sort();
    err(
      `種類 ${table.kinds.length} 件、照らしたリポジトリ ${repos.size} 件、不一致 ${problems.length} 件\n`,
    );
    if (skipped.length > 0)
      err(`照らさなかったリポジトリ（--repo で渡していない）: ${skipped.join("、")}\n`);
    return problems.length > 0 ? 1 : 0;
  }

  const env = deps.env ?? process.env;
  const up = new Upstream(deps.get ?? fetchGet, env.GITHUB_TOKEN);
  const result = await watch(table, repos, up, { kinds: values.kind as KindId[] | undefined });
  out(`${JSON.stringify(result, null, 2)}\n`);
  const count = (xs: { kind: string }[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x.kind, (m.get(x.kind) ?? 0) + 1);
    return [...m].map(([k, n]) => `${k} ${n}`).join("、") || "なし";
  };
  err(
    `新しい版 ${result.updates.length} 件（${count(result.updates)}）、脆弱性の公表 ${result.advisories.length} 件（${count(result.advisories)}）、取れなかったもの ${result.errors.length} 件（${count(result.errors)}）、表と実物の不一致 ${result.mismatches.length} 件、要求 ${up.requested.length} 回\n`,
  );
  if (result.skippedRepos.length > 0) {
    err(`読まなかったリポジトリ（--repo で渡していない）: ${result.skippedRepos.join("、")}\n`);
  }
  // workflow のログで読めるように、1 件を 1 行で出す（理由は行の途中に置き、行頭を workflow のコマンドにしない）
  for (const r of up.retried) {
    err(`認証なしでやり直した\t${r.url}\t${r.reason}\n`);
  }
  for (const e of result.errors) {
    err(
      `取れなかったもの\t${e.kind}\t${e.name}\t${e.reason}\t${e.locations.map(locationLabel).join(" ")}\n`,
    );
  }
  for (const m of result.mismatches) {
    err(`不一致\t${m.code}\t${locationLabel(m)}\t${m.message}\n`);
  }
  return result.errors.length > 0 || result.mismatches.length > 0 ? 1 : 0;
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

if (isEntryPoint()) process.exitCode = await main(process.argv.slice(2));
