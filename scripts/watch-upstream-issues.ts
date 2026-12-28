// 外の版と脆弱性の見張り（F5-8。L446、L484）の、検知の Issue を作るスクリプト: 見張りのスクリプト（watch-upstream.ts）の
// 結果の JSON だけを読み、形を確かめてから、脆弱性の公表・名前・版ごとの Issue と、まとめの Issue（新しい版の差と、見張れなかったものの件数）を
// ラベル「検知」で作り、前の実行のまとめを閉じる。上流へは取りに行かない。Node.js の標準の機能だけで動く（npm の依存を読み込まない）。
// 実行: node scripts/watch-upstream-issues.ts --result <結果の JSON> --repo <owner>/<repo> --run-url <workflow の実行の URL> --date <YYYY-MM-DD> [--dry-run]
// GitHub の REST API のトークンは、環境変数 GITHUB_TOKEN で渡す（--dry-run では無くてよい）。
// 終了コード: 0 = 書き込みがすべて成功し、見張れなかったものが無い、1 = GitHub の API の失敗、本文が長さの上限を超える、
//            見張れなかったもの（取れなかったもの、表と実物の不一致、読まなかったリポジトリ）がある（書き込みをすべて行ってから）、
//            2 = 引数か結果の JSON の誤り（何も書き込まない）。

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Advisory, Failure, Location, Mismatch, Result, Update } from "./watch-upstream.ts";

/** 検知の Issue のラベル（L417） */
export const LABEL = "検知";
/** まとめの Issue の題の始まり。後に実行の日付（UTC）を続ける */
export const SUMMARY_TITLE = "外の版の見張りのまとめ";
/** 脆弱性の Issue の題の始まり。後に公表の ID と <名前>@<版> を続ける（L484） */
export const ADVISORY_TITLE = "脆弱性の公表";
/** GitHub の Issue の本文の長さの上限（文字数）。超える本文は途中で切らずに、作らない */
export const BODY_MAX_CHARS = 65536;
const RESULT_SCHEMA_VERSION = 1;
const GITHUB_API = "https://api.github.com/";
/** Issue の一覧の次の頁の URL（Link のヘッダの rel="next"）の形 */
const NEXT_ISSUES_PAGE = /^https:\/\/api\.github\.com\/repositories\/[0-9]+\/issues\?/;
/** Issue の一覧の頁の上限（100 件ずつ）。超えたら失敗にする */
const MAX_PAGES = 1000;

