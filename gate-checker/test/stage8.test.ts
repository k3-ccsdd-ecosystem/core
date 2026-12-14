// 段階 8（GATE-8 構築完了）の完了条件（docs/reference/process/gates.md の「段階 8 の完了条件」）。

import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runGate } from "../src/run.ts";
import {
  cleanup,
  edit,
  errorCodes,
  gate,
  RULES_DIR,
  TEMPLATES_DIR,
  tempDir,
  write,
} from "./helpers.ts";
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

const infra = () => productRoot("todo-infra-pass", remotes);
const ARCH = "docs/08-infra/architecture.md";
const ENV = "docs/08-infra/environments.md";
const REQ = "docs/08-infra/requests.md";
const PIPE = "docs/08-infra/pipeline.md";
const DEPLOY = "docs/08-infra/deploy.md";
const OPS = "docs/08-infra/operation.md";
const INPUTS7 = "docs/07-nfr/inputs.md";
const OTHER = "0123456789abcdef0123456789abcdef01234567";
const sub = (root: string, subitem: string) =>
  runGate({ stage: 8, root, rulesDir: RULES_DIR, subitem, write: false }).result;

describe("段階 8 の合格例（todo-infra-pass）", () => {
  it("成果物と判定記録が完了条件を満たす", () => {
    const { result } = gate(infra(), 8, true);
    expect(errorCodes(result)).toEqual([]);
    expect(result).toMatchObject({ passed: true, decision: "Go" });
    expect(result.ids.RES).toEqual(["RES-1", "RES-2", "RES-3", "RES-4"]);
  });

  it("IaC が main にだけあるとき、作業ブランチは main をマージで取り込むと判定の検査に合格する", () => {
    const root = infra();
    const aside = tempDir();
    const IAC = ["modules", "envs"];
    const DOCS = ["docs/08-infra", "gates/gate-8.md"];
    const move = (paths: string[], from: string, to: string) => {
      for (const p of paths) {
        cpSync(join(from, p), join(to, p), { recursive: true });
        rmSync(join(from, p), { recursive: true });
      }
    };
    move([...IAC, ...DOCS], root, aside);
    commitAll(root, "base");
    gitIn(root, ["switch", "-q", "-c", "stage-8"]);
    move(DOCS, aside, root);
    commitAll(root, "docs: 段階 8 の成果物");
    gitIn(root, ["switch", "-q", "main"]);
    move(IAC, aside, root);
    commitAll(root, "feat: IaC の実装の PR");
    gitIn(root, ["switch", "-q", "stage-8"]);

    const before = gate(root, 8).result;
    expect(before.passed).toBe(false);
    expect([...new Set(errorCodes(before))]).toEqual(["table.dir.missing"]);

    gitIn(root, ["merge", "--no-ff", "--no-edit", "main"]);
    expect(gitIn(root, ["rev-list", "--parents", "-1", "HEAD"]).split(" ")).toHaveLength(3);
    const after = gate(root, 8).result;
    expect(errorCodes(after)).toEqual([]);
    expect(after.passed).toBe(true);
  });

  it("入力記録と 8-1〜8-8 の成果物を小項目の順に検査し、ID の対応の検査を行う", () => {
    const ids = gate(infra(), 8).result.checks.map((c) => c.id);
    expect(ids.slice(0, 7)).toEqual([
      "inputs:7-2",
      "artifact:architecture",
      "artifact:environments",
      "artifact:requests",
      "artifact:pipeline",
      "artifact:deploy",
      "artifact:operation",
    ]);
    expect(ids).toEqual(
      expect.arrayContaining([
        "coverage:res-diagram",
        "coverage:diagram-res",
        "coverage:nfr-architecture",
      ]),
    );
  });

  it("依頼の一覧は、表を置かず「なし（理由）」でもよい", () => {
    const root = infra();
    edit(root, REQ, /\| 依頼先[\s\S]*$/, "なし（5-7 と構成で満たしている）\n");
    expect(errorCodes(gate(root, 8).result)).toEqual([]);
  });

  it("小項目 8-1 では、モジュールのディレクトリと ID の対応を検査しない（8-6 の前に作るため）", () => {
    const root = infra();
    write(root, "modules/extra/main.tf", "# extra\n");
    edit(root, ARCH, "  RES-3 --> RES-4[SQLite のボリューム]\n", "");
    expect(sub(root, "8-1").passed).toBe(true);
    expect(errorCodes(gate(root, 8).result)).toEqual(["table.dir.unlisted", "id.coverage"]);
  });

  it("テンプレートの構成図の欄は、コードブロックの外の記入欄 1 行", () => {
    const text = readFileSync(join(TEMPLATES_DIR, "infra/08-infra/architecture.md"), "utf8");
    expect(text).toContain("{{Mermaid の flowchart のコードブロック");
    expect(text).not.toContain("```");
  });
});

