# core

CCSDD エコシステム（Claude Code を前提にしたスペック駆動開発）の中核リポジトリ。開発フローの各段階で使う成果物テンプレート、ID 規約、判定の完了条件と機械チェック（gate-checker）、AI 設定（rules / agents / skills / settings.json）を持ち、雛形（template-spec / fe / be / infra）と製品リポジトリへ配布する。

この README の構成:

1. 役割
2. 構成（ディレクトリと目的）
3. 雛形・製品リポジトリへの配布
4. 輸入物の取り込み（外部の skill）
5. 段階の実行
6. 開発方法（lint / test / build）
7. リポジトリの設定（ruleset、secret scanning と push protection）

## 役割

- 工程の定義を、AI と機械チェックが使える形にする（段階ごとのインプット、アウトプット、skill、完了条件）
- 成果物の形式を揃える（テンプレート、ID 規約、記法）
- 判定の前に完了条件を機械チェックし、人の判定を記録する形式を決める
- 製品リポジトリで Claude Code が使う設定と手順（rules / agents / skills / settings.json）を、雛形の種類（spec / fe / be）ごとに配る

v0.1 の対象は段階 1〜6。段階 1（企画）と段階 2（UX 設計）は spec、段階 3（UI 設計・モック）と段階 6（FE 接続・結合）は fe、段階 4（API 契約）と段階 5（BE 設計・実装）は be のリポジトリで行う。

## 構成

| パス | 目的 | 配布先（製品リポジトリ） |
|---|---|---|
| `docs/reference/process/ids.md` | ID 規約（形式、採番、参照の書き方、Issue / PR での書き方） | `.ccsdd/docs/reference/process/ids.md` |
| `docs/reference/process/gates.md` | 判定の流れ、判定記録の形式と、段階ごとの完了条件（完了条件の設計の正） | `.ccsdd/docs/reference/process/gates.md` |
| `docs/reference/tools/gate-checker.md` | gate-checker の使い方、結果の形式、規則の書き方（リファレンス） | `.ccsdd/docs/reference/tools/gate-checker.md` |
| `docs/reference/process/common.md` | 段階に共通の進め方 | `.ccsdd/docs/reference/process/common.md` |
| `docs/reference/process/stages/` | 段階ごとの小項目の対応表と書く範囲 | `.ccsdd/docs/reference/process/stages/` |
| `docs/reference/process/plan-path-criteria.md` | 計画パス（1-7）の選択基準 | `.ccsdd/docs/reference/process/plan-path-criteria.md` |
| `docs/explanation/decisions-local.md` | core で置いた暫定決定の一覧 | 配布しない |
| `docs/README.md`、`docs/explanation/overview.md`、`docs/reference/ecosystem/` | エコシステム自体の設計文書（全体構成書、機能仕様書、機能と資材の対応表）と、その索引と変更の進め方 | 配布しない |
| `templates/spec/` | spec リポジトリの成果物テンプレート（段階 1・2） | `.ccsdd/templates/spec/` |
| `templates/fe/` | fe リポジトリの成果物テンプレート（段階 3・6） | `.ccsdd/templates/fe/` |
| `templates/be/` | be リポジトリの成果物テンプレート（段階 4・5） | `.ccsdd/templates/be/` |
| `templates/common/` | 全リポジトリ共通のテンプレート（判定記録、入力記録、実装の Issue と PR の本文） | `.ccsdd/templates/common/` |
| `gate-checker/` | 完了条件の機械チェック CLI（TypeScript）。`rules/` に完了条件を宣言的に置く | `.ccsdd/gate-checker/`（`dist/` と `rules/`） |
| `claude/` | 製品リポジトリの AI 設定（rules / agents / skills） | `.claude/` |
| `claude/settings.json`、`claude/settings.fe.json`、`claude/settings.be.json` | 雛形の種類（spec / fe / be）ごとの settings（permissions） | `.claude/settings.json` |
| `vendored/<種類>/skills/<skill 名>/` | 輸入物（skills-vendored から無改変で取り込んだ外部の skill とライセンスの写し）。輸入物ごとのライセンス（輸入の記録の SPDX の識別子）に従い、core の LICENSE（MIT）の対象の外 | `.claude/skills/<skill 名>/`（種類は置き場のディレクトリ名） |
| `vendored/vendored.lock` | 輸入の記録（出所、ライセンス、ファイルごとの hash） | 配布しない |
| `scripts/run-stage.sh` | 製品リポジトリで段階の skill をヘッドレス起動する | `.ccsdd/scripts/run-stage.sh` |
| `scripts/sync-core.sh`（本体は `sync-core.ts`） | core の配布物を雛形の種類ごとに対象リポジトリへコピーし `core.lock` を書く | 配布しない（core から実行） |
| `scripts/import-vendored.ts` | 輸入物の取り込みと、輸入物と輸入の記録の照合（`--check`） | 配布しない |
| `scripts/check-spec-assets.ts` | 機能と資材の対応表（`docs/reference/ecosystem/assets.yaml`）の検査（core と、`--repo` で渡した雛形） | 配布しない |
| `.github/workflows/ci.yml` | lint / typecheck / test / build と、輸入物の照合と、対応表の検査（3 つの雛形の main を取得して渡す） | 配布しない |
| `.claude/skills/review-design-docs/` | core の作業用の skill（設計文書のレビュー。機能仕様書の F8-3） | 配布しない |

