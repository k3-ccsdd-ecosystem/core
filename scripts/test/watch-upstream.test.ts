// 外の版と脆弱性の見張り（watch-upstream.ts）。読む場所の表の形、版の比べ方、見本の応答での種類ごとの差・差なし・公表・取れなかったもの、
// 脆弱性の公表のまとめ方、取得の層（トークン、上限）、表と実物の照らし合わせ（--check）。上流へは取りに行かない。

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ADVISORY_MAX_URL,
  advisoryBatches,
  checkTable,
  compareVersions,
  type HttpGet,
  type HttpResponse,
  inRange,
  KIND_IDS,
  main,
  parseTable,
  type RepoSource,
  TABLE_FILE,
  TableError,
  Upstream,
  watch,
} from "../watch-upstream.ts";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TABLE = parseTable(readFileSync(join(CORE_ROOT, TABLE_FILE), "utf8"));

const SHA_CHECKOUT = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const SHA_TRIVY_ACTION = "1111111111111111111111111111111111111111";
const SHA_TRIVY_ACTION_TAG = "2222222222222222222222222222222222222222";
const SHA_SKILL = "669039194fe272fe458c3c112cb6441b6dcc25a2";
const SHA_SKILL_LATER = "44490ccc00000000000000000000000000000000";

function repo(files: Record<string, string>): RepoSource {
  return {
    commit: "a".repeat(40),
    files: Object.keys(files).sort(),
    read: (p) => {
      const v = files[p];
      if (v === undefined) throw new Error(`no file: ${p}`);
      return v;
    },
  };
}

const CORE_FILES: Record<string, string> = {
  "package.json": JSON.stringify({
    dependencies: { yaml: "2.9.1" },
    devDependencies: { minimist: "1.2.5" },
  }),
  "package-lock.json": JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "core" },
      "node_modules/yaml": { version: "2.9.1" },
      "node_modules/minimist": { version: "1.2.5" },
      "node_modules/a/node_modules/minimist": { version: "1.2.8" },
      "node_modules/linked": { link: true, resolved: "x" },
    },
  }),
  ".github/workflows/ci.yml": [
    "jobs:",
    "  check:",
    "    steps:",
    `      - uses: actions/checkout@${SHA_CHECKOUT} # v7.0.1`,
    "      - uses: k3-ccsdd-ecosystem/actions/gate-check@0000000000000000000000000000000000000000",
    "        with:",
    "          node-version: 24",
    "      - run: npm test",
  ].join("\n"),
  "vendored/vendored.lock": "{}",
  "gate-checker/dist/THIRD_PARTY_LICENSES.md": "## yaml@2.9.1（ISC）",
};

const ACTIONS_FILES: Record<string, string> = {
  ".github/workflows/ci.yml": [
    "jobs:",
    "  self-test:",
    "    steps:",
    "      - uses: ./trivy-scan",
    `      - uses: actions/checkout@${SHA_CHECKOUT} # v7.0.1`,
  ].join("\n"),
  "trivy-scan/action.yml": [
    "name: trivy-scan",
    "inputs:",
    "  trivy-version:",
    "    description: 使う Trivy の版",
    "    required: false",
    '    default: "0.69.4"',
    "  trivy-sha256:",
    "    default: abc",
    "runs:",
    "  using: composite",
    "  steps:",
    `    - uses: aquasecurity/trivy-action@${SHA_TRIVY_ACTION} # v0.30.0`,
  ].join("\n"),
  "terraform-check/action.yml": [
    "name: terraform-check",
    "inputs:",
    "  terraform-version:",
    "    default: 1.14.7",
    "  tflint-version:",
    "    default: v0.66.0",
    "runs:",
    "  using: composite",
    "  steps: []",
  ].join("\n"),
  "k6-run/action.yml": [
    "name: k6-run",
    "inputs:",
    "  k6-version:",
    '    default: "2.4.0"',
    "runs:",
    "  using: composite",
    "  steps: []",
  ].join("\n"),
  "build-node/action.yml": [
    "name: build-node",
    "inputs:",
    "  node-version:",
    '    default: "24"',
    "runs:",
    "  using: composite",
    "  steps:",
    "    - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0",
    "      with:",
    // GitHub Actions の式（${{ … }}）の値は読まない
    ["        node-version: ", "$", "{{ inputs.node-version }}"].join(""),
  ].join("\n"),
};