describe("段階 8 の不合格例", () => {
  const cases: [string, (root: string) => void, string[]][] = [
    // 8-1 構成図とリソース一覧
    [
      "8-1: 構成図が flowchart でない",
      (r) => edit(r, ARCH, "flowchart LR", "graph LR"),
      ["block.missing"],
    ],
    [
      "8-1: 必須節が無い",
      (r) => edit(r, ARCH, /## 非機能要件との対応[\s\S]*$/, ""),
      // 7-3 の NFR-1〜NFR-11 のそれぞれが対応の表に無い
      ["section.missing", ...Array<string>(11).fill("id.coverage")],
    ],
    [
      "8-1: リソース一覧の列が空欄",
      (r) => edit(r, ARCH, "| S3 バケット |", "| |"),
      ["table.cell.empty"],
    ],
    [
      "8-1: モジュールが modules/<モジュール>/ の形でない",
      (r) => edit(r, ARCH, "| `modules/be-host/` | NFR-6、CST-3 |", "| `be-host` | NFR-6、CST-3 |"),
      ["table.cell.invalid", "table.dir.missing"],
    ],
    [
      "8-1: modules/ の直下のディレクトリが一覧に無い（全モジュールが一覧にある）",
      (r) => write(r, "modules/extra/main.tf", "# extra\n"),
      ["table.dir.unlisted"],
    ],
    [
      "8-1: 一覧のモジュールがリポジトリに無い（一覧のモジュールがある）",
      (r) => {
        edit(
          r,
          ARCH,
          "--> RES-4[SQLite のボリューム]",
          "--> RES-4[SQLite のボリューム] --> RES-5[x]",
        );
        edit(
          r,
          ARCH,
          /(\| RES-4 .*\n)/,
          "$1| RES-5 | 予備 | S3 バケット | `modules/spare/` | NFR-6 |\n",
        );
      },
      ["table.dir.missing"],
    ],
    [
      "8-1: リソースが構成図に無い（全リソースが構成図にある）",
      (r) => edit(r, ARCH, "  RES-3 --> RES-4[SQLite のボリューム]\n", ""),
      ["id.coverage"],
    ],
    [
      "8-1: 構成図のリソースが一覧に無い（構成図のリソースが一覧にある）",
      (r) =>
        edit(
          r,
          ARCH,
          "--> RES-4[SQLite のボリューム]",
          "--> RES-4[SQLite のボリューム] --> RES-5[x]",
        ),
      ["id.unresolved", "id.coverage"],
    ],
    [
      "8-1: 構成図の外（本文）にだけあるリソースは、構成図にあるとみなさない",
      (r) => {
        edit(r, ARCH, "  RES-3 --> RES-4[SQLite のボリューム]\n", "");
        edit(r, ARCH, "## リソース一覧", "RES-4 は図に描かない。\n\n## リソース一覧");
      },
      ["id.coverage"],
    ],
    [
      "8-1: 非機能要件が対応の表に無い（全非機能要件に対応）",
      (r) => edit(r, ARCH, /\| NFR-11 \|.*\n/, ""),
      ["id.coverage"],
    ],
    [
      "8-1: 対応が RES・環境とデプロイ方式・段階 <n>（理由）のどれでもない",
      (r) => edit(r, ARCH, "| NFR-4 | 環境とデプロイ方式 |", "| NFR-4 | 運用で対応 |"),
      ["table.cell.kind"],
    ],
    [
      "8-1: 段階 <n> に理由が無い",
      (r) => edit(r, ARCH, "| 段階 11（コスト見積で確かめる） |", "| 段階 11 |"),
      ["table.cell.kind"],
    ],
    [
      "8-1: RES の ID の重複",
      (r) =>
        edit(
          r,
          ARCH,
          /(\| RES-4 .*\n)/,
          "$1| RES-1 | 予備 | S3 バケット | `modules/fe-hosting/` | NFR-6 |\n",
        ),
      ["id.duplicate"],
    ],
    // 8-2 環境とデプロイ方式
    [
      "8-2: 必須節が無い",
      (r) => edit(r, ENV, /## デプロイ方式[\s\S]*?(?=## 疎通の確認)/, ""),
      ["section.missing"],
    ],
    [
      "8-2: 環境の行に承認者が無い",
      (r) => edit(r, ENV, "| production | owner-account |", "| production | |"),
      ["table.cell.empty"],
    ],
    [
      "8-2: 秘密情報が はい / いいえ でない",
      (r) => edit(r, ENV, "| AWS のパラメータ | はい |", "| AWS のパラメータ | 不明 |"),
      ["table.cell.invalid"],
    ],
    [
      "8-2: 疎通の確認に代表画面の行が無い",
      (r) => edit(r, ENV, /\| 代表画面 \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    [
      "8-2: 代表 API の行に API が無い",
      (r) => edit(r, ENV, "| `/api/tasks`（API-2） |", "| `/api/tasks` |"),
      ["table.cell.invalid"],
    ],
    [
      "8-2: 代表 API の API が 7-2 の固定先で解決できない",
      (r) => edit(r, ENV, "（API-2）", "（API-9）"),
      ["id.unresolved"],
    ],
    // 8-3 依頼の一覧
    [
      "8-3: 依頼に表も「なし」も無い",
      (r) => edit(r, REQ, /\| 依頼先[\s\S]*$/, "依頼は無い。\n"),
      ["table.missing"],
    ],
    [
      "8-3: 状態が 依頼中 / 取り込み済み でない",
      (r) => edit(r, REQ, "| 取り込み済み |", "| 対応中 |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "8-3: 表の列が空欄",
      (r) => edit(r, REQ, "| example-org/todo-be#20 |", "| |"),
      ["table.cell.empty"],
    ],
    [
      "8-3: 根拠の RES が定義されていない",
      (r) => edit(r, REQ, "| RES-3 |", "| RES-9 |"),
      ["id.unresolved"],
    ],
    // 8-5 連携の確認記録
    [
      "8-5: 結果が不合格の行がある",
      (r) => edit(r, PIPE, "| production | 合格 |", "| production | 不合格 |"),
      ["table.cell.invalid"],
    ],
    [
      "8-5: 表の列が空欄",
      (r) => edit(r, PIPE, "| `gh variable list` |", "| |"),
      ["table.cell.empty"],
    ],
    // 8-7 デプロイ手順
    [
      "8-7: fe の元のコミットが 7-2 の固定先と違う",
      (r) => edit(r, DEPLOY, /\| fe \| [0-9a-f]{40} \|/, `| fe | ${OTHER} |`),
      ["table.cell.input"],
    ],
    [
      "8-7: be の元のコミットが 7-2 の固定先と違う",
      (r) => edit(r, DEPLOY, /\| be \| [0-9a-f]{40} \|/, `| be | ${OTHER} |`),
      ["table.cell.input"],
    ],
    ["8-7: be の行が無い", (r) => edit(r, DEPLOY, /\| be \|.*\n/, ""), ["table.coverage.missing"]],
    [
      "8-7: 必須節が無い",
      (r) => edit(r, DEPLOY, /## ロールバック[\s\S]*$/, ""),
      ["section.missing"],
    ],
    // 8-8 稼働記録
    [
      "8-8: 実行の URL が workflow の実行の URL でない",
      (r) => edit(r, OPS, "actions/runs/101", "actions/workflows/apply.yml"),
      ["table.cell.invalid"],
    ],
    [
      "8-8: apply のコミットが 40 桁でない",
      (r) => edit(r, OPS, `| ${OTHER} |`, "| 0123456 |"),
      ["table.cell.invalid"],
    ],
    [
      "8-8: 日時が無い",
      (r) => edit(r, OPS, "| 2026-12-10T01:00:00Z |", "| |"),
      ["table.cell.empty"],
    ],
    [
      "8-8: デプロイの fe のコミットが 7-2 の固定先と違う",
      (r) => edit(r, OPS, /(\| fe \| \S+ \| )[0-9a-f]{40}/, `$1${OTHER}`),
      ["table.cell.input"],
    ],
    [
      "8-8: デプロイの be のコミットが 7-2 の固定先と違う",
      (r) => edit(r, OPS, /(\| be \| \S+ \| )[0-9a-f]{40}/, `$1${OTHER}`),
      ["table.cell.input"],
    ],
    [
      "8-8: 結果が 合格 / 不合格 でない",
      (r) => edit(r, OPS, "| 200 | 合格 |", "| 200 | OK |"),
      ["table.cell.invalid", "table.cell.gate"],
    ],
    [
      "8-8: 疎通の確認の行が稼働記録の疎通に無い（全疎通の確認に結果）",
      (r) => edit(r, OPS, /\| 代表 API \|.*\n/, ""),
      ["table.coverage.missing"],
    ],
    // 入力記録と判定記録
    [
      "7-2: 段階 8 の必須の入力が無い",
      (r) => edit(r, INPUTS7, /\| 6-3 接続済み FE \|.*\n/, ""),
      ["inputs.required.missing"],
    ],
  ];

  it.each(cases)("%s", (_name, mutate, expected) => {
    const root = infra();
    mutate(root);
    const { result } = gate(root, 8);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(expected);
  });

  it.each([
    ["8-3", "依頼中", REQ, "| 取り込み済み |", "| 依頼中 |"],
    [
      "8-8",
      "apply の不合格",
      OPS,
      `| 2026-12-10T01:00:00Z | 合格 |`,
      "| 2026-12-10T01:00:00Z | 不合格 |",
    ],
    [
      "8-8",
      "デプロイの不合格",
      OPS,
      "| 2026-12-10T02:00:00Z | 合格 |\n| be",
      "| 2026-12-10T02:00:00Z | 不合格 |\n| be",
    ],
    ["8-8", "疎通の不合格", OPS, "| 401 | 合格 |", "| 401 | 不合格 |"],
  ] as const)("小項目 %s では合格、判定では不合格: %s", (subitem, _name, file, from, to) => {
    const root = infra();
    edit(root, file, from, to);
    expect(sub(root, subitem).passed).toBe(true);
    const { result } = gate(root, 8);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["table.cell.gate"]);
  });

  it("8-5 の不合格は、小項目でも不合格", () => {
    const root = infra();
    edit(root, PIPE, "| production | 合格 |", "| production | 不合格 |");
    expect(sub(root, "8-5").passed).toBe(false);
  });

  it("判定記録の引き渡し物に modules/ が無い", () => {
    const root = infra();
    edit(root, "gates/gate-8.md", /\| IaC コード \| `modules\/` .*\n/, "");
    const { result } = gate(root, 8, true);
    expect(result.passed).toBe(false);
    expect(errorCodes(result)).toEqual(["record.handoff.missing"]);
  });
});