雛形の種類ごとに配るものは「配布」の節の表。

製品リポジトリの配置:

```text
<product>-<種類>/
├── CLAUDE.md             構成規約（fe・be だけ。雛形が持ち、core からは配らない）
├── .claude/              AI 設定（core の claude/ のうち、その種類に配るもの）
├── .ccsdd/               core の配布物（テンプレート、gate-checker、文書、起動スクリプト）、実行記録（runs/）、入力の取り出し先（inputs/）
├── core.lock             雛形の種類、コピー元の core のコミット、コピーしたファイルと hash
├── docs/
│   ├── 01-planning/      段階 1 の成果物（spec）
│   ├── 02-ux/            段階 2 の成果物（spec。stories/ に .feature）
│   ├── 03-ui/            段階 3 の成果物（fe）
│   ├── 04-api/           段階 4 の成果物（be）
│   ├── 05-backend/       段階 5 の成果物（be）
│   └── 06-integration/   段階 6 の成果物（fe）
└── gates/                判定記録（gate-<段階番号>.md と gate-<段階番号>.result.json）
```

- fe・be のアプリのコード、依存とビルド・試験の設定は雛形が持つ。置き場は構成規約
- `.ccsdd/runs/` と `.ccsdd/inputs/` はコミットしない（雛形の `.gitignore` に入れる）

## 配布

雛形（template-spec など）を作るとき、または製品リポジトリを core の新しい版に更新するときに、core のクローンで実行する。前提は Node.js 24 以上と git。

```bash
scripts/sync-core.sh --target ../template-fe --type fe         # 初回は雛形の種類を指定して、HEAD の内容を配布
scripts/sync-core.sh --target ../template-spec                 # 2 回目からは core.lock の種類で配布
scripts/sync-core.sh --target ../<製品>-spec --ref <コミット|タグ>  # 版を指定
scripts/sync-core.sh --target ../<製品>-spec --dry-run           # 変わるファイルの確認だけ
scripts/sync-core.sh --target ../<製品>-spec --check             # 配布先と core.lock の照合だけ
```

雛形の種類（`--type`）ごとの配布物:

| 配布物 | spec | fe | be |
|---|---|---|---|
| `claude/rules/`、`claude/agents/reviewer.md`、`claude/skills/ccsdd-gate/`、`templates/common/`、`gate-checker/` の `dist/` と `rules/`、`docs/` の `reference/process/`（工程定義書）と `reference/tools/`（`gate-checker.md`）、`scripts/run-stage.sh`、`vendored/common/skills/` | ○ | ○ | ○ |
| `claude/skills/` の段階の skill | 段階 1・2 | 段階 3・6 | 段階 4・5 |
| 輸入物（`.claude/skills/` に配る） | `vendored/spec/skills/` | `vendored/fe/skills/` | `vendored/be/skills/` |
| `claude/agents/` の工程担当の subagent | 段階 1・2 | 段階 3・6 | 段階 4・5 |
| 成果物のテンプレート | `templates/spec/` | `templates/fe/` | `templates/be/` |
| settings（`.claude/settings.json` に配る） | `claude/settings.json` | `claude/settings.fe.json` | `claude/settings.be.json` |

- 種類の決め方
  - skill: SKILL.md の `metadata.ccsdd-stage` の段階。複数の種類の段階を担当する skill（`ccsdd-inputs`、`ccsdd-issues`、`ccsdd-implement`）は、その種類すべてに配る。`ccsdd-stage` の無い skill があると配布は終了コード 2
  - subagent: frontmatter の `skills` に並ぶ skill の種類の共通部分（全種類に配る skill と、core に無い skill は数えない）。`skills` に段階の skill が無ければ全種類
  - 段階と種類の対応は `sync-core.ts` の `STAGE_TYPES`。段階 7 以降の skill と subagent は spec / fe / be に配らない
  - 輸入物: 置き場のディレクトリ名（`vendored/common/` は全種類）。SKILL.md の `metadata.ccsdd-stage` は読まない。skill 名が `claude/skills/` の skill 名と重なると配布は終了コード 2。輸入の記録（`vendored/vendored.lock`）は配らない
- `--type` の指定
  - 初回（`core.lock` が無いとき）は必須。種類を `core.lock` の `type` に記録し、2 回目からは省略できる
  - `core.lock` の `type` と違う `--type`、未知の種類は終了コード 2。種類を変えるときは、`core.lock` の `type` を書き換えてから配り直す（他の種類の配布物は、変更が無ければ削除される）
  - `type` の無い `core.lock`（種類で分ける前の版で配ったもの）は spec とみなす。配り直すと `type: "spec"` を書く
- fe・be の settings は、spec の allow と deny に次を足したもの（L95）。依存の導入（`npm ci`、`npm install`）は許可しない
  - allow: `gh label list`、`gh label create`、`gh issue reopen`、`npm run build`。fe は `npm run e2e`、`npm run generate:api`、`gh api user --jq .login`（評価者の既定。完全一致だけ。L130）、be は `npm run contract`
  - Edit の deny: `CLAUDE.md`、`package.json`、`package-lock.json`、`tsconfig*.json`、`biome.json`、`vite.config.*`、`vitest.config.*`、`playwright.config.*`、`.ccsdd/inputs/**`。fe は `scripts/**`、`src/test/**`、`src/api/schema.d.ts`、be は `scripts/**`、`test/contract.ts`、`test/fixtures/**`（検査のコマンドと試験の基盤）。fe は、加えて `src/mock/**`（雛形の部品）