const SKILLS_FILES: Record<string, string> = {
  "skills-lock.json": JSON.stringify({
    skills: {
      "frontend-design": {
        commit: SHA_SKILL,
        ref: "main",
        skillPath: "plugins/frontend-design/skills/frontend-design/SKILL.md",
        source: "anthropics/claude-plugins-official",
        sourceType: "github",
      },
    },
    version: 2,
  }),
  "README.md": "- 版: `skills@1.10.1`\n\nDISABLE_TELEMETRY=1 npx skills@1.10.1 check\n",
};

const INFRA_FILES: Record<string, string> = {
  "bootstrap/.terraform.lock.hcl": [
    "# This file is maintained automatically by terraform init.",
    "",
    'provider "registry.terraform.io/hashicorp/aws" {',
    '  version     = "6.75.0"',
    '  constraints = ">= 6.0.0, < 7.0.0"',
    "  hashes = [",
    '    "h1:abc=",',
    "  ]",
    "}",
  ].join("\n"),
  ".tflint.hcl": [
    'plugin "aws" {',
    "  enabled = true",
    '  version = "0.50.0"',
    '  source  = "github.com/terraform-linters/tflint-ruleset-aws"',
    "}",
  ].join("\n"),
  "bootstrap/versions.tf": 'terraform {\n  required_version = ">= 1.14, < 2.0"\n}\n',
  ".github/workflows/ci.yml": `steps:\n  - uses: actions/checkout@${SHA_CHECKOUT} # v7.0.1\n`,
  "core.lock": "{}",
};

const runRepos = () =>
  new Map<string, RepoSource>([
    ["core", repo(CORE_FILES)],
    ["actions", repo(ACTIONS_FILES)],
    ["skills-vendored", repo(SKILLS_FILES)],
    ["template-infra", repo(INFRA_FILES)],
  ]);

/** 見本の公表（GitHub Advisory Database の応答の形） */
interface SampleAdvisory {
  id: string;
  withdrawn?: boolean;
  vulns: { ecosystem: string; name: string; range: string }[];
}

const ADVISORIES: SampleAdvisory[] = [
  {
    id: "GHSA-xvch-5gv4-984h",
    vulns: [
      { ecosystem: "npm", name: "minimist", range: ">= 1.0.0, < 1.2.6" },
      { ecosystem: "npm", name: "minimist", range: "< 0.2.4" },
    ],
  },
  {
    id: "GHSA-69fq-xp46-6x23",
    vulns: [
      { ecosystem: "go", name: "github.com/aquasecurity/trivy", range: "= 0.69.4" },
      { ecosystem: "actions", name: "aquasecurity/trivy-action", range: "< 0.35.0" },
    ],
  },
  {
    id: "GHSA-wwww-wwww-wwww",
    withdrawn: true,
    vulns: [{ ecosystem: "npm", name: "yaml", range: "< 3.0.0" }],
  },
];

const json = (data: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status: 200,
  body: JSON.stringify(data),
  headers,
});

/** 見本の公表の検索（affects の名前と版に当たる公表を返す） */
function advisoryResponse(url: URL): HttpResponse {
  const ecosystem = url.searchParams.get("ecosystem");
  const affects = (url.searchParams.get("affects") ?? "").split(",").map((s) => {
    const at = s.lastIndexOf("@");
    return { name: s.slice(0, at), version: s.slice(at + 1) };
  });
  const hits = ADVISORIES.filter((a) =>
    a.vulns.some(
      (v) =>
        v.ecosystem === ecosystem &&
        affects.some((x) => x.name === v.name && inRange(x.version, v.range) === true),
    ),
  );
  return json(
    hits.map((a) => ({
      ghsa_id: a.id,
      html_url: `https://github.com/advisories/${a.id}`,
      summary: "上流の文（結果に入れない）",
      withdrawn_at: a.withdrawn ? "2026-01-01T00:00:00Z" : null,
      vulnerabilities: a.vulns.map((v) => ({
        package: { ecosystem: v.ecosystem, name: v.name },
        vulnerable_version_range: v.range,
      })),
    })),
  );
}

