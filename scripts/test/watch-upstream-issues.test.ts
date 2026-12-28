// 検知の Issue を作るスクリプト（watch-upstream-issues.ts）。まとめの Issue の作り方と閉じ方、脆弱性の Issue の単位（公表・名前・版）と
// 重ねない決まり、本文とラベル、結果の JSON と引数の形、GitHub の API の失敗、本文の長さの上限、書き込まない指定。GitHub へは要求を送らない。

import { describe, expect, it } from "vitest";
import type { Advisory, Result, Update } from "../watch-upstream.ts";
import {
  type ApiRequest,
  BODY_MAX_CHARS,
  LABEL,
  main,
  parseResult,
} from "../watch-upstream-issues.ts";

const REPO = "k3-ccsdd-ecosystem/core";
const API = `https://api.github.com/repos/${REPO}/issues`;
/** Issue の一覧の次の頁の URL の、? の前。GitHub は、リポジトリの番号の形で返す */
const NEXT_PAGE = "https://api.github.com/repositories/1450859757/issues";
const RUN_URL = `https://github.com/${REPO}/actions/runs/123456`;
const DATE = "2026-12-28";
const ID_A = "GHSA-vh95-rmgr-6w4m";
const ID_B = "GHSA-xvch-5gv4-984h";
/** 脆弱性の Issue の題（公表の ID、名前、版） */
const advTitle = (id: string, name: string, version: string) =>
  `脆弱性の公表 ${id} ${name}@${version}`;

interface StoredIssue {
  number: number;
  title: string;
  state: "open" | "closed";
  labels: string[];
  pullRequest?: boolean;
}

interface Call {
  method: string;
  url: string;
  body?: Record<string, unknown>;
}

/** 見本の GitHub。ラベル「検知」の一覧を 2 件ずつの頁で返し、Issue の作成と閉じることを覚える */
function fakeGitHub(
  initial: StoredIssue[] = [],
  opts: {
    failList?: boolean;
    failCreate?: (title: string) => boolean;
    failClose?: boolean;
    dropLabel?: boolean;
    /** 次の頁の URL の作り方。既定は、GitHub の実物と同じ repositories/<番号>/issues?… の形 */
    nextUrl?: (query: URLSearchParams) => string;
  } = {},
) {
  const issues = initial.map((i) => ({ ...i, labels: [...i.labels] }));
  const calls: Call[] = [];
  const request: ApiRequest = async (method, url, _headers, body) => {
    const parsed = body === undefined ? undefined : (JSON.parse(body) as Record<string, unknown>);
    calls.push({ method, url, ...(parsed ? { body: parsed } : {}) });
    if (method === "GET") {
      if (opts.failList) return { status: 500, body: "", link: undefined };
      const u = new URL(url);
      expect(u.searchParams.get("labels")).toBe(LABEL);
      expect(u.searchParams.get("state")).toBe("all");
      const page = Number(u.searchParams.get("page") ?? "1");
      const all = issues.filter((i) => i.labels.includes(LABEL));
      const items = all.slice((page - 1) * 2, page * 2).map((i) => ({
        number: i.number,
        title: i.title,
        state: i.state,
        labels: i.labels.map((name) => ({ name })),
        ...(i.pullRequest ? { pull_request: {} } : {}),
      }));
      u.searchParams.set("page", String(page + 1));
      u.searchParams.set("after", `cursor${page}`);
      const nextUrl = opts.nextUrl ?? ((q) => `${NEXT_PAGE}?${q.toString()}`);
      const link = page * 2 < all.length ? `<${nextUrl(u.searchParams)}>; rel="next"` : undefined;
      return { status: 200, body: JSON.stringify(items), link };
    }
    if (method === "POST" && url === API) {
      const title = String(parsed?.title);
      if (opts.failCreate?.(title)) return { status: 502, body: "", link: undefined };
      const number = Math.max(0, ...issues.map((i) => i.number)) + 1;
      const labels = opts.dropLabel ? [] : (parsed?.labels as string[]);
      issues.push({ number, title, state: "open", labels });
      return {
        status: 201,
        body: JSON.stringify({ number, labels: labels.map((name) => ({ name })) }),
        link: undefined,
      };
    }
    const m = /\/issues\/([0-9]+)$/.exec(url);
    if (method === "PATCH" && m) {
      if (opts.failClose) return { status: 500, body: "", link: undefined };
      const issue = issues.find((i) => i.number === Number(m[1]));
      if (!issue) return { status: 404, body: "", link: undefined };
      issue.state = "closed";
      return { status: 200, body: JSON.stringify({ number: issue.number }), link: undefined };
    }
    return { status: 404, body: "", link: undefined };
  };
  return { request, calls, issues };
}