- 全種類の settings は、利用者の `~/.claude/CLAUDE.md`（リポジトリがホームの下にあると、上位のディレクトリの `.claude/CLAUDE.md` として読まれる）と auto memory を読まない設定（`claudeMdExcludes: ["**/.claude/CLAUDE.md"]`、`autoMemoryEnabled: false`）を持つ（L108）
- 配るのは core の git の ref の内容（作業ツリーの未コミットの変更は配らない）
- 対象リポジトリのルートに `core.lock`（雛形の種類、core のコミット、コピーしたファイルと hash）を書く。コピーした結果は対象リポジトリでコミットする
- `core.lock` の `ref` は `--ref` の値。省略時は core の現在のブランチ名（detached HEAD ならコミット）
- core で実行権限（100755）を持つファイル（`run-stage.sh`）は、`core.lock` に `executable: true` を記録し、対象が git リポジトリなら `git add --chmod=+x` で index に 100755 で載せる（Windows の `core.filemode=false` でも落とさない）
- `--check` は書き込まずに、配布先のファイルと `core.lock` の hash・実行権限を照合する。不一致なら終了コード 1
  - 報告するもの: `core.lock` に無いファイル（`.ccsdd/runs/`、`.ccsdd/inputs/`、`.claude/settings.local.json` を除く）、無くなったファイル、対象が git リポジトリなら git の index に無いファイル（コミットに入らないため。配った直後は `git add` してから照合する）
  - 種類は `core.lock` の `type` で読む。`--type` を付けると、`core.lock` の `type` との一致も確かめる（違えば終了コード 2）
- 再実行の挙動:

| 対象リポジトリのファイル | 動作 |
|---|---|
| 無い | 追加する |
| 前回のコピーから変更されていない | core の内容に更新する |
| ローカルで変更されている、または `core.lock` に無いファイルが既にある | 更新せずに報告し、終了コード 1（`--force` で上書き） |
| core から消えた | 変更が無ければ削除する。変更があれば残して報告する |

- hash は改行を LF に揃えて計算する。対象リポジトリには `.gitattributes`（`* text=auto eol=lf`）を置く
- ローカルの改変は core へ PR して取り込み、再配布する（D5）
- ライセンス（D26）: core と雛形（template-*）は MIT（core の [LICENSE](./LICENSE)）。製品リポジトリは LICENSE を置かない（全権利保留）。sync-core は LICENSE を配らず、雛形から複製された LICENSE は製品の生成時（1-1）に削除する。輸入物（`vendored/`）は MIT の対象の外で、輸入物ごとのライセンスに従う。輸入物のフォルダのライセンスの写しは一緒に配り、製品の生成時にも消さない（L177）

## 輸入物の取り込み