/** 上流の見本。newer なら上流の最新の版が固定より新しく、そうでなければ同じ */
function upstreamSample(newer: boolean, overrides: Record<string, HttpResponse> = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const release = (same: string, next: string) =>
    json({ tag_name: newer ? next : same, body: "notes" });
  const routes: Record<string, HttpResponse> = {
    "https://registry.npmjs.org/yaml/latest": json({ version: newer ? "2.10.0" : "2.9.1" }),
    "https://registry.npmjs.org/minimist/latest": json({ version: newer ? "1.2.9" : "1.2.5" }),
    "https://registry.npmjs.org/skills/latest": json({ version: newer ? "1.12.2" : "1.10.1" }),
    "https://api.github.com/repos/actions/checkout/releases/latest": release("v7.0.1", "v7.1.0"),
    "https://api.github.com/repos/actions/checkout/git/ref/tags/v7.0.1": json({
      object: { type: "commit", sha: SHA_CHECKOUT },
    }),
    "https://api.github.com/repos/actions/setup-node/releases/latest": release("v7.1.0", "v8.0.0"),
    "https://api.github.com/repos/actions/setup-node/git/ref/tags/v7.1.0": json({
      object: { type: "commit", sha: "949feb2413d6458794dcd2491c4babbbce0c15c1" },
    }),
    "https://api.github.com/repos/aquasecurity/trivy-action/releases/latest": release(
      "v0.30.0",
      "v0.35.0",
    ),
    // 注釈付きのタグ: タグの指すコミットが固定の SHA と違う（差になる）
    "https://api.github.com/repos/aquasecurity/trivy-action/git/ref/tags/v0.30.0": json({
      object: { type: "tag", sha: "3333333333333333333333333333333333333333" },
    }),
    "https://api.github.com/repos/aquasecurity/trivy-action/git/tags/3333333333333333333333333333333333333333":
      json({ object: { type: "commit", sha: newer ? SHA_TRIVY_ACTION_TAG : SHA_TRIVY_ACTION } }),
    "https://api.github.com/repos/aquasecurity/trivy/releases/latest": release(
      "v0.69.4",
      "v0.77.0",
    ),
    "https://api.github.com/repos/grafana/k6/releases/latest": release("v2.4.0", "v2.5.0"),
    "https://api.github.com/repos/terraform-linters/tflint/releases/latest": release(
      "v0.66.0",
      "v0.67.0",
    ),
    "https://api.github.com/repos/terraform-linters/tflint-ruleset-aws/releases/latest": release(
      "v0.50.0",
      "v0.51.0",
    ),
    "https://api.releases.hashicorp.com/v1/releases/terraform/latest": json({
      version: newer ? "1.17.3" : "1.14.7",
    }),
    "https://registry.terraform.io/v1/providers/hashicorp/aws": json({
      version: newer ? "6.80.0" : "6.75.0",
    }),
    "https://nodejs.org/dist/index.json": json([
      { version: "v27.1.0", lts: false },
      { version: newer ? "v26.2.0" : "v24.24.0", lts: "Next" },
      { version: "v24.24.0", lts: "Krypton" },
      { version: "v22.20.0", lts: "Jod" },
    ]),
    "https://api.github.com/repos/anthropics/claude-plugins-official/commits?path=plugins%2Ffrontend-design%2Fskills%2Ffrontend-design&sha=main&per_page=1":
      json([{ sha: newer ? SHA_SKILL_LATER : SHA_SKILL }]),
    [`https://api.github.com/repos/anthropics/claude-plugins-official/compare/${SHA_SKILL}...${SHA_SKILL_LATER}`]:
      json({ status: "ahead" }),
    ...overrides,
  };
  const get: HttpGet = async (url, headers) => {
    calls.push({ url, headers });
    if (url in routes) return routes[url] as HttpResponse;
    if (url.startsWith("https://api.github.com/advisories?")) return advisoryResponse(new URL(url));
    return { status: 404, body: "{}", headers: {} };
  };
  return { get, calls };
}

