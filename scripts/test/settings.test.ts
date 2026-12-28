// 雛形の種類ごとの settings（claude/settings.json は spec、claude/settings.<種類>.json は fe・be・infra・app）の allow / deny の意図を確かめる。
// 一致の判定は公式ドキュメント（code.claude.com/docs/en/permissions の Wildcard patterns）の規則を写したもので、
// Claude Code そのものの判定ではない。Claude Code での挙動は、配布先で claude -p を使って確かめる。

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
interface Settings {
  claudeMdExcludes?: string[];
  autoMemoryEnabled?: boolean;
  permissions: { allow: string[]; deny: string[] };
}
const load = (file: string) =>
  JSON.parse(readFileSync(join(CORE_ROOT, "claude", file), "utf8")) as Settings;
const SETTINGS = {
  spec: load("settings.json"),
  fe: load("settings.fe.json"),
  be: load("settings.be.json"),
  infra: load("settings.infra.json"),
  app: load("settings.app.json"),
};
const settings = SETTINGS.spec;
/** fe の settings にあり、app の settings に無い許可（API の型の生成。L473） */
const GENERATE_API_ALLOW = "Bash(npm run generate:api *)";

/** fe・be・infra の settings が spec（共通の allow と deny）に足すもの（L95、L282） */
const ISSUE_ALLOW = [
  "Bash(gh label list *)",
  "Bash(gh label create *)",
  "Bash(gh issue reopen *)",
  // 実装ループの起動し直しで、既にある PR の本文を書き直したファイルで差し替える（L398）
  "Bash(gh pr edit * --body-file .ccsdd/runs/pr-body-issue-*)",
];
const EXTRA_ALLOW = {
  fe: [...ISSUE_ALLOW, "Bash(npm run build *)", "Bash(npm run e2e *)", GENERATE_API_ALLOW],
  be: [...ISSUE_ALLOW, "Bash(npm run build *)", "Bash(npm run contract *)"],
  // fe から API の型の生成を外したもの（L473）
  app: [...ISSUE_ALLOW, "Bash(npm run build *)", "Bash(npm run e2e *)"],
  // 段階 8 の Issue のラベルと再オープン（be・fe と同じ）、IaC の検査（環境のディレクトリは -chdir で指す）、連携の設定の読み取り（L302）
  infra: [
    ...ISSUE_ALLOW,
    "Bash(terraform -chdir=* init *)",
    "Bash(terraform -chdir=* fmt *)",
    "Bash(terraform -chdir=* validate*)",
    "Bash(terraform -chdir=* plan *)",
    "Bash(terraform -chdir=* providers lock *)",
    "Bash(terraform version)",
    "Bash(terraform providers lock *)",
    "Bash(tflint)",
    "Bash(tflint *)",
    "Bash(gh secret list *)",
    "Bash(gh variable list *)",
    "Bash(gh api repos/*/environments*)",
    "Bash(gh api repos/*/actions/permissions/fork-pr-contributor-approval)",
    // 段階 12 の実行の承認の履歴の読み取り（承認した人。L380）
    "Bash(gh api repos/*/actions/runs/*/approvals)",
    // 段階 11 の単価の取得（宛先を固定したスクリプトだけ。L368）
    "Bash(node .ccsdd/scripts/aws-price.mjs *)",
    // 判断を対策から受容か見送りに変えたときの、実装の Issue の閉じ方（not planned と理由のコメント。L411）
    'Bash(gh issue close * --reason "not planned" --comment *)',
  ],
};
/** infra の Bash と Read の deny（L302）: state を書き換える・値を表示する terraform、承認と設定の変更、gh api の書き込み、aws、値と plan のファイル */
const TERRAFORM_DENY = [
  "import",
  "state",
  "force-unlock",
  "taint",
  "untaint",
  "refresh",
  "workspace",
  "console",
  "login",
  "output",
  "show",
].flatMap((c) => [
  `Bash(terraform ${c} *)`,
  `Bash(terraform * ${c} *)`,
  // 引数の無い形（-chdir を付けた形を含む）
  `Bash(terraform ${c})`,
  `Bash(terraform * ${c})`,
]);
const GH_API_WRITE_DENY = [
  "-X",
  "--method",
  "-f",
  "-F",
  "--field",
  "--raw-field",
  "--input",
].flatMap((f) => [`Bash(gh api ${f}*)`, `Bash(gh api * ${f}*)`]);
const INFRA_DENY = [
  "Bash(terraform apply)",
  "Bash(terraform destroy)",
  ...TERRAFORM_DENY,
  "Bash(terraform init *-migrate-state*)",
  "Bash(terraform * init *-migrate-state*)",
  "Bash(terraform init *-force-copy*)",
  "Bash(terraform * init *-force-copy*)",
  "Bash(gh secret set *)",
  "Bash(gh variable set *)",
  "Bash(gh variable delete *)",
  "Bash(gh workflow run *)",
  "Bash(gh run rerun *)",
  "Bash(gh api *pending_deployments*)",
  "Bash(gh api *deployment_protection_rule*)",
  ...GH_API_WRITE_DENY,
  "Bash(aws *)",
  // 稼働環境への負荷は、上限の検査を経た試験の workflow の実行だけにする（手元の k6 を対話で許可させない。L353）
  "Bash(k6)",
  "Bash(k6 *)",
  "Read(**/*.tfvars)",
  "Read(**/*.tfplan)",
  "Read(**/.terraform/**)",
  "Read(**/backend.hcl)",
];
/** fe・be に共通の Edit の deny: 構成規約、依存とビルド・試験の設定、入力の取り出し先 */
const CONFIG_DENY = [
  "Edit(CLAUDE.md)",
  "Edit(package.json)",
  "Edit(package-lock.json)",
  "Edit(tsconfig*.json)",
  "Edit(biome.json)",
  "Edit(vite.config.*)",
  "Edit(vitest.config.*)",
  "Edit(playwright.config.*)",
  "Edit(.ccsdd/inputs/**)",
];
/** fe の Edit の deny（app も同じ。L473） */
const FE_DENY = [
  ...CONFIG_DENY,
  "Edit(scripts/**)",
  "Edit(src/test/**)",
  "Edit(src/api/schema.d.ts)",
  "Edit(src/mock/**)",
];
/** 種類ごとの Edit の deny: 検査のコマンド、試験の基盤、雛形の部品（雛形の構成規約の「雛形が持つファイル」） */
const EXTRA_DENY = {
  fe: FE_DENY,
  app: FE_DENY,
  be: [...CONFIG_DENY, "Edit(scripts/**)", "Edit(test/contract.ts)", "Edit(test/fixtures/**)"],
  // 構成規約と入力の取り出し先（L282）。依存とビルド・試験の設定は infra に無い
  infra: ["Edit(CLAUDE.md)", "Edit(.ccsdd/inputs/**)", ...INFRA_DENY],
};