const UPDATE: Update = {
  kind: "npm-lock",
  name: "yaml",
  current: "2.9.1",
  latest: "2.10.0",
  url: "https://www.npmjs.com/package/yaml/v/2.10.0",
  locations: [{ repo: "core", path: "package-lock.json" }],
};

function advisory(id: string, name: string, version: string, repo = "core"): Advisory {
  return {
    kind: "npm-lock",
    ecosystem: "npm",
    id,
    name,
    version,
    url: `https://github.com/advisories/${id}`,
    locations: [{ repo, path: "package-lock.json" }],
  };
}

function result(over: Partial<Result> = {}): Result {
  return {
    schemaVersion: 1,
    repos: [{ name: "core", commit: "a".repeat(40) }],
    skippedRepos: [],
    updates: [],
    advisories: [],
    errors: [],
    mismatches: [],
    ...over,
  };
}

const summary = (number: number, state: "open" | "closed" = "open"): StoredIssue => ({
  number,
  title: `外の版の見張りのまとめ 2026-12-21`,
  state,
  labels: [LABEL],
});

async function run(
  res: unknown,
  gh: ReturnType<typeof fakeGitHub>,
  extra: string[] = [],
  env: Record<string, string | undefined> = { GITHUB_TOKEN: "t" },
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    ["--result", "result.json", "--repo", REPO, "--run-url", RUN_URL, "--date", DATE, ...extra],
    {
      request: gh.request,
      env,
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
      readFile: () => (typeof res === "string" ? res : JSON.stringify(res)),
    },
  );
  return { code, out: out.join(""), err: err.join("") };
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