describe("読む場所の表", () => {
  it("core の表は形式に合い、すべての種類を持つ", () => {
    expect(TABLE.kinds.map((k) => k.id).sort()).toEqual([...KIND_IDS].sort());
    const tools = TABLE.kinds.find((k) => k.id === "tool-defaults")?.tools ?? [];
    expect(tools.map((t) => t.input)).toEqual([
      "terraform-version",
      "tflint-version",
      "trivy-version",
      "k6-version",
      "node-version",
    ]);
    expect(tools.find((t) => t.input === "k6-version")?.goModule).toBe("go.k6.io/k6/v2");
  });

  const kind = (extra: string) =>
    `schemaVersion: 1\nkinds:\n  - id: skills-cli\n    title: t\n    read: r\n    files:\n      skills-vendored: [README.md]\n${extra}`;

  it.each([
    ["読み方の無い種類", "schemaVersion: 1\nkinds:\n  - id: pip\n", /読み方の無い種類/],
    [
      "比べる種類に latest が無い",
      kind("    compare: true\n    advisories: null\n    advisoriesReason: x\n"),
      /latest/,
    ],
    [
      "引かない種類に理由が無い",
      kind("    compare: true\n    latest: l\n    advisories: null\n"),
      /advisoriesReason/,
    ],
    [
      "種類で引けない区分",
      kind("    compare: true\n    latest: l\n    advisories: npm\n    names: n\n"),
      /引ける区分/,
    ],
    ["比べない種類に理由が無い", kind("    compare: false\n"), /reason/],
    ["schemaVersion が違う", "schemaVersion: 2\nkinds: []\n", /schemaVersion/],
  ])("%s は誤り", (_title, source, message) => {
    expect(() => parseTable(source)).toThrow(TableError);
    expect(() => parseTable(source)).toThrow(message);
  });
});

describe("版の比べ方", () => {
  it.each([
    ["2.10.0", "2.9.1", 1],
    ["v7.0.1", "7.0.1", 0],
    ["1.2.6", "1.2.6-rc.1", 1],
    ["1.2.6-rc.2", "1.2.6-rc.10", -1],
    ["24", "24.0.0", 0],
    ["0.66.0", "v0.67.0", -1],
  ])("%s と %s", (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });

  it("形に合わない版は null", () => {
    expect(compareVersions("latest", "1.0.0")).toBeNull();
  });

  it.each([
    ["1.2.5", ">= 1.0.0, < 1.2.6", true],
    ["1.2.8", ">= 1.0.0, < 1.2.6", false],
    ["0.69.4", "= 0.69.4", true],
    ["0.30.0", "< 0.35.0", true],
    ["0.35.0", "< 0.35.0", false],
  ])("%s は %s に入るか", (version, range, expected) => {
    expect(inRange(version, range)).toBe(expected);
  });

  it("読めない範囲は null", () => {
    expect(inRange("1.0.0", "~1.0")).toBeNull();
  });
});