外部の skill を、[skills-vendored](https://github.com/k3-ccsdd-ecosystem/skills-vendored) を経て無改変で `vendored/` に取り込み、輸入の記録 `vendored/vendored.lock` を書く（機能仕様書の F5-5、L175〜L178）。前提は Node.js 24 以上と git、skills-vendored のクローン。

```bash
node scripts/import-vendored.ts --from ../skills-vendored --ref <skills-vendored のコミット> --skill frontend-design --type fe --license Apache-2.0
npm run check-vendored   # 輸入物と輸入の記録の照合だけ（CI と同じ）
```

1. skills-vendored で skill を取り込むか上流の更新を取り込み、PR でマージする（手順は skills-vendored の README）
2. core でブランチを切り、skills-vendored の main のコミットを `--ref` に渡して取り込みスクリプトを実行する
3. `vendored/` の差分（SKILL.md の変更）を読み、PR でマージする。`ccsdd-ui-mock`（3-3）と `ccsdd-implement`（3-7）が指定する指針の節が変わったら、その指定を同じ PR で直す
4. 雛形と製品リポジトリへ配り直す（「配布」）

- `--ref` のコミットの git の内容（作業ツリーではない）から、skills-vendored の `.agents/skills/<skill 名>/` を `vendored/<種類>/skills/<skill 名>/` に写す。そのコミットに無いファイルは消し、種類を変えたときは古い置き場を消す
- `--type` は配る雛形の種類（`common` は全種類、`spec`・`fe`・`be` はその種類）。`--license` は SPDX の識別子
- 取り込まない skill（終了コード 2）: フォルダの直下にライセンスの写し（`LICENSE`、`LICENCE`、`COPYING`。拡張子付きを含む）が無い、`claude/skills/` の skill 名と重なる、skills-vendored の `skills-lock.json` に無いか上流が GitHub でない
- 輸入の記録には、skill ごとに、skill 名、種類、skills-vendored の URL（認証情報を除く）とコミット、上流（リポジトリ、ref、パス、コミット、URL、skills の CLI のフォルダの hash）、ライセンス、ファイルごとの hash（改行を LF に揃えた SHA-256）を書く
- `--check` は `vendored/` の下のファイルを輸入の記録と照合する。hash の違い、記録のファイルが無い、記録に無いファイル、ライセンスの写しの無い記録があれば終了コード 1
- 輸入物を手で変えない。改変が要るときは、上流を fork し、fork から skills-vendored に取り込む（L178）

## 段階の実行

製品リポジトリのルートで、段階の小項目を skill としてヘッドレス起動する（D23）。

```bash
bash .ccsdd/scripts/run-stage.sh <段階番号> <小項目 ID | skill 名> [プロンプト]
bash .ccsdd/scripts/run-stage.sh 1 1-3
bash .ccsdd/scripts/run-stage.sh 3 3-7 "#12"            # 実装ループは 1 回の起動で 1 つの Issue
CCSDD_DRY_RUN=1 bash .ccsdd/scripts/run-stage.sh 1 1-3   # 起動せずにコマンドを表示
```

- 実行するコマンド: `claude -p "/<skill> <小項目 ID> <プロンプト>" --model opus --setting-sources project --settings .claude/settings.json --output-format json --max-turns 50 --append-system-prompt "<ヘッドレス実行の通知>"`（`CCSDD_MODEL`、`CCSDD_MAX_TURNS` で変更できる）
  - `--max-turns` の既定は、skill の SKILL.md に `metadata.ccsdd-max-turns` があればその値（実装ループの `ccsdd-implement` は 120）、無ければ 50（L30）
  - ヘッドレス実行であること（人に質問できない、止まるときは理由を報告する）は、skill の引数に混ぜずにシステムプロンプトへの追記で伝える（L109）
- 結果 JSON を `.ccsdd/runs/<日時>-<段階>-<小項目 ID>.json` に保存し、`permission_denials`（件数と内容）と `total_cost_usd`（参考値）を要約して表示する。`.ccsdd/runs/` はコミットしない（雛形の `.gitignore` に入れる）
- claude が成功し、小項目が成果物の小項目なら、`gate-check --stage <n> --subitem <小項目 ID>` で小項目の機械チェックを行い、結果を表示する

| 終了コード | 意味 |
|---|---|
| 0 | claude が成功し、小項目の機械チェックが合格（判定の小項目と skill 名での起動は、claude の成功だけ） |
| 2 | 引数の誤り、または機械チェックを実行できない |
| 4 | claude は成功したが、小項目の機械チェックが不合格 |
| その他 | claude の終了コード（claude が失敗した） |

- `permission_denials` は終了コードに含めない。拒否があっても成果物ができたかは機械チェックで分かる。Read / Edit の deny で止めた操作は `permission_denials` に載らない
- trust dialog を承認していないディレクトリでは、起動のたびに `Ignoring <件数> permissions.allow entries from .claude/settings.json: this workspace has not been trusted.` で始まる警告が出る。警告が出ても、`--settings .claude/settings.json` で渡した allow は効く（skill の commit、push、PR の作成は拒否されない）
- 段階ごとの小項目と skill は [docs/reference/process/stages/](./docs/reference/process/stages/)、判定の流れと完了条件は [docs/reference/process/gates.md](./docs/reference/process/gates.md)、gate-checker の使い方は [docs/reference/tools/gate-checker.md](./docs/reference/tools/gate-checker.md)、ID は [docs/reference/process/ids.md](./docs/reference/process/ids.md)

## 開発方法

```bash
npm ci
npm run lint        # Biome（lint と整形の検査。Markdown は対象外）
npm run format      # Biome で整形する
npm run typecheck   # tsc
npm test            # Vitest（gate-checker と scripts）
npm run build       # gate-checker/dist/gate-check.mjs を作り直す
npm run gate-check -- --stage 2 --root gate-checker/test/fixtures/todo-pass --no-write
npm run check-vendored      # 輸入物と輸入の記録を照合する
npm run check-spec-assets   # 機能と資材の対応表を検査する（core だけ）
npm run check-spec-assets -- --repo template-spec=../template-spec --repo template-fe=../template-fe --repo template-be=../template-be   # 雛形のクローンも照らす（CI と同じ）
```

- `gate-checker/src/` を変えたら `npm run build` を実行し、`dist/` も一緒にコミットする（CI が src から作り直したものとの一致を検査する）
- 完了条件を変えるときは、先に設計 PR で [docs/reference/process/gates.md](./docs/reference/process/gates.md) を直し、実装 PR で規則（`gate-checker/rules/`）、テンプレート（`templates/`）、フィクスチャ（`gate-checker/test/fixtures/`）を合わせて直す。規則のキーを足したら [docs/reference/tools/gate-checker.md](./docs/reference/tools/gate-checker.md) も直す。テンプレートと完了条件のずれは `gate-checker/test/templates.test.ts` が検出する
- 段階を足すときは、`gate-checker/rules/stage-<n>.json`、`templates/<リポジトリ>/`、`docs/reference/process/stages/stage-<n を 2 桁>.md`、`claude/skills/` をそろえる。skill の `metadata.ccsdd-stage` と、`scripts/sync-core.ts` の `STAGE_TYPES`（段階と雛形の種類の対応）で、配る種類が決まる
- 資材（`claude/`、`templates/`、`scripts/`、`gate-checker/`、`.github/workflows/`、`.github/rulesets/`、`.claude/skills/`、`vendored/` の下のファイル）を足す・消す・移したら、[docs/reference/ecosystem/assets.yaml](./docs/reference/ecosystem/assets.yaml) を合わせて直す。雛形の資材は、雛形の実装 PR をマージしてから core で直す（CI が雛形の main と照らす）。振る舞いを変える変更の進め方は [docs/README.md](./docs/README.md) の「変更の進め方」
- コミットメッセージは「`<type>: <要約>`」（type は docs / feat / fix / chore / test / ci）
- core で置いた暫定の決定は [docs/explanation/decisions-local.md](./docs/explanation/decisions-local.md)
- PR は、CI（`lint / typecheck / test / build`）の合格を確かめてマージする。main は ruleset `main` で PR と CI の合格が要る（「リポジトリの設定」）

## リポジトリの設定

core の main の ruleset と、secret scanning と push protection は、リポジトリの設定でファイルからは効かない。所有者（リポジトリの管理者）が、core のクローンのルートで 1 回だけ適用する（L233、L234）。

| 設定 | 内容 |
|---|---|
| ruleset `main`（`.github/rulesets/main.json`） | main の削除と force push の禁止、PR の必須（承認の件数 0）、必須のステータスチェック `lint / typecheck / test / build`、bypass なし。マージの方法は 3 つとも許す |
| secret scanning と push protection | 秘密情報を含む push を GitHub が拒否する。公開リポジトリでは GitHub Secret Protection なしで使える |

```bash
gh api -X POST repos/k3-ccsdd-ecosystem/core/rulesets --input .github/rulesets/main.json
gh api repos/k3-ccsdd-ecosystem/core/rulesets --jq '.[].name'   # main が出る
gh api -X PATCH repos/k3-ccsdd-ecosystem/core -f 'security_and_analysis[secret_scanning][status]=enabled' -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled' --jq '.security_and_analysis | [.secret_scanning.status, .secret_scanning_push_protection.status]'   # ["enabled","enabled"] が出る
```

- 必須のステータスチェックの名前は、CI（`.github/workflows/ci.yml`）の job の `name`。job の名前を変えるときは、`main.json` も直して適用し直す。直さないと、どの PR もマージできなくなる