describe("まとめの Issue", () => {
  it("差が 1 件以上で、前のまとめが無ければ、まとめを 1 件作る", async () => {
    const gh = fakeGitHub();
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(0);
    expect(writes(gh.calls)).toEqual([
      {
        method: "POST",
        url: API,
        body: expect.objectContaining({
          title: `外の版の見張りのまとめ ${DATE}`,
          labels: [LABEL],
        }),
      },
    ]);
  });

  it("差が 1 件以上で、開いている前のまとめがあれば、新しいまとめを作ってから、前のまとめを閉じる", async () => {
    const gh = fakeGitHub([summary(5), summary(3, "closed")]);
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(0);
    expect(writes(gh.calls).map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${API}`,
      `PATCH ${API}/5`,
    ]);
    expect(gh.calls.find((c) => c.method === "PATCH")?.body).toEqual({ state: "closed" });
    expect(gh.issues.filter((i) => i.state === "open").map((i) => i.number)).toEqual([6]);
  });

  it("差が 0 件、見張れなかったものが 0 件で、開いている前のまとめがあれば、作らずに閉じる", async () => {
    const gh = fakeGitHub([summary(5)]);
    const r = await run(result(), gh);
    expect(r.code).toBe(0);
    expect(writes(gh.calls).map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH ${API}/5`]);
  });

  it("差が 0 件で、見張れなかったものがあれば、件数と実行の URL を載せたまとめを作る", async () => {
    const gh = fakeGitHub();
    const r = await run(
      result({
        errors: [
          {
            kind: "node-major",
            name: "Node.js",
            reason: "HTTP 503",
            locations: [{ repo: "core", path: ".github/workflows/ci.yml", line: 25 }],
          },
        ],
        mismatches: [
          { code: "file.unlisted", repo: "template-be", path: "go.mod", message: "表に無い" },
        ],
      }),
      gh,
    );
    expect(r.code).toBe(1);
    const body = String(writes(gh.calls)[0]?.body?.body);
    expect(body).toContain(RUN_URL);
    expect(body).toContain(
      "見張れなかったもの: 2 件（取れなかったもの 1 件、表と実物の不一致 1 件、workflow が渡さなかったリポジトリ 0 件）",
    );
    // 取れなかったものと不一致の中身は、本文に入れない
    expect(body).not.toContain("HTTP 503");
    expect(body).not.toContain("go.mod");
  });

  it.each([
    [
      "取れなかったもの",
      {
        errors: [
          {
            kind: "node-major",
            name: "Node.js",
            reason: "HTTP 503",
            locations: [{ repo: "core", path: ".github/workflows/ci.yml", line: 25 }],
          },
        ],
      },
      "見張れなかったもの 1 件（取れなかったもの 1 件、表と実物の不一致 0 件、読まなかったリポジトリ 0 件）",
    ],
    [
      "表と実物の不一致",
      {
        mismatches: [
          { code: "file.unlisted", repo: "template-be", path: "go.mod", message: "表に無い" },
        ],
      },
      "見張れなかったもの 1 件（取れなかったもの 0 件、表と実物の不一致 1 件、読まなかったリポジトリ 0 件）",
    ],
  ] as [string, Partial<Result>, string][])(
    "%sが 1 件以上なら、まとめを作り、ほかの書き込みも行ってから、終了コード 1",
    async (_, over, line) => {
      const gh = fakeGitHub([summary(2)]);
      const r = await run(
        result({ ...over, advisories: [advisory(ID_A, "minimist", "1.2.5")] }),
        gh,
      );
      expect(r.code).toBe(1);
      expect(writes(gh.calls).map((c) => `${c.method} ${String(c.body?.title ?? c.url)}`)).toEqual([
        `POST ${advTitle(ID_A, "minimist", "1.2.5")}`,
        `POST 外の版の見張りのまとめ ${DATE}`,
        `PATCH ${API}/2`,
      ]);
      expect(r.err).toContain(line);
    },
  );

  it("読まなかったリポジトリは見張れなかったものの件数に入り、まとめを作り、ほかの書き込みも行ってから、終了コード 1", async () => {
    const gh = fakeGitHub([summary(2)]);
    const r = await run(
      result({
        skippedRepos: ["template-infra"],
        advisories: [advisory(ID_A, "minimist", "1.2.5")],
      }),
      gh,
    );
    expect(r.code).toBe(1);
    expect(writes(gh.calls).map((c) => `${c.method} ${String(c.body?.title ?? c.url)}`)).toEqual([
      `POST ${advTitle(ID_A, "minimist", "1.2.5")}`,
      `POST 外の版の見張りのまとめ ${DATE}`,
      `PATCH ${API}/2`,
    ]);
    expect(String(writes(gh.calls)[1]?.body?.body)).toContain(
      "見張れなかったもの: 1 件（取れなかったもの 0 件、表と実物の不一致 0 件、workflow が渡さなかったリポジトリ 1 件）",
    );
    expect(r.err).toContain("読まなかったリポジトリ: template-infra");
    expect(r.err).toContain(
      "見張れなかったもの 1 件（取れなかったもの 0 件、表と実物の不一致 0 件、読まなかったリポジトリ 1 件）",
    );
  });

  it("前の実行のまとめを閉じる時に、今作ったまとめと、題が「脆弱性の公表」で始まる Issue を閉じない", async () => {
    const gh = fakeGitHub([
      summary(1),
      { number: 2, title: advTitle(ID_B, "yaml", "2.0.0"), state: "open", labels: [LABEL] },
      { number: 3, title: "外の版の見張りのまとめ 2026-12-14", state: "open", labels: [LABEL] },
      // ラベル「検知」の無いものは一覧に出ない
      { number: 4, title: "外の版の見張りのまとめ 2026-12-07", state: "open", labels: [] },
    ]);
    const open = () => gh.issues.filter((i) => i.state === "open").map((i) => i.number);
    // 1 回目は 5 を作り、1 と 3 を閉じる
    expect((await run(result({ updates: [UPDATE] }), gh)).code).toBe(0);
    expect(open()).toEqual([2, 4, 5]);
    // 2 回目は 6 を作り、1 回目に作った 5 を閉じる。2 は脆弱性の Issue、4 はラベルの無い Issue
    expect((await run(result({ updates: [UPDATE] }), gh)).code).toBe(0);
    expect(open()).toEqual([2, 4, 6]);
  });
});