describe("見本の応答での見張り", () => {
  it("上流より古い版は、種類ごとに差になる", async () => {
    const { get } = upstreamSample(true);
    const result = await watch(TABLE, runRepos(), new Upstream(get));
    expect(result.errors).toEqual([]);
    const got = result.updates.map((u) => `${u.kind} ${u.name} ${u.current} -> ${u.latest}`);
    expect(got).toEqual(
      expect.arrayContaining([
        "npm-lock yaml 2.9.1 -> 2.10.0",
        "npm-lock minimist 1.2.5 -> 1.2.9",
        `skills-lock frontend-design ${SHA_SKILL} -> ${SHA_SKILL_LATER}`,
        "actions-uses actions/checkout v7.0.1 -> v7.1.0",
        "actions-uses aquasecurity/trivy-action v0.30.0 -> v0.35.0",
        `actions-uses aquasecurity/trivy-action ${SHA_TRIVY_ACTION} -> ${SHA_TRIVY_ACTION_TAG}`,
        "tool-defaults Terraform 1.14.7 -> 1.17.3",
        "tool-defaults TFLint v0.66.0 -> v0.67.0",
        "tool-defaults Trivy 0.69.4 -> v0.77.0",
        "tool-defaults k6 2.4.0 -> v2.5.0",
        "tool-defaults Node.js 24 -> 26",
        "terraform-provider-lock hashicorp/aws 6.75.0 -> 6.80.0",
        "tflint-plugin github.com/terraform-linters/tflint-ruleset-aws 0.50.0 -> v0.51.0",
        "node-major Node.js 24 -> 26",
        "skills-cli skills 1.10.1 -> 1.12.2",
      ]),
    );
    // 同じ外のものは 1 件にまとめ、版を書いた場所を並べる
    const checkout = result.updates.find(
      (u) => u.name === "actions/checkout" && u.current === "v7.0.1",
    );
    expect(checkout?.locations).toEqual([
      { repo: "actions", path: ".github/workflows/ci.yml", line: 5 },
      { repo: "core", path: ".github/workflows/ci.yml", line: 4 },
      { repo: "template-infra", path: ".github/workflows/ci.yml", line: 2 },
    ]);
    expect(checkout?.url).toBe("https://github.com/actions/checkout/releases/tag/v7.1.0");
    // 上流の文を結果に入れない
    expect(JSON.stringify(result)).not.toContain("notes");
    expect(JSON.stringify(result)).not.toContain("上流の文");
    expect(result.skippedRepos).toEqual(["template-be", "template-fe", "template-spec"]);
  });

  it("上流と同じ版は差なし", async () => {
    const { get } = upstreamSample(false);
    const result = await watch(TABLE, runRepos(), new Upstream(get));
    expect(result.errors).toEqual([]);
    expect(result.updates).toEqual([]);
  });

  it("既知の脆弱性を持つ版で、公表ごと・名前と版ごとに出る（取り下げと範囲の外を除く）", async () => {
    const { get } = upstreamSample(false);
    const result = await watch(TABLE, runRepos(), new Upstream(get));
    expect(
      result.advisories.map((a) => `${a.id} ${a.ecosystem} ${a.name}@${a.version} ${a.kind}`),
    ).toEqual([
      "GHSA-69fq-xp46-6x23 actions aquasecurity/trivy-action@0.30.0 actions-uses",
      "GHSA-69fq-xp46-6x23 go github.com/aquasecurity/trivy@0.69.4 tool-defaults",
      "GHSA-xvch-5gv4-984h npm minimist@1.2.5 npm-lock",
    ]);
    expect(result.advisories[2]?.url).toBe("https://github.com/advisories/GHSA-xvch-5gv4-984h");
    expect(result.advisories[2]?.locations).toEqual([{ repo: "core", path: "package-lock.json" }]);
  });

  it("同じ名前の別の版は、別の要求で引く", async () => {
    const { get, calls } = upstreamSample(false);
    await watch(TABLE, runRepos(), new Upstream(get));
    const npm = calls
      .map((c) => new URL(c.url))
      .filter((u) => u.pathname === "/advisories" && u.searchParams.get("ecosystem") === "npm")
      .map((u) => u.searchParams.get("affects"));
    expect(npm).toEqual(["minimist@1.2.5,yaml@2.9.1", "minimist@1.2.8"]);
  });

  it("取れなかったもの（HTTP のエラー、形の違い）は差なしにせず errors に出る", async () => {
    const { get } = upstreamSample(true, {
      "https://registry.npmjs.org/yaml/latest": { status: 500, body: "", headers: {} },
      "https://api.github.com/repos/grafana/k6/releases/latest": json({ tag_name: "<script>" }),
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get));
    expect(result.errors.map((e) => `${e.kind} ${e.name} ${e.reason}`)).toEqual([
      "npm-lock yaml HTTP 500",
      "tool-defaults k6 上流の版が形に合わない",
    ]);
    expect(result.updates.some((u) => u.name === "yaml" || u.name === "k6")).toBe(false);
  });

  it("公表の ID か URL が形に合わなければ、取れなかったもの", async () => {
    const bad = json([
      {
        ghsa_id: "GHSA-xvch-5gv4-984h",
        html_url: "https://example.com/x",
        withdrawn_at: null,
        vulnerabilities: [
          { package: { ecosystem: "npm", name: "minimist" }, vulnerable_version_range: "< 1.2.6" },
        ],
      },
    ]);
    const { get } = upstreamSample(false);
    const wrapped: HttpGet = (url, headers) =>
      url.includes("ecosystem=npm") && url.includes("minimist%401.2.5")
        ? Promise.resolve(bad)
        : get(url, headers);
    const result = await watch(TABLE, runRepos(), new Upstream(wrapped));
    expect(result.advisories.some((a) => a.ecosystem === "npm")).toBe(false);
    expect(result.errors.map((e) => `${e.name} ${e.reason}`)).toEqual([
      "minimist@1.2.5 公表の ID か URL が形に合わない",
    ]);
  });

  it("SHA と版のコメントで固定していない uses は、取れなかったもの", async () => {
    const repos = runRepos();
    repos.set(
      "template-infra",
      repo({
        ...INFRA_FILES,
        ".github/workflows/ci.yml": "steps:\n  - uses: actions/checkout@v7\n",
      }),
    );
    const { get } = upstreamSample(false);
    const result = await watch(TABLE, repos, new Upstream(get), { kinds: ["actions-uses"] });
    expect(result.errors).toEqual([
      {
        kind: "actions-uses",
        name: "actions/checkout@v7",
        reason: "40 桁の SHA と、同じ行の版のコメントで固定していない",
        locations: [{ repo: "template-infra", path: ".github/workflows/ci.yml", line: 2 }],
      },
    ]);
  });

  it("--kind で絞ると、ほかの種類を読まない", async () => {
    const { get, calls } = upstreamSample(true);
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["node-major"] });
    expect(result.updates.map((u) => u.kind)).toEqual(["node-major"]);
    expect(calls.map((c) => c.url)).toEqual(["https://nodejs.org/dist/index.json"]);
  });
});