/** Bash(<pattern>) の一致: * は任意の文字列。末尾の「 *」が唯一の * なら、引数なしのコマンドにも一致する */
function bashMatcher(rule: string): ((cmd: string) => boolean) | undefined {
  const m = /^Bash\((.*)\)$/.exec(rule);
  if (!m) return undefined;
  const pattern = (m[1] ?? "").replace(/:\*$/, " *");
  const escapeRe = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  const body = pattern.split("*").map(escapeRe).join(".*");
  const stars = pattern.split("*").length - 1;
  const bare = stars === 1 && pattern.endsWith(" *") ? `|${escapeRe(pattern.slice(0, -2))}` : "";
  const re = new RegExp(`^(?:${body}${bare})$`);
  return (cmd) => re.test(cmd);
}

const matchers = (rules: string[]) =>
  rules.map(bashMatcher).filter((f): f is (cmd: string) => boolean => f !== undefined);
const deniedIn = (s: Settings, cmd: string) => matchers(s.permissions.deny).some((f) => f(cmd));
const allowedIn = (s: Settings, cmd: string) => matchers(s.permissions.allow).some((f) => f(cmd));
const denied = (cmd: string) => deniedIn(settings, cmd);
const allowed = (cmd: string) => allowedIn(settings, cmd);
const sorted = (xs: string[]) => [...xs].sort();

/**
 * deny の Edit(<pattern>) が、リポジトリのルートで起動したときのルートからの相対パスに一致するか。
 * 公式ドキュメント（permissions の「How path patterns match」）の規則を写したもの:
 * ファイル名だけのパターンはどの深さにも一致し、ディレクトリ名 1 つの `<名前>/**` は deny ではどの深さの同名のディレクトリにも一致し、
 * それ以外の相対のパターンは起動したディレクトリからのパスに一致する。`//`・`~/` で始まるパターンはリポジトリの中のパスに当てない
 */