// 値の形（本文に入る値は、Markdown の表と code span を壊す文字を含まない）
const REPO_NAME = /^[a-z0-9][a-z0-9.-]*$/;
const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{40}$/;
const KIND = /^[a-z0-9][a-z0-9-]*$/;
const ECOSYSTEMS = ["npm", "actions", "go"];
const GHSA_ID = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;
const MISMATCH_CODES = ["path.missing", "file.unlisted", "line.unlisted", "tool.unlisted"];
// biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を含む値を拒むため
const TEXT = /^[^\u0000-\u001f\u007f`|<>\\]{1,300}$/;
const URL_FORM = /^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._~%/@+:=?&,-]*)?$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** 引数か結果の JSON の誤り（終了コード 2。何も書き込まない） */
export class InputError extends Error {}

/** GitHub の REST API の失敗（終了コード 1） */
export class ApiError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// ---- 結果の JSON の形 ----

function array(v: unknown, where: string): unknown[] {
  if (!Array.isArray(v)) throw new InputError(`${where}: 配列にしてください`);
  return v;
}

function object(v: unknown, where: string): Record<string, unknown> {
  if (!isObject(v)) throw new InputError(`${where}: 対応にしてください`);
  return v;
}

function matching(v: unknown, re: RegExp, where: string): string {
  if (typeof v !== "string" || !re.test(v)) throw new InputError(`${where}: 形が違います`);
  return v;
}

function oneOf(v: unknown, values: string[], where: string): string {
  if (typeof v !== "string" || !values.includes(v)) {
    throw new InputError(`${where}: ${values.join("、")} のどれかにしてください`);
  }
  return v;
}

function str(v: unknown, where: string): string {
  if (typeof v !== "string") throw new InputError(`${where}: 文字列にしてください`);
  return v;
}

function line(v: unknown, where: string): number | undefined {
  if (v === undefined) return undefined;
  if (!Number.isInteger(v) || (v as number) < 1) {
    throw new InputError(`${where}: 1 以上の整数にしてください`);
  }
  return v as number;
}

function locations(v: unknown, where: string): Location[] {
  const list = array(v, where);
  if (list.length === 0) throw new InputError(`${where}: 1 つ以上にしてください`);
  return list.map((x, i) => {
    const at = `${where}[${i}]`;
    const o = object(x, at);
    const l: Location = {
      repo: matching(o.repo, REPO_NAME, `${at}.repo`),
      path: matching(o.path, TEXT, `${at}.path`),
    };
    const n = line(o.line, `${at}.line`);
    if (n !== undefined) l.line = n;
    return l;
  });
}

/** 結果の JSON（watch-upstream.md の「結果の形」）を読み、形を確かめる */
export function parseResult(source: string): Result {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new InputError("結果の JSON を JSON として読めません");
  }
  const r = object(data, "結果");
  if (r.schemaVersion !== RESULT_SCHEMA_VERSION) {
    throw new InputError(`結果: schemaVersion が ${RESULT_SCHEMA_VERSION} ではありません`);
  }
  const repos = array(r.repos, "repos").map((x, i) => {
    const o = object(x, `repos[${i}]`);
    return {
      name: matching(o.name, REPO_NAME, `repos[${i}].name`),
      commit: matching(o.commit, SHA, `repos[${i}].commit`),
    };
  });
  const skippedRepos = array(r.skippedRepos, "skippedRepos").map((x, i) =>
    matching(x, REPO_NAME, `skippedRepos[${i}]`),
  );
  const updates = array(r.updates, "updates").map((x, i): Update => {
    const at = `updates[${i}]`;
    const o = object(x, at);
    return {
      kind: matching(o.kind, KIND, `${at}.kind`) as Update["kind"],
      name: matching(o.name, TEXT, `${at}.name`),
      current: matching(o.current, TEXT, `${at}.current`),
      latest: matching(o.latest, TEXT, `${at}.latest`),
      url: matching(o.url, URL_FORM, `${at}.url`),
      locations: locations(o.locations, `${at}.locations`),
    };
  });
  const advisories = array(r.advisories, "advisories").map((x, i): Advisory => {
    const at = `advisories[${i}]`;
    const o = object(x, at);
    const id = matching(o.id, GHSA_ID, `${at}.id`);
    if (o.url !== `https://github.com/advisories/${id}`) {
      throw new InputError(`${at}.url: https://github.com/advisories/<id> にしてください`);
    }
    return {
      kind: matching(o.kind, KIND, `${at}.kind`) as Advisory["kind"],
      ecosystem: oneOf(o.ecosystem, ECOSYSTEMS, `${at}.ecosystem`) as Advisory["ecosystem"],
      id,
      name: matching(o.name, TEXT, `${at}.name`),
      version: matching(o.version, TEXT, `${at}.version`),
      url: o.url,
      locations: locations(o.locations, `${at}.locations`),
    };
  });
  // 取れなかったものと不一致は、まとめの Issue に件数だけを載せる（中身は本文に入れない）
  const errors = array(r.errors, "errors").map((x, i): Failure => {
    const at = `errors[${i}]`;
    const o = object(x, at);
    return {
      kind: matching(o.kind, KIND, `${at}.kind`) as Failure["kind"],
      name: str(o.name, `${at}.name`),
      reason: str(o.reason, `${at}.reason`),
      locations: locations(o.locations, `${at}.locations`),
    };
  });
  const mismatches = array(r.mismatches, "mismatches").map((x, i): Mismatch => {
    const at = `mismatches[${i}]`;
    const o = object(x, at);
    const m: Mismatch = {
      code: oneOf(o.code, MISMATCH_CODES, `${at}.code`) as Mismatch["code"],
      repo: matching(o.repo, REPO_NAME, `${at}.repo`),
      path: str(o.path, `${at}.path`),
      message: str(o.message, `${at}.message`),
    };
    const n = line(o.line, `${at}.line`);
    if (n !== undefined) m.line = n;
    return m;
  });
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    repos,
    skippedRepos,
    updates,
    advisories,
    errors,
    mismatches,
  };
}

// ---- 本文 ----

export interface RunInfo {
  /** workflow の実行の URL */
  runUrl: string;
  /** 実行の日付（UTC。YYYY-MM-DD） */
  date: string;
}

