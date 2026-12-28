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
  cloneSource,
  compareVersions,
  GITHUB_MESSAGE_MAX,
  type HttpGet,
  type HttpResponse,
  httpReason,
  inRange,
  KIND_IDS,
  locationLabel,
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
  // trivy-scan の自己試験の見本の lock（表の ignore）
  "test/trivy-scan/locks/vuln-fe/package-lock.json": CORE_FILES["package-lock.json"] as string,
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

const LOCK = CORE_FILES["package-lock.json"] as string;
const TEMPLATE_BE_FILES: Record<string, string> = {
  "package-lock.json": LOCK,
  ".github/workflows/ci.yml": "jobs: {}\n",
  "core.lock": "{}",
};

/** 8 つのリポジトリ（表と実物が合う形）。extra でファイルを足す */
const allRepos = (extra: Record<string, Record<string, string>> = {}) => {
  const base: Record<string, Record<string, string>> = {
    core: CORE_FILES,
    actions: ACTIONS_FILES,
    "skills-vendored": SKILLS_FILES,
    "template-spec": { ".github/workflows/ci.yml": "jobs: {}\n", "core.lock": "{}" },
    "template-fe": { ...TEMPLATE_BE_FILES },
    "template-be": TEMPLATE_BE_FILES,
    "template-infra": INFRA_FILES,
    "template-app": { ...TEMPLATE_BE_FILES },
  };
  for (const [name, files] of Object.entries(extra)) base[name] = { ...base[name], ...files };
  return new Map(Object.entries(base).map(([name, files]) => [name, repo(files)]));
};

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
    expect(result.mismatches).toEqual([]);
    const got = result.updates.map((u) => `${u.kind} ${u.name} ${u.current} -> ${u.latest}`);
    // 余計な差が出たら落ちるように、すべてを並べる。新しい版の書き方は今の版（先頭の v の有無）にそろう
    expect(got).toEqual([
      "actions-uses actions/checkout v7.0.1 -> v7.1.0",
      "actions-uses actions/setup-node v7.1.0 -> v8.0.0",
      "actions-uses aquasecurity/trivy-action v0.30.0 -> v0.35.0",
      `actions-uses aquasecurity/trivy-action ${SHA_TRIVY_ACTION} -> ${SHA_TRIVY_ACTION_TAG}`,
      "node-major Node.js 24 -> 26",
      "npm-lock minimist 1.2.5 -> 1.2.9",
      "npm-lock yaml 2.9.1 -> 2.10.0",
      "skills-cli skills 1.10.1 -> 1.12.2",
      `skills-lock frontend-design ${SHA_SKILL} -> ${SHA_SKILL_LATER}`,
      "terraform-provider-lock hashicorp/aws 6.75.0 -> 6.80.0",
      "tflint-plugin github.com/terraform-linters/tflint-ruleset-aws 0.50.0 -> 0.51.0",
      "tool-defaults k6 2.4.0 -> 2.5.0",
      "tool-defaults Node.js 24 -> 26",
      "tool-defaults Terraform 1.14.7 -> 1.17.3",
      "tool-defaults TFLint v0.66.0 -> v0.67.0",
      "tool-defaults Trivy 0.69.4 -> 0.77.0",
    ]);
    // 上流の URL は上流のタグのまま
    expect(result.updates.find((u) => u.name === "Trivy")?.url).toBe(
      "https://github.com/aquasecurity/trivy/releases/tag/v0.77.0",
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
    expect(result.skippedRepos).toEqual([
      "template-app",
      "template-be",
      "template-fe",
      "template-spec",
    ]);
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

  it("上流へ取りに行く実行でも表と実物を照らし、--kind で絞っても不一致を結果に入れる", async () => {
    const { get } = upstreamSample(false);
    const ok = await watch(TABLE, allRepos(), new Upstream(get), { kinds: ["node-major"] });
    expect(ok.mismatches).toEqual([]);
    const repos = allRepos({ "template-be": { "go.mod": "module x" } });
    const result = await watch(TABLE, repos, new Upstream(get), { kinds: ["node-major"] });
    expect(result.errors).toEqual([]);
    expect(result.mismatches).toEqual([
      {
        code: "file.unlisted",
        repo: "template-be",
        path: "go.mod",
        message: "版を書いた場所の形のファイルが、表のどの種類にも ignore にも無い",
      },
    ]);
  });

  it("表のパスに当たるファイルが無いことは、不一致にだけ出す（取れなかったものと二重にしない）", async () => {
    const repos = allRepos();
    const infra = Object.fromEntries(
      Object.entries(INFRA_FILES).filter(([path]) => path !== ".tflint.hcl"),
    );
    repos.set("template-infra", repo(infra));
    const { get } = upstreamSample(false);
    const result = await watch(TABLE, repos, new Upstream(get), { kinds: ["tflint-plugin"] });
    expect(result.errors).toEqual([]);
    expect(result.mismatches).toEqual([
      {
        code: "path.missing",
        repo: "template-infra",
        path: ".tflint.hcl",
        message: "tflint-plugin のパスに当たるファイルが無い",
      },
    ]);
  });

  it("上流の最新が固定より古いときは差なし", async () => {
    const { get } = upstreamSample(false, {
      "https://registry.npmjs.org/yaml/latest": json({ version: "2.8.0" }),
      "https://api.github.com/repos/aquasecurity/trivy/releases/latest": json({
        tag_name: "v0.60.0",
      }),
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get));
    expect(result.errors).toEqual([]);
    expect(result.updates).toEqual([]);
  });

  it("今の版が v 付きで上流のタグが v 無しのとき、新しい版は v 付き", async () => {
    const { get } = upstreamSample(false, {
      "https://api.github.com/repos/terraform-linters/tflint/releases/latest": json({
        tag_name: "0.67.0",
      }),
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["tool-defaults"] });
    expect(result.updates.map((u) => `${u.name} ${u.current} -> ${u.latest} ${u.url}`)).toEqual([
      "TFLint v0.66.0 -> v0.67.0 https://github.com/terraform-linters/tflint/releases/tag/0.67.0",
    ]);
  });

  it("部品の入力の既定は、書いてある文字のまま読む（引用符の無い 1.10 を 1.1 にしない）", async () => {
    const repos = new Map([
      [
        "actions",
        repo({
          "terraform-check/action.yml": "inputs:\n  terraform-version:\n    default: 1.10\n",
          "trivy-scan/action.yml": "inputs:\n  trivy-version:\n    default: '0.70'\n",
        }),
      ],
    ]);
    const { get } = upstreamSample(false, {
      "https://api.releases.hashicorp.com/v1/releases/terraform/latest": json({
        version: "1.11.0",
      }),
      "https://api.github.com/repos/aquasecurity/trivy/releases/latest": json({
        tag_name: "v0.71.0",
      }),
    });
    const result = await watch(TABLE, repos, new Upstream(get), { kinds: ["tool-defaults"] });
    expect(result.errors).toEqual([]);
    expect(result.updates.map((u) => `${u.name} ${u.current} -> ${u.latest}`)).toEqual([
      "Terraform 1.10 -> 1.11.0",
      "Trivy 0.70 -> 0.71.0",
    ]);
  });

  it("source の無い tflint のプラグインのブロックは読まない", async () => {
    const repos = new Map([
      [
        "template-infra",
        repo({
          ".tflint.hcl": [
            'plugin "terraform" {',
            "  enabled = true",
            '  preset  = "recommended"',
            "}",
            INFRA_FILES[".tflint.hcl"] as string,
          ].join("\n"),
        }),
      ],
    ]);
    const { get } = upstreamSample(true);
    const result = await watch(TABLE, repos, new Upstream(get), { kinds: ["tflint-plugin"] });
    expect(result.errors).toEqual([]);
    expect(result.updates.map((u) => u.name)).toEqual([
      "github.com/terraform-linters/tflint-ruleset-aws",
    ]);
  });

  it("Terraform のレジストリのものでない provider は、取れなかったもの", async () => {
    const repos = new Map([
      [
        "template-infra",
        repo({
          "bootstrap/.terraform.lock.hcl":
            'provider "example.com/acme/foo" {\n  version = "1.0.0"\n}\n',
        }),
      ],
    ]);
    const { get } = upstreamSample(false);
    const result = await watch(TABLE, repos, new Upstream(get), {
      kinds: ["terraform-provider-lock"],
    });
    expect(result.errors.map((e) => `${e.name} ${e.reason}`)).toEqual([
      "example.com/acme/foo provider が Terraform のレジストリのものでないか、版が形に合わない",
    ]);
  });

  it.each([
    ["behind", []],
    ["diverged", [`frontend-design ${SHA_SKILL} -> ${SHA_SKILL_LATER}`]],
  ])("skill の比べの結果が %s", async (status, expected) => {
    const { get } = upstreamSample(true, {
      [`https://api.github.com/repos/anthropics/claude-plugins-official/compare/${SHA_SKILL}...${SHA_SKILL_LATER}`]:
        json({ status }),
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["skills-lock"] });
    expect(result.errors).toEqual([]);
    expect(result.updates.map((u) => `${u.name} ${u.current} -> ${u.latest}`)).toEqual(expected);
  });

  it("skill の比べの結果が知らない状態なら、取れなかったもの", async () => {
    const { get } = upstreamSample(true, {
      [`https://api.github.com/repos/anthropics/claude-plugins-official/compare/${SHA_SKILL}...${SHA_SKILL_LATER}`]:
        json({ status: "unknown" }),
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["skills-lock"] });
    expect(result.updates).toEqual([]);
    expect(result.errors.map((e) => `${e.name} ${e.reason}`)).toEqual([
      "frontend-design コミットの比べの結果が形に合わない",
    ]);
  });
});