describe("取得の層", () => {
  it("トークンは GitHub の REST API にだけ付ける", async () => {
    const { get, calls } = upstreamSample(false);
    const up = new Upstream(get, "t0");
    await up.json("https://api.github.com/repos/actions/checkout/releases/latest");
    await up.json("https://registry.npmjs.org/yaml/latest");
    expect(calls[0]?.headers.Authorization).toBe("Bearer t0");
    expect(calls[1]?.headers.Authorization).toBeUndefined();
    expect(calls[0]?.headers["User-Agent"]).toBe("ccsdd-watch-upstream");
  });

  it("上限に当たったら、残りの GitHub の要求を送らない", async () => {
    const calls: string[] = [];
    const get: HttpGet = async (url) => {
      calls.push(url);
      return url.startsWith("https://api.github.com/")
        ? { status: 403, body: "{}", headers: { "x-ratelimit-remaining": "0" } }
        : json({ version: "1.0.0" });
    };
    const up = new Upstream(get);
    expect(await up.json("https://api.github.com/a")).toEqual({
      ok: false,
      reason: "GitHub の REST API の上限に当たった",
    });
    expect(await up.json("https://api.github.com/b")).toEqual({
      ok: false,
      reason: "GitHub の REST API の上限に当たったため、要求を送らなかった",
    });
    expect((await up.json("https://registry.npmjs.org/x/latest")).ok).toBe(true);
    expect(calls).toEqual(["https://api.github.com/a", "https://registry.npmjs.org/x/latest"]);
  });

  it("同じ URL は 1 回だけ送る", async () => {
    const { get, calls } = upstreamSample(false);
    const up = new Upstream(get);
    await up.json("https://registry.npmjs.org/yaml/latest");
    await up.json("https://registry.npmjs.org/yaml/latest");
    expect(calls).toHaveLength(1);
  });
});

describe("公表の要求の分け方", () => {
  it("同じ名前は別の要求に、URL の長さの上限で分ける", () => {
    const item = (name: string, version: string) => ({
      kind: "npm-lock" as const,
      ecosystem: "npm" as const,
      name,
      version,
      locations: [],
    });
    expect(
      advisoryBatches("npm", [item("a", "1.0.0"), item("a", "2.0.0"), item("b", "1.0.0")]).map(
        (b) => b.map((i) => `${i.name}@${i.version}`),
      ),
    ).toEqual([["a@1.0.0", "b@1.0.0"], ["a@2.0.0"]]);
    const many = Array.from({ length: 400 }, (_, i) => item(`package-${i}`, "1.0.0"));
    const batches = advisoryBatches("npm", many);
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) {
      const url = `https://api.github.com/advisories?ecosystem=npm&per_page=100&affects=${b
        .map((i) => encodeURIComponent(`${i.name}@${i.version}`))
        .join(",")}`;
      expect(url.length).toBeLessThanOrEqual(ADVISORY_MAX_URL);
    }
    expect(batches.flat()).toHaveLength(400);
  });
});