const code = (s: string) => `\`${s}\``;
const where = (ls: Location[]) =>
  ls.map((l) => code(`${l.repo}:${l.path}${l.line === undefined ? "" : `:${l.line}`}`)).join(" ");

/** 本文の文字数（GitHub の上限と比べる） */
export const bodyLength = (body: string) => [...body].length;

/** 見張れなかったものの件数（取れなかったもの、表と実物の不一致、workflow が渡さなかったリポジトリ） */
export function unwatched(result: Result): {
  total: number;
  errors: number;
  mismatches: number;
  skipped: number;
} {
  const errors = result.errors.length;
  const mismatches = result.mismatches.length;
  const skipped = result.skippedRepos.length;
  return { total: errors + mismatches + skipped, errors, mismatches, skipped };
}

export function summaryBody(result: Result, run: RunInfo): string {
  const u = unwatched(result);
  const lines = [
    `- workflow の実行: ${run.runUrl}`,
    `- 見張れなかったもの: ${u.total} 件（取れなかったもの ${u.errors} 件、表と実物の不一致 ${u.mismatches} 件、workflow が渡さなかったリポジトリ ${u.skipped} 件）`,
    "",
    "## 新しい版",
    "",
  ];
  if (result.updates.length === 0) lines.push("なし");
  else {
    lines.push(
      "| 種類 | 名前 | 今の版 | 新しい版 | 上流の URL | 版を書いた場所 |",
      "|---|---|---|---|---|---|",
    );
    for (const x of result.updates) {
      lines.push(
        `| ${code(x.kind)} | ${code(x.name)} | ${code(x.current)} | ${code(x.latest)} | ${x.url} | ${where(x.locations)} |`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

/** 1 つの公表・名前・版の本文。その名前と版が当たった種類ごとに 1 行ずつ並べる */
export function advisoryBody(id: string, items: Advisory[], run: RunInfo): string {
  const lines = [
    `- workflow の実行: ${run.runUrl}`,
    `- 公表の ID: ${code(id)}`,
    `- 上流の URL: https://github.com/advisories/${id}`,
    "",
    "| 種類 | 名前 | 今の版 | 版を書いた場所 |",
    "|---|---|---|---|",
  ];
  for (const x of items) {
    lines.push(
      `| ${code(x.kind)} | ${code(x.name)} | ${code(x.version)} | ${where(x.locations)} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

// ---- 作るものと閉じるもの ----

/** ラベル「検知」の付いた、既にある Issue */
export interface Issue {
  number: number;
  title: string;
  state: "open" | "closed";
}

export const isSummaryTitle = (title: string) => title.startsWith(SUMMARY_TITLE);

/** 脆弱性の Issue の題。重ねない決まりは、この題の全体で比べる（L484） */
export const advisoryTitle = (a: Pick<Advisory, "id" | "name" | "version">) =>
  `${ADVISORY_TITLE} ${a.id} ${a.name}@${a.version}`;

export interface Plan {
  /** 作る脆弱性の Issue（公表の ID、名前、版の順） */
  advisories: { id: string; title: string; body: string }[];
  /** 既に Issue があるので作らない脆弱性の Issue の題 */
  existing: string[];
  /** 作るまとめの Issue（差も見張れなかったものも 0 件なら null） */
  summary: { title: string; body: string } | null;
  /** 開いている、前の実行のまとめ */
  openSummaries: Issue[];
}

export function plan(result: Result, issues: Issue[], run: RunInfo): Plan {
  // 公表の ID・名前・版の組ごとにまとめる（公表の ID、名前、版の順）。同じ組の、種類の違う要素は、1 件の本文の行になる
  const sorted = [...result.advisories].sort(
    (a, b) =>
      a.id.localeCompare(b.id) ||
      a.name.localeCompare(b.name) ||
      a.version.localeCompare(b.version) ||
      a.kind.localeCompare(b.kind),
  );
  const groups = new Map<string, { id: string; items: Advisory[] }>();
  for (const a of sorted) {
    const title = advisoryTitle(a);
    const group = groups.get(title) ?? { id: a.id, items: [] };
    group.items.push(a);
    groups.set(title, group);
  }
  const titles = new Set(issues.map((i) => i.title));
  const advisories: Plan["advisories"] = [];
  const existing: string[] = [];
  for (const [title, { id, items }] of groups) {
    if (titles.has(title)) {
      existing.push(title);
      continue;
    }
    advisories.push({ id, title, body: advisoryBody(id, items, run) });
  }
  const summary =
    result.updates.length > 0 || unwatched(result).total > 0
      ? { title: `${SUMMARY_TITLE} ${run.date}`, body: summaryBody(result, run) }
      : null;
  const openSummaries = issues
    .filter((i) => i.state === "open" && isSummaryTitle(i.title))
    .sort((a, b) => a.number - b.number);
  return { advisories, existing, summary, openSummaries };
}

// ---- GitHub の REST API（差し替えられる 1 つの層） ----

export interface ApiResponse {
  status: number;
  body: string;
  /** Link のヘッダ */
  link: string | undefined;
}

/** GitHub の REST API への 1 回の要求。試験は見本の応答を返す関数に差し替える */
export type ApiRequest = (
  method: "GET" | "POST" | "PATCH",
  url: string,
  headers: Record<string, string>,
  body?: string,
) => Promise<ApiResponse>;

export const fetchRequest: ApiRequest = async (method, url, headers, body) => {
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(30_000) });
  return { status: res.status, body: await res.text(), link: res.headers.get("link") ?? undefined };
};

export class GitHub {
  readonly #request: ApiRequest;
  readonly #repo: string;
  readonly #token: string | undefined;

  constructor(request: ApiRequest, repo: string, token?: string) {
    this.#request = request;
    this.#repo = repo;
    this.#token = token && token.trim() !== "" ? token : undefined;
  }

  async #send(method: "GET" | "POST" | "PATCH", url: string, body?: unknown) {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ccsdd-watch-upstream-issues",
    };
    if (this.#token) headers.Authorization = `Bearer ${this.#token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: ApiResponse;
    try {
      res = await this.#request(
        method,
        url,
        headers,
        body === undefined ? undefined : JSON.stringify(body),
      );
    } catch (e) {
      throw new ApiError(`${method} ${url}: 要求が失敗した（${(e as Error).name}）`);
    }
    let data: unknown;
    try {
      data = res.body === "" ? undefined : JSON.parse(res.body);
    } catch {
      data = undefined;
    }
    return { status: res.status, data, link: res.link };
  }

  /** ラベル「検知」の Issue を、開いているものと閉じたもの、すべての頁まで読む（pull request を除く） */
  async listLabeled(): Promise<Issue[]> {
    const issues: Issue[] = [];
    let url: string | undefined =
      `${GITHUB_API}repos/${this.#repo}/issues?labels=${encodeURIComponent(LABEL)}&state=all&per_page=100`;
    for (let page = 0; url; page++) {
      if (page >= MAX_PAGES) throw new ApiError(`Issue の一覧の頁が ${MAX_PAGES} を超えた`);
      const r = await this.#send("GET", url);
      if (r.status !== 200 || !Array.isArray(r.data)) {
        throw new ApiError(`Issue の一覧を読めない（HTTP ${r.status}）`);
      }
      for (const x of r.data) {
        if (!isObject(x) || x.pull_request !== undefined) continue;
        if (
          !Number.isInteger(x.number) ||
          typeof x.title !== "string" ||
          (x.state !== "open" && x.state !== "closed")
        ) {
          throw new ApiError("Issue の一覧の形が違う");
        }
        issues.push({ number: x.number as number, title: x.title, state: x.state });
      }
      // 次の頁の URL は、リポジトリの番号の形（repositories/<番号>/issues?…）で返る。トークンを GitHub の REST API のほかへ送らない
      const next = /<([^>]+)>;\s*rel="next"/.exec(r.link ?? "")?.[1];
      if (
        next !== undefined &&
        !NEXT_ISSUES_PAGE.test(next) &&
        !next.startsWith(`${GITHUB_API}repos/${this.#repo}/issues?`)
      ) {
        throw new ApiError("Issue の一覧の次の頁の URL が形に合わない");
      }
      url = next;
    }
    return issues;
  }

  /** ラベル「検知」の Issue を作り、番号を返す */
  async create(title: string, body: string): Promise<number> {
    const r = await this.#send("POST", `${GITHUB_API}repos/${this.#repo}/issues`, {
      title,
      body,
      labels: [LABEL],
    });
    if (r.status !== 201 || !isObject(r.data) || !Number.isInteger(r.data.number)) {
      throw new ApiError(`Issue「${title}」を作れない（HTTP ${r.status}）`);
    }
    const labels = Array.isArray(r.data.labels) ? r.data.labels : [];
    if (!labels.some((l) => isObject(l) && l.name === LABEL)) {
      // ラベルの無い Issue は、次の実行で重ねない決まりの対象にならない
      throw new ApiError(`Issue #${r.data.number}「${title}」に、ラベル ${LABEL} が付かなかった`);
    }
    return r.data.number as number;
  }

  async close(number: number): Promise<void> {
    const r = await this.#send("PATCH", `${GITHUB_API}repos/${this.#repo}/issues/${number}`, {
      state: "closed",
    });
    if (r.status !== 200) throw new ApiError(`Issue #${number} を閉じられない（HTTP ${r.status}）`);
  }
}

// ---- 書き込み ----

export interface Outcome {
  created: number[];
  closed: number[];
  /** 失敗（GitHub の API の失敗、本文が長さの上限を超える） */
  failures: string[];
}

/**
 * 脆弱性の Issue を、まとめの Issue より先に作る。まとめを作ったら、前の実行のまとめ（今作ったものを除く）を閉じる。
 * まとめを作らない（差も見張れなかったものも 0 件）ときは、前の実行のまとめを閉じる。まとめを作れなかったときは、閉じない。
 * 1 つが失敗しても、ほかの書き込みは行う
 */
export async function apply(p: Plan, gh: GitHub): Promise<Outcome> {
  const out: Outcome = { created: [], closed: [], failures: [] };
  const tryCreate = async (title: string, body: string): Promise<number | undefined> => {
    if (bodyLength(body) > BODY_MAX_CHARS) {
      out.failures.push(
        `Issue「${title}」の本文が ${bodyLength(body)} 文字で、上限 ${BODY_MAX_CHARS} 文字を超えるため作らなかった`,
      );
      return undefined;
    }
    try {
      const n = await gh.create(title, body);
      out.created.push(n);
      return n;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      out.failures.push(e.message);
      return undefined;
    }
  };
  for (const a of p.advisories) await tryCreate(a.title, a.body);
  let keep: number | undefined;
  if (p.summary) {
    keep = await tryCreate(p.summary.title, p.summary.body);
    if (keep === undefined) return out;
  }
  for (const i of p.openSummaries) {
    if (i.number === keep) continue;
    try {
      await gh.close(i.number);
      out.closed.push(i.number);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      out.failures.push(e.message);
    }
  }
  return out;
}

// ---- CLI ----

const USAGE = `使い方: watch-upstream-issues --result <結果の JSON> --repo <owner>/<repo> --run-url <workflow の実行の URL> --date <YYYY-MM-DD> [--dry-run]

見張りのスクリプトの結果の JSON の形を確かめ、ラベル ${LABEL} の Issue の一覧を読んで、脆弱性の公表・名前・版ごとの Issue と、まとめの Issue を作り、
前の実行のまとめを閉じる。--dry-run は書き込まずに、作る Issue の題と本文と、閉じる Issue の番号を標準出力に書く（Issue の一覧は読む）。
トークンは環境変数 GITHUB_TOKEN（--dry-run では無くてよい）。
終了コード: 0 = 書き込みがすべて成功し、見張れなかったものが無い、1 = GitHub の API の失敗、本文が長さの上限を超える、
見張れなかったもの（取れなかったもの、表と実物の不一致、読まなかったリポジトリ）がある（書き込みをすべて行ってから）、2 = 引数か結果の JSON の誤り。`;

export interface MainDeps {
  request?: ApiRequest;
  env?: Record<string, string | undefined>;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  readFile?: (path: string) => string;
}

interface Args {
  result: string;
  repo: string;
  run: RunInfo;
  dryRun: boolean;
}

function parseCli(argv: string[]): Args | "help" {
  let values: {
    result?: string;
    repo?: string;
    "run-url"?: string;
    date?: string;
    "dry-run"?: boolean;
    help?: boolean;
  };
  try {
    values = parseArgs({
      args: argv,
      strict: true,
      options: {
        result: { type: "string" },
        repo: { type: "string" },
        "run-url": { type: "string" },
        date: { type: "string" },
        "dry-run": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (e) {
    throw new InputError((e as Error).message);
  }
  if (values.help) return "help";
  const { result, repo, date } = values;
  const runUrl = values["run-url"];
  if (!result || !repo || !runUrl || !date) {
    throw new InputError("--result、--repo、--run-url、--date が必要です");
  }
  if (!GITHUB_REPO.test(repo))
    throw new InputError(`--repo: <owner>/<repo> にしてください: ${repo}`);
  const escaped = repo.replace(/[.]/g, "\\.");
  if (
    !new RegExp(
      `^https://github\\.com/${escaped}/actions/runs/[1-9][0-9]*(?:/attempts/[1-9][0-9]*)?$`,
    ).test(runUrl)
  ) {
    throw new InputError(
      `--run-url: https://github.com/${repo}/actions/runs/<番号> にしてください: ${runUrl}`,
    );
  }
  if (
    !DATE.test(date) ||
    Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  ) {
    throw new InputError(`--date: YYYY-MM-DD（UTC の日付）にしてください: ${date}`);
  }
  return { result, repo, run: { runUrl, date }, dryRun: values["dry-run"] === true };
}

export async function main(argv: string[], deps: MainDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(s));
  const err = deps.stderr ?? ((s: string) => process.stderr.write(s));
  const env = deps.env ?? process.env;
  let args: Args;
  let result: Result;
  // 使い方は、引数の誤りのときだけ出す
  let usage = true;
  try {
    const parsed = parseCli(argv);
    if (parsed === "help") {
      out(`${USAGE}\n`);
      return 0;
    }
    args = parsed;
    usage = false;
    if (!args.dryRun && !env.GITHUB_TOKEN) {
      throw new InputError("環境変数 GITHUB_TOKEN が必要です（--dry-run のほか）");
    }
    let source: string;
    try {
      source = (deps.readFile ?? ((p: string) => readFileSync(p, "utf8")))(args.result);
    } catch (e) {
      throw new InputError(`結果の JSON を読めません: ${(e as Error).message}`);
    }
    result = parseResult(source);
  } catch (e) {
    if (e instanceof InputError) {
      err(usage ? `${e.message}\n\n${USAGE}\n` : `${e.message}\n`);
      return 2;
    }
    throw e;
  }

  const gh = new GitHub(deps.request ?? fetchRequest, args.repo, env.GITHUB_TOKEN);
  let issues: Issue[];
  try {
    issues = await gh.listLabeled();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    err(`${e.message}\n`);
    return 1;
  }
  const p = plan(result, issues, args.run);
  const u = unwatched(result);
  // workflow のログで、失敗の理由が読めるように、見張れなかったものの件数を 1 行で出す
  const reportUnwatched = () => {
    err(
      `見張れなかったもの ${u.total} 件（取れなかったもの ${u.errors} 件、表と実物の不一致 ${u.mismatches} 件、読まなかったリポジトリ ${u.skipped} 件）\n`,
    );
    if (u.skipped > 0) err(`読まなかったリポジトリ: ${result.skippedRepos.join("、")}\n`);
  };

  if (args.dryRun) {
    const tooLong: string[] = [];
    for (const x of [...p.advisories, ...(p.summary ? [p.summary] : [])]) {
      out(`=== 作る Issue: ${x.title}\n${x.body}\n`);
      if (bodyLength(x.body) > BODY_MAX_CHARS) tooLong.push(x.title);
    }
    for (const i of p.openSummaries) out(`=== 閉じる Issue: #${i.number}（${i.title}）\n`);
    err(
      `書き込まない指定: 作る脆弱性の Issue ${p.advisories.length} 件、既に Issue がある公表・名前・版 ${p.existing.length} 件、作るまとめ ${p.summary ? 1 : 0} 件、閉じるまとめ ${p.openSummaries.length} 件\n`,
    );
    for (const t of tooLong) err(`本文が上限 ${BODY_MAX_CHARS} 文字を超える: ${t}\n`);
    reportUnwatched();
    return tooLong.length > 0 || u.total > 0 ? 1 : 0;
  }

  const o = await apply(p, gh);
  err(
    `作った Issue ${o.created.length} 件（${o.created.map((n) => `#${n}`).join(" ") || "なし"}）、閉じた Issue ${o.closed.length} 件（${o.closed.map((n) => `#${n}`).join(" ") || "なし"}）、既に Issue がある公表・名前・版 ${p.existing.length} 件、失敗 ${o.failures.length} 件\n`,
  );
  for (const f of o.failures) err(`失敗\t${f}\n`);
  reportUnwatched();
  return o.failures.length > 0 || u.total > 0 ? 1 : 0;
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