function editDenyMatcher(rule: string): ((path: string) => boolean) | undefined {
  const m = /^Edit\((.*)\)$/.exec(rule);
  if (!m) return undefined;
  const pattern = (m[1] ?? "").replace(/^\.\//, "");
  if (pattern.startsWith("//") || pattern.startsWith("~/")) return () => false;
  const glob = (g: string) =>
    new RegExp(
      `^${g
        .split("**")
        .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
        .join(".*")}$`,
    );
  if (!pattern.includes("/")) {
    const re = glob(pattern);
    return (path) => re.test(path.split("/").pop() ?? "");
  }
  const dir = /^([^/*]+)\/\*\*$/.exec(pattern);
  if (dir)
    return (path) =>
      path
        .split("/")
        .slice(0, -1)
        .includes(dir[1] ?? "");
  const re = glob(pattern);
  return (path) => re.test(path);
}
const editDeniedIn = (s: Settings, path: string) =>
  s.permissions.deny.map(editDenyMatcher).some((f) => f?.(path) === true);

describe("settings.json の Bash の規則", () => {
  it.each([
    "gh pr merge 1",
    "git push -f origin stage-1",
    "git push origin stage-1 -f",
    "git push --force origin stage-1",
    "git push --force-with-lease origin stage-1",
    "git push origin stage-1 --force-with-lease",
    "git push -uf origin stage-1",
    "git push -fu origin stage-1",
    "git push origin stage-1 -uf",
    "git push -vf origin stage-1",
    "git push -uvf origin stage-1",
    "git push origin +stage-1",
    "git push --delete origin stage-1",
    "git push origin --delete stage-1",
    "git push -d origin stage-1",
    "git push origin -d stage-1",
    "terraform apply",
    "terraform apply -auto-approve",
    "terraform -chdir=infra apply",
    "terraform destroy",
    "gh repo delete k3-ccsdd-ecosystem/todo-spec",
    "gh release delete v1",
    "gh secret delete TOKEN",
    "gh api -X DELETE repos/a/b",
    "gh api repos/a/b -X DELETE",
    "gh api repos/a/b --method=DELETE",
  ])("deny: %s", (cmd) => {
    expect(denied(cmd)).toBe(true);
  });

  it.each([
    "git push",
    "git push -u origin stage-1",
    "git push origin stage-1",
    "git push -u origin feature/x-fix",
    "git push origin HEAD:refs/heads/stage-1",
    "git push origin stage-1 --follow-tags",
    "git commit -m 'docs: 1-3 企画書'",
    "gh pr create --base main --head stage-1 --title 'GATE-1: 追求判定' --body-file .ccsdd/runs/pr-body-gate-1.md",
    "gh issue create --title 'US-2: 受け入れ条件の追加'",
    "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 1 --no-write",
    "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 1 --subitem 1-6",
    "git fetch origin main",
    "git switch --no-track -c stage-2 origin/main",
    "git show origin/main:gates/gate-1.md",
    "git ls-files docs/01-planning",
    "git ls-tree origin/main gates/",
    "git log --oneline -5 -- gates/gate-1.md",
    "gh pr checks stage-1",
    "gh run view 123",
    // 影響の一覧: 取得したコミットの中の検索と、変更の Issue へのコメント（本文は .ccsdd/runs/impact- のファイルからだけ。L440）
    'git grep -n -w -F "CST-5" 0123456789abcdef0123456789abcdef01234567 -- docs/',
    "gh issue comment 12 --body-file .ccsdd/runs/impact-12.md",
    // 止めた製品の再開: ほかのリポジトリの core.lock と core の変更履歴を読み、祖先かを確かめる（L441）
    "git fetch https://github.com/k3-ccsdd-ecosystem/core.git main",
    "git show FETCH_HEAD:core.lock",
    "git log --oneline -1 0123456789abcdef0123456789abcdef01234567..89abcdef0123456789abcdef0123456789abcdef",
    "ls docs/01-planning",
    "ls",
    "pwd",
    "terraform init",
    "terraform fmt -check",
    "terraform validate",
    "terraform plan -out=plan.tfplan",
    "npm test",
  ])("allow かつ deny でない: %s", (cmd) => {
    expect(denied(cmd)).toBe(false);
    expect(allowed(cmd)).toBe(true);
  });

  it("末尾が「:*」の Bash の規則を使わない（旧記法の前方一致として読まれ、「:」が文字として扱われない）", () => {
    const all = [...settings.permissions.allow, ...settings.permissions.deny];
    expect(all.filter((r) => r.startsWith("Bash(") && r.endsWith(":*)"))).toEqual([]);
  });

  it("Read・Edit の規則に否定（!）を使わない（deny の中で否定しても読み書きを戻せない）", () => {
    const all = [...settings.permissions.allow, ...settings.permissions.deny];
    expect(all.filter((r) => /^(Read|Edit)\(!/.test(r))).toEqual([]);
  });

  it("Edit の deny は配布物・CI・ruleset・AI 設定・core.lock を守り、.ccsdd/runs/ は書ける", () => {
    const deny = settings.permissions.deny;
    // sync-core.ts の MAPPINGS で .ccsdd/ の下に配るディレクトリをすべて守る
    for (const dir of ["gate-checker", "templates", "docs", "scripts"]) {
      expect(deny).toContain(`Edit(.ccsdd/${dir}/**)`);
    }
    expect(deny).toContain("Edit(.github/workflows/**)");
    expect(deny).toContain("Edit(.github/rulesets/**)");
    expect(deny).toContain("Edit(.claude/**)");
    expect(deny).toContain("Edit(core.lock)");
    // ディレクトリ全体の deny は否定（!）で部分的に戻せないため、.ccsdd/** を deny しない
    expect(deny).not.toContain("Edit(.ccsdd/**)");
  });
});

describe("雛形の種類ごとの settings（L95）", () => {
  it("app は fe の settings から API の型の生成の許可だけを外したもの。ほかの allow、deny、項目は fe と同じ（L473）", () => {
    const fe = SETTINGS.fe;
    expect(fe.permissions.allow).toContain(GENERATE_API_ALLOW);
    expect(SETTINGS.app).toEqual({
      ...fe,
      permissions: {
        ...fe.permissions,
        allow: fe.permissions.allow.filter((r) => r !== GENERATE_API_ALLOW),
      },
    });
    expect(allowedIn(SETTINGS.app, "npm run generate:api")).toBe(false);
    expect(allowedIn(SETTINGS.fe, "npm run generate:api")).toBe(true);
  });

  it.each(["fe", "be", "infra", "app"] as const)(
    "%s は spec の allow と deny に、その種類の分だけを足したもの",
    (type) => {
      const { allow, deny } = SETTINGS[type].permissions;
      expect(sorted(allow)).toEqual(sorted([...settings.permissions.allow, ...EXTRA_ALLOW[type]]));
      expect(sorted(deny)).toEqual(sorted([...settings.permissions.deny, ...EXTRA_DENY[type]]));
      expect(new Set(allow).size).toBe(allow.length);
      expect(new Set(deny).size).toBe(deny.length);
    },
  );

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 共通の deny が allow の追加で崩れない",
    (type) => {
      const s = SETTINGS[type];
      for (const cmd of [
        "gh pr merge 1",
        "git push -f origin stage-3",
        "git push origin --delete issue-7",
        "gh api -X DELETE repos/a/b",
      ]) {
        expect(deniedIn(s, cmd)).toBe(true);
      }
    },
  );

  it.each([
    ["fe", "gh label list --search stage-3"],
    ["fe", "gh label create stage-3 --description 段階3"],
    ["fe", "gh issue reopen 12 --comment 'US-1-AC2 の修正点'"],
    ["fe", "npm run build"],
    ["fe", "npm run e2e"],
    ["fe", "npm run generate:api"],
    // app は fe と同じ（API の型の生成を除く。L473）
    ["app", "gh label create stage-3 --description 段階3"],
    ["app", "gh issue reopen 12 --comment 'US-1-AC2 の修正点'"],
    ["app", "npm run build"],
    ["app", "npm run e2e"],
    ["be", "gh label list"],
    ["be", "gh label create stage-5"],
    ["be", "gh issue reopen 3"],
    ["be", "npm run build"],
    ["be", "npm run contract"],
    // 固定先の読み方（docs/reference/process/common.md の「入力の固定」、L86）と作業ブランチの取り込み（L93）は共通の allow で足りる
    [
      "fe",
      "git fetch https://github.com/k3-ccsdd-ecosystem/todo-spec.git 0123456789abcdef0123456789abcdef01234567",
    ],
    ["fe", "git show 0123456789abcdef0123456789abcdef01234567:docs/02-ux/mvp.md"],
    [
      "fe",
      "git ls-tree -r --name-only 0123456789abcdef0123456789abcdef01234567 -- docs/02-ux/stories",
    ],
    // 3-8 の対象コミットの求め方と一致の確かめ方（L131）は共通の allow で足りる
    [
      "fe",
      "git log -1 --format=%H -- . ':(exclude).ccsdd' ':(exclude).claude' ':(exclude)core.lock' ':(exclude).github' ':(exclude)gates' ':(exclude)README.md' ':(exclude)CLAUDE.md' ':(exclude)docs/03-ui/evaluation.md' ':(exclude)docs/03-ui/components.md' ':(exclude)docs/03-ui/data-requirements.md' ':(exclude)docs/06-integration'",
    ],
    [
      "fe",
      "git diff --name-only 0123456789abcdef0123456789abcdef01234567 -- . ':(exclude).ccsdd' ':(exclude).claude' ':(exclude)core.lock' ':(exclude).github' ':(exclude)gates' ':(exclude)README.md' ':(exclude)CLAUDE.md' ':(exclude)docs/03-ui/evaluation.md' ':(exclude)docs/03-ui/components.md' ':(exclude)docs/03-ui/data-requirements.md' ':(exclude)docs/06-integration'",
    ],
    [
      "be",
      "git fetch https://github.com/k3-ccsdd-ecosystem/todo-fe.git 0123456789abcdef0123456789abcdef01234567",
    ],
    ["be", "git pull --ff-only origin stage-5"],
    ["be", "git push -u origin issue-7"],
    // 実装ループの依頼の取り込みの行の検査の入力（足す allow は無い。L434）
    ["be", "gh issue view 4 --json number,title,body,comments"],
    ["be", "gh issue view 27 --json number,title,state,url"],
    ["fe", "gh issue view 4 --json number,title,body,comments"],
    ["fe", "gh issue view 27 --json number,title,state,url"],
    // 実装ループが取り込む依頼の Issue の所有者の決定のコメントを読む（足す allow は無い。L451）
    ["be", "gh issue view 27 --json comments"],
    ["fe", "gh issue view 27 --json comments"],
    [
      "be",
      "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 5 --root . --pr-body .ccsdd/runs/pr-body-issue-4.md --issue .ccsdd/runs/issue-pr-body-4.json --request-issues .ccsdd/runs/request-issues-4.json --defs-ref origin/stage-5",
    ],
    // 7-2 の固定先の読み方と、7-4 の入力の取り出しと判定者の既定（L282）
    [
      "infra",
      "git fetch https://github.com/k3-ccsdd-ecosystem/todo-fe.git 0123456789abcdef0123456789abcdef01234567",
    ],
    ["infra", "git show 0123456789abcdef0123456789abcdef01234567:docs/06-integration/inputs.md"],
    [
      "infra",
      "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 7 --export-inputs .ccsdd/inputs",
    ],
    ["infra", "gh pr list --state merged --search 0123456"],
    ["infra", "git push -u origin stage-7"],
    // 段階 8 の IaC の検査、plan、連携の設定の読み取り、実行の結果の読み取り（L302）
    ["infra", "terraform version"],
    ["infra", "terraform fmt -check -recursive"],
    ["infra", "terraform providers lock -platform=linux_amd64"],
    ["infra", "tflint"],
    ["infra", "tflint --recursive"],
    // 手元の tflint を CI の terraform-check と同じ単位で実行する形（L324）
    ["infra", "tflint --init"],
    ["infra", "tflint --chdir=envs/dev --config=../../.tflint.hcl --call-module-type=local"],
    ["infra", "tflint --chdir=modules/network --config=../../.tflint.hcl"],
    // 段階 9 の監視のモジュールの tflint（段階 9 で足す許可は無い。L341）
    ["infra", "tflint --chdir=observability/apm --config=../../.tflint.hcl"],
    ["infra", "gh secret list --env production"],
    ["infra", "gh variable list --repo example-org/todo-infra"],
    ["infra", "gh api repos/example-org/todo-infra/environments"],
    ["infra", "gh api repos/example-org/todo-infra/environments/production --jq .protection_rules"],
    [
      "infra",
      "gh api repos/example-org/todo-infra/actions/permissions/fork-pr-contributor-approval",
    ],
    ["infra", "gh run list --workflow deploy.yml --limit 5 --json databaseId,headSha,conclusion"],
    ["infra", "gh run view 123 --json jobs,conclusion,headSha"],
    // 段階 10 の試験の実行の結果と 1 つの job のログの読み取り、不具合の依頼と Issue の状態（段階 10 で足す allow は無い。L353）
    [
      "infra",
      "gh run list --workflow system-test.yml --branch main --limit 100 --json databaseId,displayTitle,conclusion,createdAt,url",
    ],
    ["infra", "gh run view 123 --json jobs,conclusion,displayTitle,createdAt,url"],
    ["infra", "gh run view 123 --log --job 456"],
    [
      "infra",
      "gh issue create --repo example-org/todo-be --title 'TST-1: 一覧の取得が 500 を返す' --body-file .ccsdd/runs/issue-body-request-10-6-TST-1.md",
    ],
    ["infra", "gh issue view 7 --repo example-org/todo-be --json number,title,state,url"],
    [
      "infra",
      "gh issue list --repo example-org/todo-be --state open --search TST-1 --json number,title",
    ],
    // 8-4 のラベルと 8-8 の Issue の再オープン（be・fe と同じ）と、環境のディレクトリを -chdir で指す形（L302）
    ["infra", "gh label list --search stage-8"],
    ["infra", "gh label create stage-8"],
    ["infra", "gh issue reopen 3 --comment 'apply の不合格'"],
    ["infra", "terraform -chdir=envs/poc init -backend=false"],
    ["infra", "terraform -chdir=envs/poc init -backend-config=backend.hcl"],
    ["infra", "terraform -chdir=envs/poc fmt -check"],
    ["infra", "terraform -chdir=envs/poc validate"],
    ["infra", "terraform -chdir=envs/poc plan -lock=false -input=false"],
    [
      "infra",
      "terraform -chdir=envs/poc providers lock -platform=linux_amd64 -platform=darwin_arm64",
    ],
    // 段階 11 の単価の取得（L368）、スキャンの結果と apply・試験の実行の読み取り、依頼と Issue（足す allow は単価の取得だけ）
    ["infra", "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1"],
    [
      "infra",
      "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1 --match TermType=OnDemand 'Instance Type=t3.micro' --match 'usageType=APN1-EBS:VolumeUsage.gp3'",
    ],
    ["infra", "gh run list --workflow ci.yml --branch main --limit 1 --json databaseId,url"],
    ["infra", "gh run list --workflow apply.yml --branch main --limit 10 --json databaseId,url"],
    // 11-7 の稼働環境を変えた実行の読み取り（attempt と startedAt で読む。足す allow は無い。L416）
    [
      "infra",
      "gh run list --workflow apply.yml --branch main --limit 100 --json databaseId,headSha,conclusion,attempt,startedAt,url",
    ],
    [
      "infra",
      "gh run list --workflow deploy.yml --branch main --limit 100 --json databaseId,headSha,conclusion,attempt,startedAt,url",
    ],
    ["infra", "gh run view 123 --json jobs,conclusion,headSha,attempt,startedAt,url"],
    [
      "infra",
      "gh issue create --title 'THR-1: 配信にレートの制限を置く' --label stage-11 --body-file .ccsdd/runs/issue-body-11-5-waf.md",
    ],
    ["infra", "gh pr view 12 --repo example-org/todo-be --json url,state"],
    // 段階 12 のデプロイの実行と承認の履歴の読み取り（足す allow は承認の履歴だけ。L380）
    [
      "infra",
      "gh run list --workflow deploy.yml --branch main --limit 20 --json databaseId,displayTitle,headSha,status,conclusion,attempt,startedAt,url",
    ],
    ["infra", "gh run view 123 --attempt 2 --json jobs,conclusion,headSha,attempt,startedAt"],
    ["infra", "gh api repos/example-org/todo-infra/actions/runs/123/approvals"],
    // アプリのリポジトリの段階 12 の開始、3-2 の固定先、ビルドしたコミットの判定記録、リリース記録の PR（足す allow は無い。L494）
    ["app", "git show origin/main:gates/gate-7.md"],
    ["app", "git show 0123456789abcdef0123456789abcdef01234567:docs/02-ux/mvp.md"],
    ["app", "git show 0123456789abcdef0123456789abcdef01234567:gates/gate-12.md"],
    ["app", "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 12 --subitem 12-3"],
    ["app", "git push -u origin stage-12"],
    ["app", "gh pr view stage-12 --json state --jq .state"],
    [
      "app",
      'gh pr create --base main --head stage-12 --title "docs: 12-3 リリース記録" --body-file .ccsdd/runs/pr-body-12-3.md',
    ],
    // 既にある PR の本文の差し替え（L398）
    ["fe", "gh pr edit 21 --body-file .ccsdd/runs/pr-body-issue-12.md"],
    ["be", "gh pr edit 7 --body-file .ccsdd/runs/pr-body-issue-3.md"],
    ["infra", "gh pr edit 40 --body-file .ccsdd/runs/pr-body-issue-31.md"],
    // 判断の変更での実装の Issue の閉じ方（L411）
    [
      "infra",
      'gh issue close 31 --reason "not planned" --comment "THR-2 の判断を対策から受容に変えた（判断記録のコミット 0123456）"',
    ],
    // 影響の一覧の検索とコメント（全種類。L440）と、7-2 の戻さない決まりの祖先の確かめ（足す allow は無い。L439）
    ["fe", 'git grep -n -w -F "SCR-2" 0123456789abcdef0123456789abcdef01234567 -- docs/'],
    ["be", "gh issue comment 7 --body-file .ccsdd/runs/impact-7.md"],
    ["infra", 'git grep -n -w -F "NFR-24" 0123456789abcdef0123456789abcdef01234567 -- docs/'],
    ["infra", "gh issue comment 40 --body-file .ccsdd/runs/impact-40.md"],
    [
      "infra",
      "git log --oneline -1 0123456789abcdef0123456789abcdef01234567..89abcdef0123456789abcdef0123456789abcdef",
    ],
  ] as const)("%s の allow かつ deny でない: %s", (type, cmd) => {
    expect(deniedIn(SETTINGS[type], cmd)).toBe(false);
    expect(allowedIn(SETTINGS[type], cmd)).toBe(true);
  });

  it.each([
    ["fe", "npm run contract"],
    // app は API の型の生成と、be・infra だけの操作を許可しない（L473）
    ["app", "npm run generate:api"],
    ["app", "npm run contract"],
    ["app", "tflint"],
    ["app", "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1"],
    ["app", "gh api repos/a/b/actions/runs/1/approvals"],
    // アプリのビルドと起動は所有者が行う（L494）
    ["app", "npm run package"],
    ["app", "npm start"],
    ["be", "npm run e2e"],
    ["be", "npm run generate:api"],
    ["spec", "gh label create stage-3"],
    ["spec", "gh issue reopen 1"],
    ["spec", "npm run build"],
    // 依存の導入とビルドは infra に無い
    ["infra", "npm run build"],
    // environment と承認の設定のほかの GET は許可しない（L302 に無い）
    ["infra", "gh api repos/example-org/todo-infra/actions/secrets"],
    ["spec", "tflint"],
    ["fe", "gh secret list"],
    ["be", "gh api repos/a/b/environments"],
    // 単価の取得は infra のスクリプトだけ。汎用の通信とほかの種類には許さない（L359、L368）
    ["spec", "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1"],
    ["fe", "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1"],
    ["be", "node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1"],
    ["infra", "node .ccsdd/scripts/run-stage.sh"],
    ["infra", "curl https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json"],
    // 承認の履歴の allow は読み取りの形だけ。jq の加工、ほかの実行の情報、ほかの種類には許さない（L380）
    ["infra", "gh api repos/example-org/todo-infra/actions/runs/123/approvals --jq .[].user.login"],
    ["infra", "gh api repos/example-org/todo-infra/actions/runs/123/attempts/2"],
    ["infra", "gh api repos/example-org/todo-infra/actions/runs/123/logs"],
    ["fe", "gh api repos/a/b/actions/runs/1/approvals"],
    ["be", "gh api repos/a/b/actions/runs/1/approvals"],
    ["spec", "gh api repos/a/b/actions/runs/1/approvals"],
    // PR の本文の差し替えは .ccsdd/runs/pr-body-issue- のファイルからだけ。ほかの本文の渡し方、ほかの変更、spec には許さない（L398）
    ["fe", "gh pr edit 21 --body 本文"],
    ["fe", "gh pr edit 21 --body-file body.md"],
    ["be", "gh pr edit 7 --body-file .ccsdd/runs/issue-3.json"],
    ["infra", "gh pr edit 40 --body-file .ccsdd/runs/pr-body-31.md"],
    ["infra", "gh pr edit 40 --title 題"],
    ["fe", "gh pr edit 21 --add-label stage-3"],
    ["spec", "gh pr edit 2 --body-file .ccsdd/runs/pr-body-issue-1.md"],
    // Issue を閉じるのは infra の not planned と理由のコメントの形だけ（L411）
    ["infra", "gh issue close 31"],
    ["infra", "gh issue close 31 --comment 理由"],
    ["infra", 'gh issue close 31 --reason completed --comment "理由"'],
    ["infra", "gh issue close 31 --reason 'not planned' --comment 理由"],
    ["fe", 'gh issue close 12 --reason "not planned" --comment "理由"'],
    ["be", 'gh issue close 3 --reason "not planned" --comment "理由"'],
    ["spec", 'gh issue close 1 --reason "not planned" --comment "理由"'],
    // Issue へのコメントは .ccsdd/runs/impact- のファイルから本文を渡す形だけ。ほかの本文の渡し方と置き場には許さない（L440）
    ["spec", "gh issue comment 12 --body 本文"],
    ["spec", "gh issue comment 12"],
    ["fe", "gh issue comment 12 --body-file body.md"],
    ["be", "gh issue comment 7 --body-file .ccsdd/runs/pr-body-issue-7.md"],
    ["infra", "gh issue comment 40 --edit-last --body 本文"],
  ] as const)("%s の allow に無い: %s", (type, cmd) => {
    expect(allowedIn(SETTINGS[type], cmd)).toBe(false);
  });

  it.each([
    // apply と destroy（引数なしを含む）と、state を書き換える・値を表示する terraform のコマンド
    "terraform apply",
    "terraform destroy",
    "terraform apply -auto-approve",
    "terraform -chdir=envs/production apply",
    "terraform state list",
    "terraform -chdir=envs/production state rm module.x",
    "terraform import aws_s3_bucket.x name",
    "terraform force-unlock 1234",
    "terraform output",
    "terraform output -json",
    "terraform -chdir=envs/production output -raw role_arn",
    "terraform show",
    "terraform show plan.tfplan",
    "terraform console",
    "terraform workspace select prod",
    "terraform refresh",
    "terraform taint aws_instance.x",
    "terraform login",
    "terraform init -migrate-state",
    "terraform init -backend-config=backend.hcl -migrate-state",
    "terraform -chdir=bootstrap init -force-copy",
    // -chdir の形の allow（L302）を足しても、-chdir の形の危険なコマンドは deny に一致する
    "terraform -chdir=envs/poc apply",
    "terraform -chdir=envs/poc apply -auto-approve",
    "terraform -chdir=envs/poc destroy",
    "terraform -chdir=envs/poc state rm x",
    "terraform -chdir=envs/poc init -migrate-state",
    "terraform -chdir=envs/poc output -json",
    "terraform -chdir=envs/poc import a b",
    // 引数の無い形
    "terraform -chdir=envs/poc show",
    "terraform -chdir=envs/poc console",
    "terraform -chdir=envs/poc output",
    // secret・変数・environment の設定、workflow の起動と再実行、保留中のデプロイの承認
    "gh secret set AWS_ROLE_ARN",
    "gh variable set AWS_REGION --body ap-northeast-1",
    "gh variable delete AWS_REGION",
    "gh workflow run deploy.yml --ref main -f environment=production",
    "gh run rerun 123",
    "gh api repos/a/b/actions/runs/1/pending_deployments",
    "gh api repos/a/b/actions/runs/1/deployment_protection_rule",
    // gh api の書き込み
    "gh api -X PUT repos/a/b/environments/production",
    "gh api repos/a/b/environments/production -X PUT",
    "gh api repos/a/b/environments/production --method PUT",
    "gh api repos/a/b/environments/production --method=PUT",
    "gh api repos/a/b/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors",
    "gh api repos/a/b/environments/production -F wait_timer=0",
    "gh api repos/a/b/environments/production --field wait_timer=0",
    "gh api repos/a/b/environments/production --raw-field x=y",
    "gh api repos/a/b/environments/production --input body.json",
    // 承認の履歴の allow（L380）を足しても、その宛先への書き込みと保留中のデプロイの承認は deny に一致する
    "gh api -X POST repos/a/b/actions/runs/1/approvals",
    "gh api repos/a/b/actions/runs/1/approvals -X POST",
    "gh api repos/a/b/actions/runs/1/approvals --method POST",
    "gh api repos/a/b/actions/runs/1/approvals --method=POST",
    "gh api repos/a/b/actions/runs/1/approvals -f state=approved",
    "gh api repos/a/b/actions/runs/1/approvals -F environment_ids[]=1",
    "gh api repos/a/b/actions/runs/1/approvals --field state=approved",
    "gh api repos/a/b/actions/runs/1/approvals --raw-field state=approved",
    "gh api repos/a/b/actions/runs/1/approvals --input body.json",
    "gh api repos/a/b/actions/runs/1/pending_deployments -f state=approved",
    "gh api repos/a/b/actions/runs/1/pending_deployments -X POST --input approve.json",
    // aws CLI
    "aws sts get-caller-identity",
    "aws s3 ls",
    // 手元の k6（試験は workflow の実行だけ。L353）と、試験の workflow の起動
    "k6",
    "k6 run docs/10-system-test/integration.js",
    "k6 inspect --execution-requirements docs/10-system-test/load/TST-2.js",
    "gh workflow run system-test.yml --ref main -f environment=production -f test=integration",
  ])("infra の deny: %s", (cmd) => {
    expect(deniedIn(SETTINGS.infra, cmd)).toBe(true);
  });

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 依存の導入（npm ci、npm install）を許可しない",
    (type) => {
      for (const cmd of ["npm ci", "npm install", "npm install left-pad", "npm i left-pad"]) {
        expect(allowedIn(SETTINGS[type], cmd)).toBe(false);
      }
    },
  );

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: git rm・git mv・rm・mv を許可しない（skill は報告して止まり、所有者が消すか移す。L452）",
    (type) => {
      for (const cmd of [
        "git rm e2e/steps/world.ts",
        "git rm -r e2e/steps",
        "git rm --cached src/a.ts",
        "git mv e2e/steps/world.ts e2e/steps/shared/world.ts",
        "rm e2e/steps/world.ts",
        "rm -rf e2e",
        "mv e2e/steps/world.ts e2e/steps/shared/world.ts",
      ]) {
        expect(allowedIn(SETTINGS[type], cmd)).toBe(false);
      }
    },
  );

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 人の GitHub アカウントの既定（判定者、評価者など）の参照は完全一致だけを許す。gh api のほかの呼び出しは許さない（L130、L462）",
    (type) => {
      const s = SETTINGS[type];
      expect(deniedIn(s, "gh api user --jq .login")).toBe(false);
      expect(allowedIn(s, "gh api user --jq .login")).toBe(true);
      for (const cmd of [
        "gh api user",
        "gh api user --jq .email",
        "gh api user --jq .login -X PATCH",
        "gh api repos/a/b",
      ]) {
        expect(allowedIn(s, cmd)).toBe(false);
      }
    },
  );

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 判定の skill の省略の入口のコマンドは allow かつ deny でない（L470）",
    (type) => {
      const s = SETTINGS[type];
      for (const cmd of [
        "git fetch --prune origin",
        "git ls-tree --name-only origin/main -- gates/gate-4.md gates/gate-5.md gates/gate-8.md",
        "git branch --show-current",
        "git switch gate-omitted",
        "git switch --no-track -c gate-omitted origin/main",
        "git rev-parse --verify --quiet origin/gate-omitted",
        "git pull --ff-only origin gate-omitted",
        "git log --format=%H origin/main..HEAD",
        "git pull --ff-only origin main",
        "git status --porcelain --untracked-files=all",
        "node .ccsdd/gate-checker/dist/gate-check.mjs --stage 4 --record --no-write",
        "git status --porcelain -- gates/gate-4.md gates/gate-5.md gates/gate-8.md",
        "git add gates/gate-4.md gates/gate-5.md gates/gate-8.md",
        'git commit -m "docs: 省略する段階の判定記録"',
        "git push -u origin gate-omitted",
        "gh pr view gate-omitted --json state --jq .state",
        'gh pr create --base main --head gate-omitted --title "docs: 省略する段階の判定記録" --body-file .ccsdd/runs/pr-body-gate-omitted.md',
        "gh pr checks gate-omitted",
      ]) {
        expect(deniedIn(s, cmd), cmd).toBe(false);
        expect(allowedIn(s, cmd), cmd).toBe(true);
      }
    },
  );

  it.each(["fe", "be", "infra", "app"] as const)(
    "%s: Edit の deny に、構成規約・入力の取り出し先（fe・be は依存とビルド・試験の設定も）と、共通の配布物の保護がある",
    (type) => {
      const { allow, deny } = SETTINGS[type].permissions;
      for (const rule of EXTRA_DENY[type]) expect(deny).toContain(rule);
      for (const dir of ["gate-checker", "templates", "docs", "scripts"]) {
        expect(deny).toContain(`Edit(.ccsdd/${dir}/**)`);
      }
      // --settings .claude/settings.json で渡すと、「/」始まりのパスは .claude/ を起点にする（公式ドキュメント）ため使わない
      expect(deny.filter((r) => /^(Read|Edit)\(\/[^/]/.test(r))).toEqual([]);
      expect(deny).not.toContain("Edit(.ccsdd/**)");
      expect(allow).toContain("Edit(./**)");
    },
  );

  it.each([
    // 雛形が持つファイル（構成規約の「雛形と core が持つファイル」）は編集できない
    ["fe", "scripts/e2e.ts", true],
    ["fe", "scripts/generate-api.ts", true],
    ["fe", "src/test/setup.ts", true],
    ["fe", "src/api/schema.d.ts", true],
    ["fe", "src/mock/useMockState.ts", true],
    ["fe", "src/mock/MockStatePicker.tsx", true],
    ["fe", "CLAUDE.md", true],
    ["fe", "vite.config.ts", true],
    ["app", "scripts/e2e.ts", true],
    ["app", "src/mock/useMockState.ts", true],
    ["app", "CLAUDE.md", true],
    ["app", "src/screens/SCR-1.tsx", false],
    ["be", "scripts/contract.ts", true],
    ["be", "test/contract.ts", true],
    ["be", "test/fixtures/openapi.yaml", true],
    ["be", "tsconfig.build.json", true],
    ["infra", "CLAUDE.md", true],
    ["infra", ".ccsdd/inputs/07/todo-fe/docs/06-integration/inputs.md", true],
    ["infra", ".ccsdd/templates/infra/07-nfr/requirements.md", true],
    // 段階 7 の成果物と判定記録は編集できる
    ["infra", "docs/07-nfr/requirements.md", false],
    ["infra", "docs/07-nfr/inputs.md", false],
    ["infra", "gates/gate-7.md", false],
    // 実装ループと試験の小項目が書くファイルは編集できる
    ["fe", "src/screens/SCR-1.tsx", false],
    ["fe", "src/screens/SCR-1.test.tsx", false],
    ["fe", "src/components/TodoList.tsx", false],
    ["fe", "src/api/client.ts", false],
    ["fe", "src/App.tsx", false],
    ["fe", "e2e/steps/US-1.ts", false],
    ["be", "src/routes/tasks.ts", false],
    ["be", "src/app.ts", false],
    ["be", "test/api/API-1.test.ts", false],
    ["be", "migrations/0001-tasks.sql", false],
  ] as const)("%s: Edit(%s) の deny は %s", (type, path, expected) => {
    expect(editDeniedIn(SETTINGS[type], path)).toBe(expected);
  });
});

describe("指示ファイルの範囲（L108）", () => {
  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 上位のディレクトリの .claude/CLAUDE.md（ホームの下のリポジトリでの ~/.claude/CLAUDE.md）を除き、auto memory を止める",
    (type) => {
      expect(SETTINGS[type].claudeMdExcludes).toEqual(["**/.claude/CLAUDE.md"]);
      expect(SETTINGS[type].autoMemoryEnabled).toBe(false);
    },
  );

  it("claudeMdExcludes はルートの CLAUDE.md と .claude/rules/ に一致しない（構成規約と rule は読まれ続ける）", () => {
    const glob = settings.claudeMdExcludes?.[0] ?? "";
    // 絶対パスの glob（** は 0 個以上のディレクトリ、* は 1 段の中）
    const re = new RegExp(
      `^${glob
        .split("**/")
        .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
        .join("(?:.*/)?")}$`,
    );
    expect(re.test("C:/Users/u/.claude/CLAUDE.md")).toBe(true);
    expect(re.test("/home/u/.claude/CLAUDE.md")).toBe(true);
    expect(re.test("C:/Users/u/repos/todo-fe/CLAUDE.md")).toBe(false);
    expect(re.test("C:/Users/u/repos/todo-fe/.claude/rules/commands.md")).toBe(false);
  });

  it.each(["spec", "fe", "be", "infra", "app"] as const)(
    "%s: 自リポジトリの名前を gh repo view --json で読める（ほかの gh repo の操作は許可しない）",
    (type) => {
      const s = SETTINGS[type];
      expect(allowedIn(s, "gh repo view --json nameWithOwner")).toBe(true);
      expect(allowedIn(s, "gh repo view --web")).toBe(false);
      expect(allowedIn(s, "gh repo edit --visibility private")).toBe(false);
      expect(deniedIn(s, "gh repo delete k3-ccsdd-ecosystem/todo-fe")).toBe(true);
    },
  );
});