describe("表と実物の照らし合わせ（--check）", () => {
  const allRepos = (extra: Record<string, Record<string, string>> = {}) => {
    const lock = CORE_FILES["package-lock.json"] as string;
    const base: Record<string, Record<string, string>> = {
      core: CORE_FILES,
      actions: { ...ACTIONS_FILES, "test/trivy-scan/locks/vuln-fe/package-lock.json": lock },
      "skills-vendored": SKILLS_FILES,
      "template-spec": { ".github/workflows/ci.yml": "jobs: {}\n", "core.lock": "{}" },
      "template-fe": {
        "package-lock.json": lock,
        ".github/workflows/ci.yml": "jobs: {}\n",
        "core.lock": "{}",
      },
      "template-be": {
        "package-lock.json": lock,
        ".github/workflows/ci.yml": "jobs: {}\n",
        "core.lock": "{}",
      },
      "template-infra": INFRA_FILES,
    };
    for (const [name, files] of Object.entries(extra)) base[name] = { ...base[name], ...files };
    return new Map(Object.entries(base).map(([name, files]) => [name, repo(files)]));
  };

  it("表と実物が合えば不一致 0 件", () => {
    expect(checkTable(TABLE, allRepos())).toEqual([]);
  });

  it("表に無い lock の形のファイル、表の外の uses と node-version、表に無いツールの版の入力を出す", () => {
    const repos = allRepos({
      "template-be": { "go.mod": "module x" },
      "template-fe": {
        ".github/actions/setup/action.yml": `runs:\n  steps:\n    - uses: actions/setup-node@${SHA_CHECKOUT} # v7.1.0\n      with:\n        node-version: 24\n`,
      },
      actions: { "helm/action.yml": "inputs:\n  helm-version:\n    default: 3.0.0\n" },
    });
    expect(checkTable(TABLE, repos).map((p) => `${p.code} ${p.target}`)).toEqual([
      "tool.unlisted actions:helm/action.yml",
      "line.unlisted template-fe:.github/actions/setup/action.yml:3",
      "line.unlisted template-fe:.github/actions/setup/action.yml:5",
      "file.unlisted template-be:go.mod",
    ]);
  });

  it("表のパスに当たるファイルが無ければ出す", () => {
    const repos = allRepos();
    const infra = Object.fromEntries(
      Object.entries(INFRA_FILES).filter(([path]) => path !== ".tflint.hcl"),
    );
    repos.set("template-infra", repo(infra));
    expect(checkTable(TABLE, repos).map((p) => `${p.code} ${p.target}`)).toEqual([
      "path.missing template-infra:.tflint.hcl",
    ]);
  });
});

describe("CLI", () => {
  it("表に無い --kind は終了コード 2", async () => {
    const err: string[] = [];
    const code = await main(["--root", CORE_ROOT, "--kind", "pip"], {
      stderr: (s) => err.push(s),
      stdout: () => {},
    });
    expect(code).toBe(2);
    expect(err.join("")).toContain("--kind の種類が表に無い: pip");
  });

  it("core の Node.js の版を、見本の応答で比べて結果の JSON を書く", async () => {
    const out: string[] = [];
    const { get } = upstreamSample(true);
    const code = await main(["--root", CORE_ROOT, "--kind", "node-major"], {
      get,
      env: {},
      stdout: (s) => out.push(s),
      stderr: () => {},
    });
    expect(code).toBe(0);
    const result = JSON.parse(out.join(""));
    expect(result.schemaVersion).toBe(1);
    expect(result.repos.map((r: { name: string }) => r.name)).toEqual(["core"]);
    expect(result.updates[0]).toMatchObject({ kind: "node-major", current: "24", latest: "26" });
  });

  it("取れなかったものがあれば終了コード 1", async () => {
    const get: HttpGet = async () => ({ status: 503, body: "", headers: {} });
    const code = await main(["--root", CORE_ROOT, "--kind", "node-major"], {
      get,
      env: {},
      stdout: () => {},
      stderr: () => {},
    });
    expect(code).toBe(1);
  });

  it("--check は core だけでも不一致 0 件", async () => {
    const code = await main(["--root", CORE_ROOT, "--check"], {
      stdout: () => {},
      stderr: () => {},
    });
    expect(code).toBe(0);
  });
});