describe("脆弱性の公表の引き方", () => {
  const advisory = (id: string, ecosystem: string, name: string, range: string) => ({
    ghsa_id: id,
    html_url: `https://github.com/advisories/${id}`,
    withdrawn_at: null,
    vulnerabilities: [{ package: { ecosystem, name }, vulnerable_version_range: range }],
  });

  /** 公表の要求だけを差し替える（ほかは上流と同じ版の見本） */
  const withAdvisories = (respond: (url: URL) => HttpResponse) => {
    const { get, calls } = upstreamSample(false);
    const wrapped: HttpGet = async (url, headers) => {
      if (!url.startsWith("https://api.github.com/advisories")) return get(url, headers);
      calls.push({ url, headers });
      return respond(new URL(url));
    };
    return { get: wrapped, calls };
  };

  it("Go の区分は大文字と小文字を区別せずに名前を照らし、npm は区別する", async () => {
    const { get } = withAdvisories((url) =>
      json(
        url.searchParams.get("ecosystem") === "go"
          ? [advisory("GHSA-6635-c626-vj4r", "go", "github.com/AquaSecurity/Trivy", "< 1.0.0")]
          : url.searchParams.get("ecosystem") === "npm"
            ? [advisory("GHSA-xvch-5gv4-984h", "npm", "Minimist", "< 2.0.0")]
            : [],
      ),
    );
    const result = await watch(TABLE, runRepos(), new Upstream(get), {
      kinds: ["tool-defaults", "npm-lock"],
    });
    expect(result.errors).toEqual([]);
    // 結果の名前は、こちらが引いた名前のまま
    expect(result.advisories.map((a) => `${a.id} ${a.name}@${a.version}`)).toEqual([
      "GHSA-6635-c626-vj4r github.com/aquasecurity/trivy@0.69.4",
    ]);
  });

  it("範囲の形を読めない公表は、公表にする", async () => {
    const { get } = withAdvisories((url) =>
      json(
        url.searchParams.get("ecosystem") === "npm"
          ? [advisory("GHSA-xvch-5gv4-984h", "npm", "minimist", "~1.2")]
          : [],
      ),
    );
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["npm-lock"] });
    expect(result.advisories.map((a) => `${a.name}@${a.version}`)).toEqual([
      "minimist@1.2.5",
      "minimist@1.2.8",
    ]);
  });

  it("応答の Link の next をたどる", async () => {
    const next = "https://api.github.com/advisories?ecosystem=npm&per_page=100&after=c1";
    const { get, calls } = withAdvisories((url) => {
      if (url.searchParams.get("ecosystem") !== "npm") return json([]);
      if (url.searchParams.get("after") === "c1") {
        return json([advisory("GHSA-xvch-5gv4-984h", "npm", "minimist", "< 1.2.6")]);
      }
      return json([], { link: `<${next}>; rel="next"` });
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["npm-lock"] });
    expect(result.errors).toEqual([]);
    expect(result.advisories.map((a) => `${a.name}@${a.version}`)).toEqual(["minimist@1.2.5"]);
    expect(calls.filter((c) => c.url === next)).toHaveLength(1);
  });

  it("次の頁の宛先が GitHub の REST API の公表の一覧でなければ、取れなかったもの", async () => {
    const { get } = withAdvisories((url) =>
      json([], {
        link:
          url.searchParams.get("ecosystem") === "npm"
            ? '<https://example.com/advisories?after=c1>; rel="next"'
            : "",
      }),
    );
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["npm-lock"] });
    expect(result.errors.map((e) => `${e.name} ${e.reason}`)).toEqual([
      "minimist@1.2.5 公表の次の頁の URL が形に合わない",
      "minimist@1.2.8 公表の次の頁の URL が形に合わない",
      "yaml@2.9.1 公表の次の頁の URL が形に合わない",
    ]);
  });

  it("頁の上限を超えたら、取れなかったもの", async () => {
    const { get } = withAdvisories((url) => {
      const n = Number(url.searchParams.get("after") ?? "0") + 1;
      return json([], {
        link: `<https://api.github.com/advisories?ecosystem=npm&per_page=100&after=${n}>; rel="next"`,
      });
    });
    const result = await watch(TABLE, runRepos(), new Upstream(get), { kinds: ["npm-lock"] });
    expect(result.advisories).toEqual([]);
    expect(new Set(result.errors.map((e) => e.reason))).toEqual(
      new Set(["公表の頁が 10 を超えた"]),
    );
    expect(result.errors).toHaveLength(3);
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

  it("HTTP 429 も上限として扱い、残りの GitHub の要求を送らない", async () => {
    const calls: string[] = [];
    const get: HttpGet = async (url) => {
      calls.push(url);
      return { status: 429, body: "{}", headers: {} };
    };
    const up = new Upstream(get);
    expect(await up.json("https://api.github.com/a")).toEqual({
      ok: false,
      reason: "GitHub の REST API の上限に当たった",
    });
    expect((await up.json("https://api.github.com/b")).ok).toBe(false);
    expect(calls).toEqual(["https://api.github.com/a"]);
  });

  it("同じ URL は 1 回だけ送る", async () => {
    const { get, calls } = upstreamSample(false);
    const up = new Upstream(get);
    await up.json("https://registry.npmjs.org/yaml/latest");
    await up.json("https://registry.npmjs.org/yaml/latest");
    expect(calls).toHaveLength(1);
  });
});