describe("脆弱性の Issue", () => {
  it("公表・名前・版が 1 組で、ラベル「検知」の同じ題の Issue が無ければ 1 件作り、まとめより先に作る", async () => {
    const gh = fakeGitHub();
    const r = await run(
      result({ updates: [UPDATE], advisories: [advisory(ID_A, "minimist", "1.2.5")] }),
      gh,
    );
    expect(r.code).toBe(0);
    expect(writes(gh.calls).map((c) => c.body?.title)).toEqual([
      `脆弱性の公表 ${ID_A} minimist@1.2.5`,
      `外の版の見張りのまとめ ${DATE}`,
    ]);
  });

  it("名前が @ で始まるパッケージも、題は <名前>@<版>", async () => {
    const gh = fakeGitHub();
    await run(result({ advisories: [advisory(ID_A, "@scope/name", "1.0.0")] }), gh);
    expect(writes(gh.calls).map((c) => c.body?.title)).toEqual([
      `脆弱性の公表 ${ID_A} @scope/name@1.0.0`,
    ]);
  });

  it.each([
    ["open", "open"],
    ["closed", "closed"],
  ] as const)("ラベル「検知」の同じ題の Issue が %s なら作らない", async (_, state) => {
    const gh = fakeGitHub([
      { number: 7, title: advTitle(ID_A, "minimist", "1.2.5"), state, labels: [LABEL, "見送り"] },
    ]);
    const r = await run(result({ advisories: [advisory(ID_A, "minimist", "1.2.5")] }), gh);
    expect(r.code).toBe(0);
    expect(writes(gh.calls)).toEqual([]);
  });

  it("ラベル「検知」の無い Issue と、pull request の題は数えない", async () => {
    const gh = fakeGitHub([
      {
        number: 7,
        title: advTitle(ID_A, "minimist", "1.2.5"),
        state: "open",
        labels: ["backlog"],
      },
      {
        number: 8,
        title: advTitle(ID_A, "minimist", "1.2.5"),
        state: "open",
        labels: [LABEL],
        pullRequest: true,
      },
    ]);
    await run(result({ advisories: [advisory(ID_A, "minimist", "1.2.5")] }), gh);
    expect(writes(gh.calls).map((c) => c.body?.title)).toEqual([
      advTitle(ID_A, "minimist", "1.2.5"),
    ]);
  });

  it("題は全体で比べる（同じ公表の ID を含む、全体の違う題は数えない）", async () => {
    const t = advTitle(ID_A, "minimist", "1.2.5");
    const gh = fakeGitHub(
      [`${t}0`, `${t} の見送り`, `x${t}`, advTitle(ID_A, "minimist", "1.2")].map(
        (title, i): StoredIssue => ({
          number: i + 1,
          title,
          state: "open",
          labels: [LABEL],
        }),
      ),
    );
    await run(result({ advisories: [advisory(ID_A, "minimist", "1.2.5")] }), gh);
    expect(writes(gh.calls).map((c) => c.body?.title)).toEqual([
      advTitle(ID_A, "minimist", "1.2.5"),
    ]);
  });

  it("1 つの公表が、2 つの名前か版に当たれば、名前と版ごとに 1 件ずつ、公表の ID、名前、版の順に作る", async () => {
    const gh = fakeGitHub();
    await run(
      result({
        advisories: [
          advisory(ID_B, "yaml", "2.0.0"),
          advisory(ID_A, "optimist", "0.6.1"),
          advisory(ID_A, "minimist", "1.2.5"),
          advisory(ID_A, "minimist", "0.0.8", "template-fe"),
        ],
      }),
      gh,
    );
    const created = writes(gh.calls);
    expect(created.map((c) => c.body?.title)).toEqual([
      advTitle(ID_A, "minimist", "0.0.8"),
      advTitle(ID_A, "minimist", "1.2.5"),
      advTitle(ID_A, "optimist", "0.6.1"),
      advTitle(ID_B, "yaml", "2.0.0"),
    ]);
    // 表の行は、その名前と版の行だけ
    const rows = created.map((c) =>
      String(c.body?.body)
        .split("\n")
        .filter((l) => l.startsWith("| `")),
    );
    expect(rows).toEqual([
      ["| `npm-lock` | `minimist` | `0.0.8` | `template-fe:package-lock.json` |"],
      ["| `npm-lock` | `minimist` | `1.2.5` | `core:package-lock.json` |"],
      ["| `npm-lock` | `optimist` | `0.6.1` | `core:package-lock.json` |"],
      ["| `npm-lock` | `yaml` | `2.0.0` | `core:package-lock.json` |"],
    ]);
    for (const c of created) expect(String(c.body?.body)).toContain("- 公表の ID: `");
  });

  it("同じ公表・名前・版の Issue が既にあれば作らず、同じ公表の、別の名前か版の Issue は作る", async () => {
    const gh = fakeGitHub([
      { number: 7, title: advTitle(ID_A, "minimist", "1.2.5"), state: "closed", labels: [LABEL] },
    ]);
    const r = await run(
      result({
        advisories: [
          advisory(ID_A, "minimist", "1.2.5"),
          advisory(ID_A, "minimist", "1.2.6"),
          advisory(ID_A, "optimist", "0.6.1"),
        ],
      }),
      gh,
      ["--dry-run"],
      {},
    );
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(`=== 作る Issue: ${advTitle(ID_A, "minimist", "1.2.5")}\n`);
    expect(r.out).toContain(`=== 作る Issue: ${advTitle(ID_A, "minimist", "1.2.6")}\n`);
    expect(r.out).toContain(`=== 作る Issue: ${advTitle(ID_A, "optimist", "0.6.1")}\n`);
    expect(r.err).toContain("作る脆弱性の Issue 2 件、既に Issue がある公表・名前・版 1 件");

    const gh2 = fakeGitHub([
      { number: 7, title: advTitle(ID_A, "minimist", "1.2.5"), state: "open", labels: [LABEL] },
    ]);
    await run(
      result({
        advisories: [advisory(ID_A, "minimist", "1.2.5"), advisory(ID_A, "minimist", "1.2.6")],
      }),
      gh2,
    );
    expect(writes(gh2.calls).map((c) => c.body?.title)).toEqual([
      advTitle(ID_A, "minimist", "1.2.6"),
    ]);
  });

  it("前の形の題（公表の ID だけ）の Issue があっても、名前と版ごとの Issue を作り、前の形の Issue は閉じない", async () => {
    const gh = fakeGitHub([
      { number: 7, title: `脆弱性の公表 ${ID_A}`, state: "open", labels: [LABEL] },
    ]);
    const r = await run(
      result({
        advisories: [advisory(ID_A, "minimist", "1.2.5"), advisory(ID_A, "minimist", "1.2.6")],
      }),
      gh,
    );
    expect(r.code).toBe(0);
    expect(writes(gh.calls).map((c) => `${c.method} ${String(c.body?.title ?? c.url)}`)).toEqual([
      `POST ${advTitle(ID_A, "minimist", "1.2.5")}`,
      `POST ${advTitle(ID_A, "minimist", "1.2.6")}`,
    ]);
    expect(gh.issues.find((i) => i.number === 7)?.state).toBe("open");
  });

  it("同じ公表・名前・版が、2 つの種類に当たれば、1 件の本文に、種類ごとの行が 2 行並ぶ", async () => {
    const NAME_GO = "github.com/terraform-linters/tflint-ruleset-aws";
    const gh = fakeGitHub();
    await run(
      result({
        advisories: [
          {
            ...advisory(ID_A, NAME_GO, "0.30.0"),
            kind: "tool-defaults",
            ecosystem: "go",
            locations: [{ repo: "actions", path: "tflint-check/action.yml", line: 12 }],
          },
          {
            ...advisory(ID_A, NAME_GO, "0.30.0"),
            kind: "tflint-plugin",
            ecosystem: "go",
            locations: [{ repo: "template-infra", path: ".tflint.hcl", line: 3 }],
          },
        ],
      }),
      gh,
    );
    const created = writes(gh.calls);
    expect(created.map((c) => c.body?.title)).toEqual([advTitle(ID_A, NAME_GO, "0.30.0")]);
    const rows = String(created[0]?.body?.body)
      .split("\n")
      .filter((l) => l.startsWith("| `"));
    expect(rows).toEqual([
      `| \`tflint-plugin\` | \`${NAME_GO}\` | \`0.30.0\` | \`template-infra:.tflint.hcl:3\` |`,
      `| \`tool-defaults\` | \`${NAME_GO}\` | \`0.30.0\` | \`actions:tflint-check/action.yml:12\` |`,
    ]);
  });

  it("同じ結果の JSON で何度実行しても、脆弱性の Issue は増えず、開いているまとめは 1 件", async () => {
    const gh = fakeGitHub();
    const res = result({
      updates: [UPDATE],
      advisories: [advisory(ID_A, "minimist", "1.2.5"), advisory(ID_A, "minimist", "1.2.6")],
    });
    for (let i = 0; i < 3; i++) expect((await run(res, gh)).code).toBe(0);
    expect(gh.issues.filter((i) => i.title.startsWith("脆弱性の公表")).map((i) => i.title)).toEqual(
      [advTitle(ID_A, "minimist", "1.2.5"), advTitle(ID_A, "minimist", "1.2.6")],
    );
    expect(
      gh.issues.filter((i) => i.state === "open" && i.title.startsWith("外の版の見張りのまとめ")),
    ).toHaveLength(1);
  });
});

