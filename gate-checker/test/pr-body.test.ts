// 実装の PR の本文の検査（--pr-body、--issue。docs/reference/process/gates.md の「実装の PR の本文の検査」、docs/reference/process/ids.md の「Issue・PR・コミットでの書き方」）。

import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { GIT_BASE_ENV } from "../src/git.ts";
import { type IssueJson, intakeNumbers, type RequestIssueJson } from "../src/pr-body.ts";
import { runPrBody } from "../src/run.ts";
import { ConfigError, type GateResult } from "../src/types.ts";
import { cleanup, copyFixture, errorCodes, RULES_DIR, tempDir, write } from "./helpers.ts";
import {
  commitAll,
  createRemotes,
  gitIn,
  productRoot,
  type Remotes,
  removeRemotes,
  useRemotes,
} from "./remotes.ts";

let remotes: Remotes;
let restore: () => void;
beforeAll(() => {
  remotes = createRemotes();
  restore = useRemotes(remotes);
});
afterEach(cleanup);
afterAll(() => {
  restore();
  removeRemotes();
});

const ISSUE: IssueJson = {
  number: 12,
  title: "SCR-1: ログイン画面のモック",
  body: "## 依頼内容\n\nログイン画面を作る。\n\nRefs: SCR-1 US-1 US-1-AC1 US-1-AC2\n",
};
const BODY = [
  "## 実装計画",
  "",
  "ログイン画面のモックを作る。",
  "",
  "<!-- Refs: に Issue の Refs: の ID をすべて並べる。例: Refs: SCR-9 -->",
  "Refs: SCR-1 US-1 US-1-AC1 US-1-AC2",
  "",
  "Closes #12",
  "",
].join("\n");

const check = (
  root: string,
  body: string,
  issue: IssueJson = ISSUE,
  stage = 3,
  defsRoot?: string,
): GateResult =>
  runPrBody({ stage, root, rulesDir: RULES_DIR, body, bodyFile: "pr-body.md", issue, defsRoot });