/**
 * GitHub の REST API のエラーの応答の見本。形（message、documentation_url、status）は 404 の実物の応答から取った。
 * 403 の実物は、手元では返らず読めないため、同じ形で作った
 */
const githubError = (
  status: number,
  message: unknown,
  headers: Record<string, string> = {},
): HttpResponse => ({
  status,
  body: JSON.stringify({
    message,
    documentation_url: "https://docs.github.com/rest/releases/releases#get-the-latest-release",
    status: String(status),
  }),
  headers,
});

const TRIVY_LATEST = "https://api.github.com/repos/aquasecurity/trivy/releases/latest";

describe("GitHub の REST API の 403 と、認証なしのやり直し", () => {
  /** トークンを付けた要求だけを、上限でない 403 にする（付けない要求は見本の上流） */
  const forbiddenWithToken = (anonymous?: (url: string) => HttpResponse | undefined) => {
    const { get, calls } = upstreamSample(true);
    const wrapped: HttpGet = async (url, headers) => {
      if (headers.Authorization !== undefined) {
        calls.push({ url, headers });
        return githubError(403, "Forbidden", { "x-ratelimit-remaining": "999" });
      }
      const r = anonymous?.(url);
      if (r) {
        calls.push({ url, headers });
        return r;
      }
      return get(url, headers);
    };
    return { get: wrapped, calls };
  };

  it("トークンを付けた要求が上限でない 403 で、付けない要求が 200 なら、版を取れる", async () => {
    const { get, calls } = forbiddenWithToken();
    const up = new Upstream(get, "t0");
    const repos = new Map([["actions", repo(ACTIONS_FILES)]]);
    const result = await watch(TABLE, repos, up, { kinds: ["tool-defaults"] });
    expect(result.errors).toEqual([]);
    expect(result.updates.find((u) => u.name === "Trivy")?.latest).toBe("0.77.0");
    const trivy = calls.filter((c) => c.url === TRIVY_LATEST);
    expect(trivy.map((c) => c.headers.Authorization)).toEqual(["Bearer t0", undefined]);
    // やり直しの要求も、トークンのほかのヘッダは同じ
    expect(trivy[1]?.headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(up.retried).toContainEqual({ url: TRIVY_LATEST, reason: "HTTP 403（Forbidden）" });
    // 送った要求の数に、やり直しも数える
    expect(up.requested.filter((u) => u === TRIVY_LATEST)).toHaveLength(2);
    // 同じ URL の 2 回目の呼び出しは、やり直しを含めて送らない
    await up.json(TRIVY_LATEST);
    expect(calls.filter((c) => c.url === TRIVY_LATEST)).toHaveLength(2);
  });

  it("やり直しも 200 でなければ、取れなかったものにし、理由に 2 つの要求の理由を書く", async () => {
    const { get } = forbiddenWithToken((url) =>
      url === TRIVY_LATEST ? githubError(403, "Forbidden again") : undefined,
    );
    const up = new Upstream(get, "t0");
    expect(await up.json(TRIVY_LATEST)).toEqual({
      ok: false,
      reason: "HTTP 403（Forbidden）。認証なしのやり直し: HTTP 403（Forbidden again）",
    });
    expect(up.retried).toEqual([{ url: TRIVY_LATEST, reason: "HTTP 403（Forbidden）" }]);
  });

  it("やり直しが上限に当たったら、トークンを付けた残りの要求は送り、残りのやり直しは送らない", async () => {
    const calls: { url: string; auth: boolean }[] = [];
    const get: HttpGet = async (url, headers) => {
      const auth = headers.Authorization !== undefined;
      calls.push({ url, auth });
      if (url.endsWith("/ok")) return json({ tag_name: "v1.0.0" });
      return auth
        ? githubError(403, "Forbidden")
        : githubError(403, "API rate limit exceeded", { "x-ratelimit-remaining": "0" });
    };
    const up = new Upstream(get, "t0");
    expect(await up.json("https://api.github.com/a")).toEqual({
      ok: false,
      reason: "HTTP 403（Forbidden）。認証なしのやり直し: GitHub の REST API の上限に当たった",
    });
    expect(await up.json("https://api.github.com/b")).toEqual({
      ok: false,
      reason:
        "HTTP 403（Forbidden）。認証なしのやり直し: GitHub の REST API の上限に当たったため、要求を送らなかった",
    });
    expect((await up.json("https://api.github.com/ok")).ok).toBe(true);
    expect(calls).toEqual([
      { url: "https://api.github.com/a", auth: true },
      { url: "https://api.github.com/a", auth: false },
      { url: "https://api.github.com/b", auth: true },
      { url: "https://api.github.com/ok", auth: true },
    ]);
    expect(up.retried.map((r) => r.url)).toEqual(["https://api.github.com/a"]);
  });

  it.each([
    [
      "トークンが無い実行の 403",
      undefined,
      "https://api.github.com/a",
      403,
      "HTTP 403（Forbidden）",
    ],
    ["トークンを付けた要求の 404", "t0", "https://api.github.com/a", 404, "HTTP 404（Forbidden）"],
    ["トークンを付けた要求の 401", "t0", "https://api.github.com/a", 401, "HTTP 401（Forbidden）"],
    ["GitHub でない入口の 403", "t0", "https://registry.npmjs.org/x/latest", 403, "HTTP 403"],
  ])("%sは、やり直さない", async (_title, token, url, status, reason) => {
    const calls: string[] = [];
    const get: HttpGet = async (u) => {
      calls.push(u);
      return githubError(status, "Forbidden");
    };
    const up = new Upstream(get, token);
    expect(await up.json(url)).toEqual({ ok: false, reason });
    expect(calls).toEqual([url]);
    expect(up.retried).toEqual([]);
  });

  it("トークンを付けた要求が上限の 403 なら、やり直さずに、残りの GitHub の要求を送らない", async () => {
    const calls: string[] = [];
    const get: HttpGet = async (url) => {
      calls.push(url);
      return githubError(403, "API rate limit exceeded", { "x-ratelimit-remaining": "0" });
    };
    const up = new Upstream(get, "t0");
    expect((await up.json("https://api.github.com/a")).ok).toBe(false);
    expect((await up.json("https://api.github.com/b")).ok).toBe(false);
    expect(calls).toEqual(["https://api.github.com/a"]);
    expect(up.retried).toEqual([]);
  });

  /** secondary rate limit の見本（x-ratelimit-remaining は 0 でない） */
  const SECONDARY_LIMITS: [string, HttpResponse][] = [
    [
      "retry-after のある 403",
      githubError(403, "Forbidden", { "x-ratelimit-remaining": "999", "retry-after": "60" }),
    ],
    [
      "message に rate limit がある 403",
      githubError(403, "You have exceeded a secondary Rate Limit.", {
        "x-ratelimit-remaining": "999",
      }),
    ],
  ];

  it.each(SECONDARY_LIMITS)(
    "トークンを付けた要求が%sなら、上限として、やり直さずに、残りの GitHub の要求を送らない",
    async (_title, limited) => {
      const calls: string[] = [];
      const get: HttpGet = async (url) => {
        calls.push(url);
        return limited;
      };
      const up = new Upstream(get, "t0");
      expect(await up.json("https://api.github.com/a")).toEqual({
        ok: false,
        reason: "GitHub の REST API の上限に当たった",
      });
      expect(await up.json("https://api.github.com/b")).toEqual({
        ok: false,
        reason: "GitHub の REST API の上限に当たったため、要求を送らなかった",
      });
      expect(calls).toEqual(["https://api.github.com/a"]);
      expect(up.retried).toEqual([]);
    },
  );

  it.each([
    ...SECONDARY_LIMITS,
    ["429", { status: 429, body: "{}", headers: {} } as HttpResponse],
  ] as [string, HttpResponse][])(
    "やり直しが%sなら、残りのやり直しだけを送らない",
    async (_title, limited) => {
      const calls: { url: string; auth: boolean }[] = [];
      const get: HttpGet = async (url, headers) => {
        const auth = headers.Authorization !== undefined;
        calls.push({ url, auth });
        if (url.endsWith("/ok")) return json({ tag_name: "v1.0.0" });
        return auth ? githubError(403, "Forbidden") : limited;
      };
      const up = new Upstream(get, "t0");
      expect(await up.json("https://api.github.com/a")).toEqual({
        ok: false,
        reason: "HTTP 403（Forbidden）。認証なしのやり直し: GitHub の REST API の上限に当たった",
      });
      expect((await up.json("https://api.github.com/b")).ok).toBe(false);
      expect((await up.json("https://api.github.com/ok")).ok).toBe(true);
      expect(calls).toEqual([
        { url: "https://api.github.com/a", auth: true },
        { url: "https://api.github.com/a", auth: false },
        { url: "https://api.github.com/b", auth: true },
        { url: "https://api.github.com/ok", auth: true },
      ]);
    },
  );

  it.each([
    [
      "例外で終わる",
      async (): Promise<HttpResponse> => {
        throw new TypeError("fetch failed");
      },
      "HTTP 403（Forbidden）。認証なしのやり直し: 要求が失敗した（TypeError）",
    ],
    [
      "200 で本文が JSON でない",
      async (): Promise<HttpResponse> => ({ status: 200, body: "<html>", headers: {} }),
      "HTTP 403（Forbidden）。認証なしのやり直し: 応答が JSON でない",
    ],
  ] as [string, () => Promise<HttpResponse>, string][])(
    "やり直しの要求が%sときも、理由に 2 つの要求の理由を書く",
    async (_title, anonymous, reason) => {
      const get: HttpGet = async (_url, headers) =>
        headers.Authorization !== undefined ? githubError(403, "Forbidden") : anonymous();
      const up = new Upstream(get, "t0");
      expect(await up.json("https://api.github.com/a")).toEqual({ ok: false, reason });
      expect(up.retried).toHaveLength(1);
    },
  );

  it("同じ URL を並行に 3 回呼んでも、要求は初めとやり直しの 2 回で、やり直しは 1 件", async () => {
    const { get, calls } = forbiddenWithToken();
    const up = new Upstream(get, "t0");
    const results = await Promise.all([
      up.json(TRIVY_LATEST),
      up.json(TRIVY_LATEST),
      up.json(TRIVY_LATEST),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    expect(calls.filter((c) => c.url === TRIVY_LATEST)).toHaveLength(2);
    expect(up.retried).toHaveLength(1);
  });

  it("message の古い形の workflow のコマンド（##[）は、行の途中でも崩す", () => {
    expect(httpReason(githubError(403, "x ##[add-mask]abc"), true)).toBe(
      "HTTP 403（x ## [add-mask]abc）",
    );
    expect(httpReason(githubError(403, "##[add-mask]abc"), true)).toBe(
      "HTTP 403（## [add-mask]abc）",
    );
  });

  it.each([
    [
      "改行と制御文字は空白 1 つになる",
      JSON.stringify({ message: "a\r\nb\tc\u0007d" }),
      "HTTP 403（a b c d）",
    ],
    ["本文が JSON でなければ足さない", "<html>Forbidden</html>", "HTTP 403"],
    ["message が文字列でなければ足さない", JSON.stringify({ message: 1 }), "HTTP 403"],
    ["message が空白だけなら足さない", JSON.stringify({ message: " \n " }), "HTTP 403"],
  ])("失敗の理由の message: %s", (_title, body, reason) => {
    expect(httpReason({ status: 403, body, headers: {} }, true)).toBe(reason);
  });

  it(`失敗の理由の message は ${GITHUB_MESSAGE_MAX} 字で切れる`, () => {
    const message = `${"あ".repeat(GITHUB_MESSAGE_MAX)}い`;
    const reason = httpReason(githubError(403, message), true);
    expect(reason).toBe(`HTTP 403（${"あ".repeat(GITHUB_MESSAGE_MAX)}）`);
  });

  it("やり直したことを、成功したときも、URL と初めの要求の理由で標準エラーに 1 行出す", async () => {
    const err: string[] = [];
    const { get } = forbiddenWithToken();
    const code = await main(
      ["--root", CORE_ROOT, "--kind", "tool-defaults", "--repo", "actions=x"],
      {
        get,
        env: { GITHUB_TOKEN: "t0" },
        stdout: () => {},
        stderr: (s) => err.push(s),
        source: (name, root) =>
          name === "actions" ? repo(ACTIONS_FILES) : cloneSource(name, root),
      },
    );
    const lines = err.join("").split("\n");
    expect(lines.filter((l) => l.startsWith("認証なしでやり直した\t"))).toContain(
      `認証なしでやり直した\t${TRIVY_LATEST}\tHTTP 403（Forbidden）`,
    );
    expect(lines.filter((l) => l.startsWith("取れなかったもの\t"))).toEqual([]);
    expect(code).toBe(0);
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

  it("Go と GitHub Actions は大文字と小文字だけ違う名前を同じ名前として別の要求にし、npm は分けない", () => {
    const item = (ecosystem: "npm" | "go" | "actions", name: string) => ({
      kind: "npm-lock" as const,
      ecosystem,
      name,
      version: "1.0.0",
      locations: [],
    });
    expect(
      advisoryBatches("go", [item("go", "github.com/A/x"), item("go", "github.com/a/x")]),
    ).toHaveLength(2);
    expect(
      advisoryBatches("actions", [item("actions", "A/x"), item("actions", "a/x")]),
    ).toHaveLength(2);
    expect(advisoryBatches("npm", [item("npm", "A"), item("npm", "a")])).toHaveLength(1);
  });
});

describe("表と実物の照らし合わせ（--check）", () => {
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
    expect(checkTable(TABLE, repos).map((p) => `${p.code} ${locationLabel(p)}`)).toEqual([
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
    expect(checkTable(TABLE, repos).map((p) => `${p.code} ${locationLabel(p)}`)).toEqual([
      "path.missing template-infra:.tflint.hcl",
    ]);
  });

  it("ignore のパスに当たるファイルが無ければ出す", () => {
    const repos = allRepos();
    const actions = Object.fromEntries(
      Object.entries(ACTIONS_FILES).filter(([path]) => !path.startsWith("test/")),
    );
    repos.set("actions", repo(actions));
    expect(checkTable(TABLE, repos)).toEqual([
      {
        code: "path.missing",
        repo: "actions",
        path: "test/trivy-scan/locks/**",
        message: "ignore のパスに当たるファイルが無い",
      },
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

  it("取れなかったものがあれば終了コード 1 で、標準エラーに 1 件を 1 行で出す", async () => {
    const err: string[] = [];
    const get: HttpGet = async () => ({ status: 503, body: "", headers: {} });
    const code = await main(["--root", CORE_ROOT, "--kind", "node-major"], {
      get,
      env: {},
      stdout: () => {},
      stderr: (s) => err.push(s),
    });
    expect(code).toBe(1);
    const lines = err.join("").split("\n");
    expect(lines[0]).toContain("取れなかったもの 1 件（node-major 1）、表と実物の不一致 0 件");
    expect(lines.filter((l) => l.startsWith("取れなかったもの\t"))).toEqual([
      expect.stringMatching(
        /^取れなかったもの\tnode-major\tNode\.js\tHTTP 503\tcore:\.github\/workflows\//,
      ),
    ]);
  });

  it("表と実物の不一致があれば終了コード 1 で、結果と標準エラーに出す。無ければ 0", async () => {
    const run = async (beFiles: Record<string, string>) => {
      const out: string[] = [];
      const err: string[] = [];
      const { get } = upstreamSample(false);
      const code = await main(
        ["--root", CORE_ROOT, "--kind", "node-major", "--repo", "template-be=../template-be"],
        {
          get,
          env: {},
          stdout: (s) => out.push(s),
          stderr: (s) => err.push(s),
          source: (name, root) =>
            name === "template-be" ? repo(beFiles) : cloneSource(name, root),
        },
      );
      return { code, result: JSON.parse(out.join("")), err: err.join("") };
    };
    const ok = await run(TEMPLATE_BE_FILES);
    expect(ok.code).toBe(0);
    expect(ok.result.mismatches).toEqual([]);
    const bad = await run({ ...TEMPLATE_BE_FILES, "go.mod": "module x" });
    expect(bad.code).toBe(1);
    expect(bad.result.errors).toEqual([]);
    expect(
      bad.result.mismatches.map((m: { code: string; path: string }) => `${m.code} ${m.path}`),
    ).toEqual(["file.unlisted go.mod"]);
    expect(bad.err).toContain("表と実物の不一致 1 件");
    expect(bad.err).toContain("不一致\tfile.unlisted\ttemplate-be:go.mod\t");
  });

  it("--check は core だけでも不一致 0 件", async () => {
    const code = await main(["--root", CORE_ROOT, "--check"], {
      stdout: () => {},
      stderr: () => {},
    });
    expect(code).toBe(0);
  });
});