describe("本文とラベル", () => {
  it("ラベルは「検知」だけで、本文は、結果の決まった欄、版を書いた場所、実行の URL と件数だけ", async () => {
    const gh = fakeGitHub();
    await run(
      result({
        updates: [
          {
            ...UPDATE,
            locations: [
              { repo: "core", path: "package-lock.json" },
              { repo: "template-fe", path: ".github/workflows/ci.yml", line: 20 },
            ],
          },
        ],
        advisories: [advisory(ID_A, "@scope/pkg", "1.2.5")],
      }),
      gh,
    );
    const [adv, sum] = writes(gh.calls);
    expect(adv?.body?.labels).toEqual([LABEL]);
    expect(sum?.body?.labels).toEqual([LABEL]);
    expect(adv?.body?.body).toBe(
      [
        `- workflow の実行: ${RUN_URL}`,
        `- 公表の ID: \`${ID_A}\``,
        `- 上流の URL: https://github.com/advisories/${ID_A}`,
        "",
        "| 種類 | 名前 | 今の版 | 版を書いた場所 |",
        "|---|---|---|---|",
        "| `npm-lock` | `@scope/pkg` | `1.2.5` | `core:package-lock.json` |",
        "",
      ].join("\n"),
    );
    expect(sum?.body?.body).toBe(
      [
        `- workflow の実行: ${RUN_URL}`,
        "- 見張れなかったもの: 0 件（取れなかったもの 0 件、表と実物の不一致 0 件、workflow が渡さなかったリポジトリ 0 件）",
        "",
        "## 新しい版",
        "",
        "| 種類 | 名前 | 今の版 | 新しい版 | 上流の URL | 版を書いた場所 |",
        "|---|---|---|---|---|---|",
        "| `npm-lock` | `yaml` | `2.9.1` | `2.10.0` | https://www.npmjs.com/package/yaml/v/2.10.0 | `core:package-lock.json` `template-fe:.github/workflows/ci.yml:20` |",
        "",
      ].join("\n"),
    );
    expect(String(adv?.body?.body)).not.toMatch(/ください/);
  });

  it("本文が、Issue の本文の長さの上限を超えるなら作らずに、ほかを作ってから終了コード 1。前のまとめは閉じない", async () => {
    const gh = fakeGitHub([summary(4)]);
    const many: Update[] = Array.from({ length: 700 }, (_, i) => ({
      ...UPDATE,
      name: `package-${String(i).padStart(4, "0")}-${"x".repeat(40)}`,
    }));
    const r = await run(
      result({ updates: many, advisories: [advisory(ID_A, "minimist", "1.2.5")] }),
      gh,
    );
    expect(r.code).toBe(1);
    expect(writes(gh.calls).map((c) => c.body?.title)).toEqual([
      advTitle(ID_A, "minimist", "1.2.5"),
    ]);
    expect(r.err).toContain(`上限 ${BODY_MAX_CHARS} 文字を超えるため作らなかった`);
    expect(gh.issues.find((i) => i.number === 4)?.state).toBe("open");
  });

  it("作った Issue にラベル「検知」が付かなければ、失敗", async () => {
    const gh = fakeGitHub([], { dropLabel: true });
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`ラベル ${LABEL} が付かなかった`);
  });
});