describe("実装の PR の本文", () => {
  it("Issue の Refs: を引き継ぎ、Closes が Issue の番号なら合格", () => {
    const result = check(productRoot("todo-fe-pass", remotes), BODY);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ mode: "pr-body", passed: true });
    expect(result.checks.map((c) => c.id)).toEqual([
      "pr:refs",
      "pr:resolve",
      "pr:inherit",
      "pr:closes",
    ]);
  });

  const cases: [string, string, string[]][] = [
    [
      "Refs: の行が無い",
      BODY.replace("Refs: SCR-1 US-1 US-1-AC1 US-1-AC2\n", ""),
      ["pr.refs.missing", ...Array(4).fill("pr.refs.inherit")],
    ],
    [
      "Refs: に ID が無い",
      BODY.replace("Refs: SCR-1 US-1 US-1-AC1 US-1-AC2", "Refs:"),
      ["pr.refs.missing", ...Array(4).fill("pr.refs.inherit")],
    ],
    ["ID の形式の誤り", BODY.replace("US-1-AC2", "US-1-AC2 SCR-01"), ["pr.refs.format"]],
    ["ID 以外の語", BODY.replace("US-1-AC2", "US-1-AC2 ほか"), ["pr.refs.format"]],
    ["未解決の ID", BODY.replace("US-1-AC2", "US-1-AC2 SCR-9"), ["pr.refs.unresolved"]],
    ["Issue の Refs: の ID が欠けている", BODY.replace(" US-1-AC2", ""), ["pr.refs.inherit"]],
    ["Closes の行が無い", BODY.replace("Closes #12\n", ""), ["pr.closes.missing"]],
    [
      "Closes の番号が Issue と違う",
      BODY.replace("Closes #12", "Closes #13"),
      ["pr.closes.mismatch"],
    ],
    [
      "コードブロックの中の Refs: と Closes は数えない",
      BODY.replace(
        "Refs: SCR-1 US-1 US-1-AC1 US-1-AC2\n\nCloses #12\n",
        "```text\nRefs: SCR-1 US-1 US-1-AC1 US-1-AC2\nCloses #12\n```\n",
      ),
      ["pr.refs.missing", ...Array(4).fill("pr.refs.inherit"), "pr.closes.missing"],
    ],
  ];

  it.each(cases)("%s", (_name, body, expected) => {
    const result = check(productRoot("todo-fe-pass", remotes), body);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it("Refs: の区切りの読点・カンマを許し、Issue より多い ID は合格", () => {
    const body = BODY.replace(
      "Refs: SCR-1 US-1 US-1-AC1 US-1-AC2",
      "Refs: SCR-1, US-1、US-1-AC1 US-1-AC2 DRQ-1",
    );
    expect(errorCodes(check(productRoot("todo-fe-pass", remotes), body))).toEqual([]);
  });

  it("段階 5 は、このリポジトリの API・SEQ・ENT で解決する（固定先を取得できなくても警告に留める）", () => {
    const issue: IssueJson = { number: 7, body: "Refs: API-3 SEQ-3 ENT-2" };
    const body = "Refs: API-3 SEQ-3 ENT-2\nCloses #7\n";
    const root = productRoot("todo-be-pass", remotes, false);
    process.env[GIT_BASE_ENV] = `${tempDir().replace(/\\/g, "/")}/`;
    try {
      const result = check(root, body, issue, 5);
      expect(result.passed).toBe(true);
      expect(result.summary.warnings).toBeGreaterThan(0);
      expect(errorCodes(check(root, body.replace("ENT-2", "ENT-2 DRQ-3"), issue, 5))).toEqual([
        "pr.refs.unresolved",
      ]);
    } finally {
      process.env[GIT_BASE_ENV] = remotes.base;
    }
  });

  it("段階 6 は段階 3 と段階 6 の固定先と、段階 3 のデータ要求一覧で解決する", () => {
    const issue: IssueJson = { number: 20, body: "Refs: SCR-2 DRQ-2 API-2" };
    const result = check(
      productRoot("todo-fe-pass", remotes),
      "Refs: SCR-2 DRQ-2 API-2\n\nCloses #20\n",
      issue,
      6,
    );
    expect(errorCodes(result)).toEqual([]);
  });
});

