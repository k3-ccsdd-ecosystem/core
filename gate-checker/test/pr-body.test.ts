// 実装の PR の本文の検査（--pr-body、--issue。docs/reference/process/gates.md の「実装の PR の本文の検査」、docs/reference/process/ids.md の「Issue・PR・コミットでの書き方」）。

import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { GIT_BASE_ENV } from "../src/git.ts";
import type { IssueJson } from "../src/pr-body.ts";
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
    write(dir, "ok.md", BODY);
    expect(run(["--stage", "3", "--root", copyFixture("todo-fe-pass"), ...extra(dir)]).code).toBe(
      2,
    );
  });
});