describe("Issue の一覧", () => {
  it("ラベル「検知」の Issue を、開いているものと閉じたもの、すべての頁まで読む", async () => {
    const stored: StoredIssue[] = Array.from({ length: 5 }, (_, i) => ({
      number: i + 1,
      title: `題 ${i + 1}`,
      state: i % 2 === 0 ? "open" : "closed",
      labels: [LABEL],
    }));
    stored.push({
      number: 6,
      title: advTitle(ID_A, "minimist", "1.2.5"),
      state: "closed",
      labels: [LABEL],
    });
    const gh = fakeGitHub(stored);
    await run(result({ advisories: [advisory(ID_A, "minimist", "1.2.5")] }), gh);
    const gets = gh.calls.filter((c) => c.method === "GET").map((c) => c.url);
    expect(gets).toHaveLength(3);
    // 2 頁目からは、Link のヘッダの次の頁の URL（repositories/<番号>/issues?…）を読む
    expect(gets.slice(1).every((u) => u.startsWith(`${NEXT_PAGE}?`))).toBe(true);
    expect(writes(gh.calls)).toEqual([]);
  });

  it("次の頁の URL が repos/<owner>/<repo>/issues?… の形でも読む", async () => {
    const stored: StoredIssue[] = Array.from({ length: 3 }, (_, i) => ({
      number: i + 1,
      title: `題 ${i + 1}`,
      state: "open",
      labels: [LABEL],
    }));
    const gh = fakeGitHub(stored, { nextUrl: (q) => `${API}?${q.toString()}` });
    const r = await run(result(), gh);
    expect(r.code).toBe(0);
    expect(gh.calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });

  it.each([
    ["ほかのホスト", (q: URLSearchParams) => `https://example.com/repositories/1/issues?${q}`],
    ["http", (q: URLSearchParams) => `http://api.github.com/repositories/1/issues?${q}`],
    ["ほかのパス", (q: URLSearchParams) => `https://api.github.com/repositories/1/pulls?${q}`],
    [
      "番号でないリポジトリ",
      (q: URLSearchParams) => `https://api.github.com/repositories/x/issues?${q}`,
    ],
    [
      "ほかのリポジトリの repos の形",
      (q: URLSearchParams) => `https://api.github.com/repos/other/core/issues?${q}`,
    ],
  ])("次の頁の URL が%sなら、次の頁を読まず、何も書き込まずに終了コード 1", async (_, nextUrl) => {
    const stored: StoredIssue[] = Array.from({ length: 3 }, (_, i) => ({
      number: i + 1,
      title: `外の版の見張りのまとめ 2026-12-0${i + 1}`,
      state: "open",
      labels: [LABEL],
    }));
    const gh = fakeGitHub(stored, { nextUrl });
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Issue の一覧の次の頁の URL が形に合わない");
    expect(gh.calls).toHaveLength(1);
  });
});

describe("GitHub の API の失敗", () => {
  it("Issue の一覧を読めなければ、何も書き込まずに終了コード 1", async () => {
    const gh = fakeGitHub([summary(1)], { failList: true });
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(1);
    expect(writes(gh.calls)).toEqual([]);
  });

  it("脆弱性の Issue を作れなくても、ほかを作ってから終了コード 1", async () => {
    const gh = fakeGitHub([summary(1)], { failCreate: (t) => t.startsWith("脆弱性の公表") });
    const r = await run(
      result({ updates: [UPDATE], advisories: [advisory(ID_A, "minimist", "1.2.5")] }),
      gh,
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain("を作れない（HTTP 502）");
    expect(gh.issues.filter((i) => i.state === "open").map((i) => i.title)).toEqual([
      `外の版の見張りのまとめ ${DATE}`,
    ]);
  });

  it("まとめを作れなければ、前の実行のまとめを閉じずに終了コード 1", async () => {
    const gh = fakeGitHub([summary(1)], { failCreate: () => true });
    const r = await run(result({ updates: [UPDATE] }), gh);
    expect(r.code).toBe(1);
    expect(writes(gh.calls).map((c) => c.method)).toEqual(["POST"]);
    expect(gh.issues[0]?.state).toBe("open");
  });

  it("前のまとめを閉じられなければ、終了コード 1", async () => {
    const gh = fakeGitHub([summary(1)], { failClose: true });
    const r = await run(result(), gh);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Issue #1 を閉じられない（HTTP 500）");
  });
});

describe("結果の JSON と引数の形", () => {
  const bad: [string, unknown][] = [
    ["JSON でない", "{"],
    ["schemaVersion が違う", { ...result(), schemaVersion: 2 }],
    ["欄が無い", { ...result(), advisories: undefined }],
    [
      "URL が https:// で始まらない",
      result({ updates: [{ ...UPDATE, url: "http://example.com/" }] }),
    ],
    [
      "公表の ID の形が違う",
      result({
        advisories: [{ ...advisory(ID_A, "minimist", "1.2.5"), id: "GHSA-0000-0000-0000" }],
      }),
    ],
    [
      "公表の URL が ID と合わない",
      result({
        advisories: [
          { ...advisory(ID_A, "minimist", "1.2.5"), url: `https://github.com/advisories/${ID_B}` },
        ],
      }),
    ],
    ["名前に code span を壊す文字がある", result({ updates: [{ ...UPDATE, name: "a`b" }] })],
    ["名前に改行がある", result({ updates: [{ ...UPDATE, name: "a\nb" }] })],
    ["版を書いた場所が無い", result({ updates: [{ ...UPDATE, locations: [] }] })],
    [
      "行が整数でない",
      result({ updates: [{ ...UPDATE, locations: [{ repo: "core", path: "a", line: 1.5 }] }] }),
    ],
    ["読まなかったリポジトリの名前の形が違う", result({ skippedRepos: ["Template Infra"] })],
    [
      "不一致のコードが知らないもの",
      result({
        mismatches: [{ code: "x" as "path.missing", repo: "core", path: "a", message: "m" }],
      }),
    ],
  ];
  it.each(bad)("%s → 何も書き込まずに終了コード 2", async (_, res) => {
    const gh = fakeGitHub([summary(1)]);
    const r = await run(res, gh);
    expect(r.code).toBe(2);
    expect(gh.calls).toEqual([]);
  });

  it.each([
    ["実行の URL の形が違う", ["--run-url", "https://example.com/actions/runs/1"]],
    [
      "実行の URL のリポジトリが違う",
      ["--run-url", "https://github.com/other/core/actions/runs/1"],
    ],
    ["日付の形が違う", ["--date", "2026-13-01"]],
    ["リポジトリの形が違う", ["--repo", "core"]],
  ])("%s → 終了コード 2", async (_, args) => {
    const gh = fakeGitHub();
    const out: string[] = [];
    const base: Record<string, string> = {
      "--result": "r.json",
      "--repo": REPO,
      "--run-url": RUN_URL,
      "--date": DATE,
    };
    base[args[0] as string] = args[1] as string;
    const code = await main(Object.entries(base).flat(), {
      request: gh.request,
      env: { GITHUB_TOKEN: "t" },
      stdout: () => {},
      stderr: (s) => out.push(s),
      readFile: () => JSON.stringify(result()),
    });
    expect(code).toBe(2);
    expect(gh.calls).toEqual([]);
  });

  it("トークンが無ければ（書き込まない指定のほか）終了コード 2", async () => {
    const gh = fakeGitHub();
    const r = await run(result({ updates: [UPDATE] }), gh, [], {});
    expect(r.code).toBe(2);
    expect(gh.calls).toEqual([]);
  });

  it("見張りのスクリプトの結果の形を読める", () => {
    const r = parseResult(
      JSON.stringify(
        result({
          repos: [
            { name: "core", commit: "a".repeat(40) },
            { name: "template-fe", commit: "b".repeat(40) },
          ],
          updates: [
            {
              kind: "actions-uses",
              name: "actions/checkout",
              current: "3d3c42e5aac5ba805825da76410c181273ba90b1",
              latest: "1111111111111111111111111111111111111111",
              url: "https://github.com/actions/checkout/releases/tag/v7.0.1",
              locations: [{ repo: "core", path: ".github/workflows/ci.yml", line: 20 }],
            },
            {
              kind: "skills-lock",
              name: "frontend-design",
              current: "a".repeat(40),
              latest: "b".repeat(40),
              url: `https://github.com/anthropics/skills/compare/${"a".repeat(40)}...${"b".repeat(40)}`,
              locations: [{ repo: "skills-vendored", path: "skills-lock.json" }],
            },
          ],
        }),
      ),
    );
    expect(r.updates).toHaveLength(2);
  });
});

describe("書き込まない指定", () => {
  it("作る Issue の題と本文と、閉じる Issue の番号を標準出力に書き、書き込まない（一覧は読む）", async () => {
    const gh = fakeGitHub([summary(9)]);
    const r = await run(
      result({ updates: [UPDATE], advisories: [advisory(ID_A, "minimist", "1.2.5")] }),
      gh,
      ["--dry-run"],
      {},
    );
    expect(r.code).toBe(0);
    expect(writes(gh.calls)).toEqual([]);
    expect(gh.calls.filter((c) => c.method === "GET")).toHaveLength(1);
    expect(r.out).toContain(
      `=== 作る Issue: ${advTitle(ID_A, "minimist", "1.2.5")}\n- workflow の実行: ${RUN_URL}`,
    );
    expect(r.out).toContain(`=== 作る Issue: 外の版の見張りのまとめ ${DATE}\n`);
    expect(r.out).toContain("=== 閉じる Issue: #9（外の版の見張りのまとめ 2026-12-21）");
  });

  it.each([
    ["読まなかったリポジトリ", { skippedRepos: ["actions"] }],
    [
      "取れなかったもの",
      {
        errors: [
          {
            kind: "node-major",
            name: "Node.js",
            reason: "HTTP 503",
            locations: [{ repo: "core", path: "a" }],
          },
        ],
      },
    ],
    [
      "表と実物の不一致",
      { mismatches: [{ code: "path.missing", repo: "core", path: "a", message: "m" }] },
    ],
  ] as [string, Partial<Result>][])(
    "%sがあれば、書き込まない指定でも終了コード 1",
    async (_, over) => {
      const gh = fakeGitHub();
      const r = await run(result(over), gh, ["--dry-run"], {});
      expect(r.code).toBe(1);
      expect(writes(gh.calls)).toEqual([]);
      expect(r.out).toContain(`=== 作る Issue: 外の版の見張りのまとめ ${DATE}\n`);
    },
  );
});