describe("依頼の取り込みの行（--request-issues。L434）", () => {
  const URL27 = "https://github.com/example-org/todo-fe/issues/27";
  const REQ27: RequestIssueJson = {
    number: 27,
    title: "SLI-1: APM のトランザクション名を付ける",
    state: "OPEN",
    url: URL27,
  };
  const comment = (body: string, authorAssociation = "MEMBER") => ({ body, authorAssociation });
  /** 実装の Issue #12 を、依頼 #27 の取り込みで再び開いた */
  const REOPENED: IssueJson = {
    ...ISSUE,
    comments: [
      comment("#8 が stage-3 にマージされたため閉じる", "NONE"),
      comment("インフラの依頼の取り込み: #27"),
    ],
  };
  const WITH_LINE = BODY.replace("Closes #12", `依頼の取り込み: SLI-1 ${URL27}\n\nCloses #12`);
  const run = (body: string, issue: IssueJson, requestIssues?: RequestIssueJson[]) =>
    runPrBody({
      stage: 3,
      root: productRoot("todo-fe-pass", remotes),
      rulesDir: RULES_DIR,
      body,
      bodyFile: "pr-body.md",
      issue,
      requestIssues,
    });

  it("取り込む依頼の Issue の題の ID と URL の行があれば合格", () => {
    const result = run(WITH_LINE, REOPENED, [REQ27]);
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.checks.map((c) => c.id)).toEqual([
      "pr:refs",
      "pr:resolve",
      "pr:inherit",
      "pr:closes",
      "pr:intake",
    ]);
  });

  it.each<[string, string, RequestIssueJson[] | undefined, string[]]>([
    ["行が無い", BODY, [REQ27], ["pr.intake.missing"]],
    [
      "行の ID が題の ID と違う",
      WITH_LINE.replace("SLI-1 https", "SLI-2 https"),
      [REQ27],
      ["pr.intake.id"],
    ],
    [
      "行の URL の Issue 番号が違う",
      WITH_LINE.replace("issues/27", "issues/28"),
      [REQ27],
      ["pr.intake.missing"],
    ],
    [
      "コードブロックの中の行は数えない",
      WITH_LINE.replace(
        `依頼の取り込み: SLI-1 ${URL27}`,
        `\`\`\`text\n依頼の取り込み: SLI-1 ${URL27}\n\`\`\``,
      ),
      [REQ27],
      ["pr.intake.missing"],
    ],
    ["依頼の Issue の情報が渡されていない", WITH_LINE, [], ["pr.intake.unknown"]],
    ["--request-issues を渡していない", WITH_LINE, undefined, ["pr.intake.unknown"]],
    [
      "依頼の Issue の題が ID で始まらない",
      WITH_LINE,
      [{ ...REQ27, title: "APM のトランザクション名を付ける" }],
      ["pr.intake.id"],
    ],
  ])("不合格: %s", (_name, body, requests, expected) => {
    const result = run(body, REOPENED, requests);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it.each<[string, string, IssueJson, RequestIssueJson[]]>([
    [
      "取り込みでない PR（取り込みの行の無いコメント）は行が無くても合格",
      BODY,
      { ...ISSUE, comments: [comment("雛形の骨組みの取り込み: src/app.ts")] },
      [],
    ],
    ["指す依頼が閉じていれば行を求めない", BODY, REOPENED, [{ ...REQ27, state: "CLOSED" }]],
    [
      "書き手の条件に合わないコメントの取り込みの行は読まない",
      BODY,
      { ...ISSUE, comments: [comment("インフラの依頼の取り込み: #27", "CONTRIBUTOR")] },
      [REQ27],
    ],
    [
      "コメントの無い Issue の JSON（コメントを渡さない呼び出し方）は今と同じ",
      BODY,
      ISSUE,
      [REQ27],
    ],
    [
      "渡された依頼の Issue のうち、取り込みの行が指さないもの（PR の番号を含む）は使わない",
      WITH_LINE,
      REOPENED,
      [
        REQ27,
        {
          number: 8,
          title: "SCR-2: 一覧",
          state: "MERGED",
          url: "https://github.com/example-org/todo-fe/pull/8",
        },
        { ...REQ27, number: 30, url: URL27.replace("27", "30") },
      ],
    ],
  ])("合格: %s", (_name, body, issue, requests) => {
    const result = run(body, issue, requests);
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("コメントの無い Issue の JSON では依頼の取り込みの検査を行わない", () => {
    expect(run(BODY, ISSUE, [REQ27]).checks.map((c) => c.id)).not.toContain("pr:intake");
  });

  it("開いている依頼ごとに行が要る（1 行に並べた番号、複数のコメント）", () => {
    const REQ29: RequestIssueJson = {
      number: 29,
      title: "ALT-2: 通知の宛先を足す",
      state: "OPEN",
      url: URL27.replace("27", "29"),
    };
    const issue: IssueJson = {
      ...ISSUE,
      comments: [
        comment("インフラの依頼の取り込み: #27 #29"),
        comment("インフラの依頼の取り込み: #27"),
      ],
    };
    expect(errorCodes(run(WITH_LINE, issue, [REQ27, REQ29]))).toEqual(["pr.intake.missing"]);
    const both = WITH_LINE.replace(
      "Closes #12",
      `依頼の取り込み: ALT-2 ${REQ29.url}\n\nCloses #12`,
    );
    expect(errorCodes(run(both, issue, [REQ27, REQ29]))).toEqual([]);
  });

  it("取り込みの行の番号は、行の先頭から続く #<番号> だけを読む", () => {
    expect(
      intakeNumbers([
        comment("インフラの依頼の取り込み: #27、#29（所有者の決定は #5 にある）"),
        comment("依頼の取り込み：#31"),
        comment("前置き\nインフラの依頼の取り込み: #33"),
        comment("インフラの依頼の取り込み: 27"),
        comment("メモ: インフラの依頼の取り込み: #35"),
        comment("インフラの依頼の取り込み: #37", "NONE"),
        comment("<!-- インフラの依頼の取り込み: #39 -->"),
      ]),
    ).toEqual([27, 29, 31, 33]);
  });
});

describe("作業ブランチの定義も読む（--defs-root）", () => {
  const ISSUE8: IssueJson = { number: 4, body: "Refs: RES-1 RES-2 NFR-3" };
  const BODY8 = "Refs: RES-1 RES-2 NFR-3\n\nCloses #4\n";
  /** main への IaC の実装の PR の木: 段階 8 の成果物が無い */
  const mainTree = () => {
    const root = productRoot("todo-infra-pass", remotes);
    rmSync(join(root, "docs/08-infra"), { recursive: true });
    return root;
  };
  const stageTree = () => productRoot("todo-infra-pass", remotes);

  it("PR の木に無い RES を、作業ブランチの取り出し先の定義で解決する", () => {
    const root = mainTree();
    expect(errorCodes(check(root, BODY8, ISSUE8, 8))).toEqual([
      "pr.refs.unresolved",
      "pr.refs.unresolved",
    ]);
    const result = check(root, BODY8, ISSUE8, 8, stageTree());
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
  });

  it("どちらにも定義の無い ID は不合格", () => {
    const body = BODY8.replace("NFR-3", "NFR-3 RES-9");
    expect(errorCodes(check(mainTree(), body, ISSUE8, 8, stageTree()))).toEqual([
      "pr.refs.unresolved",
    ]);
  });

  it("固定先を読めなかった警告は、どちらでも読めなかった入力記録の分だけを残す", () => {
    const root = mainTree();
    rmSync(join(root, "docs/07-nfr/inputs.md"));
    expect(check(root, BODY8, ISSUE8, 8).summary.warnings).toBeGreaterThan(0);
    expect(check(root, BODY8, ISSUE8, 8, stageTree()).summary.warnings).toBe(0);
    const defs = stageTree();
    rmSync(join(defs, "docs/07-nfr/inputs.md"));
    expect(check(root, BODY8, ISSUE8, 8, defs).summary.warnings).toBeGreaterThan(0);
  });
});

describe("作業ブランチの定義を git の ref から読む（--defs-ref。L399）", () => {
  const ISSUE8: IssueJson = { number: 4, body: "Refs: RES-1 RES-2 NFR-3" };
  const BODY8 = "Refs: RES-1 RES-2 NFR-3\n\nCloses #4\n";
  /** ブランチ stage-8 に段階 8 の成果物があり、HEAD（main への PR の木）には無いリポジトリ */
  const repo = () => {
    const root = productRoot("todo-infra-pass", remotes);
    commitAll(root, "stage-8 の成果物");
    gitIn(root, ["branch", "stage-8"]);
    rmSync(join(root, "docs/08-infra"), { recursive: true });
    commitAll(root, "main への PR の木");
    return root;
  };
  const withRef = (root: string, body: string, defsRef: string) =>
    runPrBody({
      stage: 8,
      root,
      rulesDir: RULES_DIR,
      body,
      bodyFile: "pr-body.md",
      issue: ISSUE8,
      defsRef,
    });
  const refDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith("gate-check-ref-"));

  it("PR の木に無い RES を、ref の木の定義で解決する。取り出した一時ディレクトリは残さない", () => {
    const root = repo();
    expect(errorCodes(check(root, BODY8, ISSUE8, 8))).toEqual([
      "pr.refs.unresolved",
      "pr.refs.unresolved",
    ]);
    const before = refDirs();
    const result = withRef(root, BODY8, "stage-8");
    expect(errorCodes(result)).toEqual([]);
    expect(result.passed).toBe(true);
    expect(refDirs()).toEqual(before);
  });

  it("どちらにも定義の無い ID は不合格", () => {
    expect(errorCodes(withRef(repo(), BODY8.replace("NFR-3", "NFR-3 RES-9"), "stage-8"))).toEqual([
      "pr.refs.unresolved",
    ]);
  });

  it("ref の木の入力記録の固定先は、--root の git で取得する（どちらでも読めなかった分だけを警告に残す）", () => {
    const root = repo();
    rmSync(join(root, "docs/07-nfr/inputs.md"));
    expect(check(root, BODY8, ISSUE8, 8).summary.warnings).toBeGreaterThan(0);
    expect(withRef(root, BODY8, "stage-8").summary.warnings).toBe(0);
  });

  it("ref のコミットを読めなければ引数の誤り", () => {
    const root = repo();
    for (const ref of ["origin/stage-8", "-h", "stage-8:docs"]) {
      expect(() => withRef(root, BODY8, ref)).toThrow(ConfigError);
    }
    expect(() => withRef(copyFixture("todo-infra-pass"), BODY8, "stage-8")).toThrow(ConfigError);
  });
});

describe("CLI（--pr-body、--issue）", () => {
  const run = (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = main(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };

  it("合格なら 0、不合格なら 1。結果 JSON は書かない", () => {
    const root = productRoot("todo-fe-pass", remotes);
    const dir = tempDir();
    write(dir, "issue.json", JSON.stringify(ISSUE));
    write(dir, "ok.md", BODY);
    write(dir, "ng.md", BODY.replace("Closes #12", "Closes #13"));
    const args = (body: string) => [
      "--stage",
      "3",
      "--root",
      root,
      "--pr-body",
      `${dir}/${body}`,
      "--issue",
      `${dir}/issue.json`,
    ];
    const ok = run(args("ok.md"));
    expect(ok.code).toBe(0);
    expect(ok.out).toContain("実装の PR の本文");
    expect(run(args("ng.md")).code).toBe(1);
    expect(JSON.parse(run([...args("ok.md"), "--json"]).out)).toMatchObject({
      mode: "pr-body",
      passed: true,
    });
  });

  it("--request-issues の依頼の Issue で依頼の取り込みの行を検査する（行があれば 0、無ければ 1）", () => {
    const root = productRoot("todo-fe-pass", remotes);
    const dir = tempDir();
    const url = "https://github.com/example-org/todo-fe/issues/27";
    write(
      dir,
      "issue.json",
      JSON.stringify({
        ...ISSUE,
        comments: [
          {
            author: { login: "owner" },
            authorAssociation: "OWNER",
            body: "インフラの依頼の取り込み: #27",
          },
        ],
      }),
    );
    write(
      dir,
      "requests.json",
      JSON.stringify([{ number: 27, title: "SLI-1: 計装", state: "OPEN", url }]),
    );
    write(dir, "ok.md", BODY.replace("Closes #12", `依頼の取り込み: SLI-1 ${url}\n\nCloses #12`));
    write(dir, "ng.md", BODY);
    const args = (body: string) => [
      "--stage",
      "3",
      "--root",
      root,
      "--pr-body",
      `${dir}/${body}`,
      "--issue",
      `${dir}/issue.json`,
      "--request-issues",
      `${dir}/requests.json`,
    ];
    expect(run(args("ok.md")).code).toBe(0);
    const ng = run(args("ng.md"));
    expect(ng.code).toBe(1);
    expect(ng.out).toContain("pr.intake.missing");
    expect(run(args("ng.md").slice(0, -2)).code).toBe(1);
    expect(run(["--help"]).out).toContain("--request-issues");
  });

  it("--defs-root のディレクトリの定義で解決すれば 0、無ければ 1", () => {
    const root = productRoot("todo-infra-pass", remotes);
    rmSync(join(root, "docs/08-infra"), { recursive: true });
    const dir = tempDir();
    write(dir, "issue.json", JSON.stringify({ number: 4, body: "Refs: RES-1" }));
    write(dir, "body.md", "Refs: RES-1\n\nCloses #4\n");
    const args = ["--stage", "8", "--root", root, "--pr-body", `${dir}/body.md`];
    const issue = ["--issue", `${dir}/issue.json`];
    expect(run([...args, ...issue]).code).toBe(1);
    const defs = productRoot("todo-infra-pass", remotes);
    expect(run([...args, ...issue, "--defs-root", defs]).code).toBe(0);
  });

  it("--defs-ref の ref の木の定義で解決すれば 0、無ければ 1", () => {
    const root = productRoot("todo-infra-pass", remotes);
    commitAll(root, "stage-8 の成果物");
    gitIn(root, ["branch", "stage-8"]);
    rmSync(join(root, "docs/08-infra"), { recursive: true });
    const dir = tempDir();
    write(dir, "issue.json", JSON.stringify({ number: 4, body: "Refs: RES-1" }));
    write(dir, "body.md", "Refs: RES-1\n\nCloses #4\n");
    const args = ["--stage", "8", "--root", root, "--pr-body", `${dir}/body.md`];
    const issue = ["--issue", `${dir}/issue.json`];
    expect(run([...args, ...issue]).code).toBe(1);
    expect(run([...args, ...issue, "--defs-ref", "stage-8"]).code).toBe(0);
    expect(run([...args, ...issue, "--defs-ref", "HEAD"]).code).toBe(0);
    expect(run([...args, ...issue, "--defs-ref", "none"]).code).toBe(2);
  });

  it.each([
    ["--issue が無い", (d: string) => ["--pr-body", `${d}/ok.md`]],
    [
      "Issue の JSON が読めない",
      (d: string) => ["--pr-body", `${d}/ok.md`, "--issue", `${d}/ok.md`],
    ],
    [
      "Issue に number が無い",
      (d: string) => ["--pr-body", `${d}/ok.md`, "--issue", `${d}/bad.json`],
    ],
    [
      "PR の本文のファイルが無い",
      (d: string) => ["--pr-body", `${d}/none.md`, "--issue", `${d}/issue.json`],
    ],
    [
      "--record と併用",
      (d: string) => ["--pr-body", `${d}/ok.md`, "--issue", `${d}/issue.json`, "--record"],
    ],
    [
      "--defs-root のディレクトリが無い",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--defs-root",
        `${d}/none`,
      ],
    ],
    [
      "Issue の comments が配列でない",
      (d: string) => ["--pr-body", `${d}/ok.md`, "--issue", `${d}/bad-comments.json`],
    ],
    [
      "--request-issues のファイルが無い",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--request-issues",
        `${d}/none.json`,
      ],
    ],
    [
      "--request-issues が配列でない",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--request-issues",
        `${d}/issue.json`,
      ],
    ],
    [
      "--request-issues の要素に url が無い",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--request-issues",
        `${d}/bad-requests.json`,
      ],
    ],
    [
      "--request-issues を --pr-body なしで使う",
      (d: string) => ["--request-issues", `${d}/requests.json`],
    ],
    ["--defs-root を --pr-body なしで使う", (d: string) => ["--defs-root", d]],
    ["--defs-ref を --pr-body なしで使う", () => ["--defs-ref", "main"]],
    [
      "--defs-root と --defs-ref を併用",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--defs-root",
        d,
        "--defs-ref",
        "main",
      ],
    ],
    [
      "--defs-ref の ref が git の作業ツリーに無い",
      (d: string) => [
        "--pr-body",
        `${d}/ok.md`,
        "--issue",
        `${d}/issue.json`,
        "--defs-ref",
        "stage-3",
      ],
    ],
  ])("引数の誤りは 2: %s", (_name, extra) => {
    const dir = tempDir();
    write(dir, "issue.json", JSON.stringify(ISSUE));
    write(dir, "bad.json", JSON.stringify({ title: "x", body: "" }));
    write(dir, "bad-comments.json", JSON.stringify({ ...ISSUE, comments: "x" }));
    write(dir, "requests.json", JSON.stringify([]));
    write(
      dir,
      "bad-requests.json",
      JSON.stringify([{ number: 27, title: "SLI-1: 計装", state: "OPEN" }]),
    );
    write(dir, "ok.md", BODY);
    expect(run(["--stage", "3", "--root", copyFixture("todo-fe-pass"), ...extra(dir)]).code).toBe(
      2,
    );
  });
});
