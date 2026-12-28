# sync-core リファレンス

配布スクリプト（`scripts/sync-core.sh`。本体は `scripts/sync-core.ts`）の使い方、配布物、版の記録、照合、終了コード、再実行の挙動を示す。

結論: 配布スクリプトは、core の git の ref の内容のうち、雛形の種類（spec / fe / be / infra / app）に当たる配布物を対象リポジトリへコピーし、版の記録 `core.lock` を書く。`--check` は書き込まずに、配布先と `core.lock` を照合する。

この文書の構成（呼び出しから結果への順に読む）:

1. 使い方
2. 配布物
3. 版の記録（`core.lock`）
4. 照合（`--check`）
5. 終了コード
6. 再実行の挙動

配布を行う手順は、[core の保守](../../how-to/maintain.md) の「配布」にある。

## 1. 使い方

```bash
scripts/sync-core.sh --target ../template-fe --type fe         # 初回は雛形の種類を指定して、HEAD の内容を配布
scripts/sync-core.sh --target ../template-spec                 # 2 回目からは core.lock の種類で配布
scripts/sync-core.sh --target ../<製品>-spec --ref <コミット|タグ>  # 版を指定
scripts/sync-core.sh --target ../<製品>-spec --dry-run           # 変わるファイルの確認だけ
scripts/sync-core.sh --target ../<製品>-spec --check             # 配布先と core.lock の照合だけ
```

- 配るのは core の git の ref の内容（作業ツリーの未コミットの変更は配らない）
- `--type` の指定
  - 初回（`core.lock` が無いとき）は必須。種類を `core.lock` の `type` に記録し、2 回目からは省略できる
  - `core.lock` の `type` と違う `--type`、未知の種類は終了コード 2。種類を変えるときは、`core.lock` の `type` を書き換えてから配り直す（他の種類の配布物は、変更が無ければ削除される）
  - `type` の無い `core.lock`（種類で分ける前の版で配ったもの）は spec とみなす。配り直すと `type: "spec"` を書く

## 2. 配布物

配布スクリプトは、対象の雛形の種類（spec / fe / be / infra / app）ごとに配るものを分ける。app は、デスクトップアプリの製品のアプリのリポジトリの種類（L471）。種類の指定と記録は、機能仕様書の F5-1（core の配布）にある。

| パス | 目的 | 配布先（製品リポジトリ） | spec | fe | be | infra | app |
|---|---|---|---|---|---|---|---|
| `docs/how-to/stages/`、`docs/how-to/common.md` | 段階ごとの手順と、段階に共通の操作 | `.ccsdd/docs/how-to/stages/`、`.ccsdd/docs/how-to/common.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/process/ids.md` | ID 規約（形式、採番、参照の書き方、Issue / PR での書き方） | `.ccsdd/docs/reference/process/ids.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/process/gates.md` | 判定の流れ、判定記録の形式と、段階ごとの完了条件（完了条件の設計の正） | `.ccsdd/docs/reference/process/gates.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/process/common.md` | 段階に共通の進め方 | `.ccsdd/docs/reference/process/common.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/process/stages/` | 段階ごとの小項目の対応表と書く範囲 | `.ccsdd/docs/reference/process/stages/` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/process/plan-path-criteria.md` | 計画パス（1-7）の選択基準 | `.ccsdd/docs/reference/process/plan-path-criteria.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/tools/gate-checker.md` | gate-checker の使い方、結果の形式、規則の書き方（リファレンス） | `.ccsdd/docs/reference/tools/gate-checker.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/reference/tools/run-stage.md` | 起動スクリプトの使い方、入力、出力と終了コード（リファレンス） | `.ccsdd/docs/reference/tools/run-stage.md` | ○ | ○ | ○ | ○ | ○ |
| `docs/explanation/decisions-local.md` | core で置いた暫定決定の一覧 | 配布しない | — | — | — | — | — |
| `docs/README.md`、`docs/how-to/maintain.md`、`docs/explanation/overview.md`、`docs/reference/ecosystem/` | 文書の索引、core の保守の手順、エコシステム自体の設計文書（全体構成書、機能仕様書、機能と資材の対応表、読む場所の表、配布と取り込みと見張りのスクリプトのリファレンス、用語） | 配布しない | — | — | — | — | — |
| `templates/spec/` | spec リポジトリの成果物テンプレート（段階 1・2） | `.ccsdd/templates/spec/` | ○ | — | — | — | — |
| `templates/fe/` | fe リポジトリの成果物テンプレート（段階 3・6） | `.ccsdd/templates/fe/` | — | ○ | — | — | ○ |
| `templates/be/` | be リポジトリの成果物テンプレート（段階 4・5） | `.ccsdd/templates/be/` | — | — | ○ | — | — |
| `templates/infra/` | infra リポジトリの成果物テンプレート（段階 7） | `.ccsdd/templates/infra/` | — | — | — | ○ | ○ |
| `templates/app/` | アプリのリポジトリの成果物テンプレート（段階 12。L492） | `.ccsdd/templates/app/` | — | — | — | — | ○ |
| `templates/common/` | 全リポジトリ共通のテンプレート（判定記録、入力記録、実装の Issue と PR の本文） | `.ccsdd/templates/common/` | ○ | ○ | ○ | ○ | ○ |
| `gate-checker/` | 完了条件の機械チェック CLI（TypeScript）。`rules/` に完了条件を宣言的に置く | `.ccsdd/gate-checker/`（`dist/` と `rules/`） | ○ | ○ | ○ | ○ | ○（`rules/` は、同じ名前の app 用の規則の無いものだけ） |
| `gate-checker/rules-app/` | 種類 app にだけ配る完了条件の規則（app 用の規則。L474）。全種類の規則と同じ名前で置く | `.ccsdd/gate-checker/rules/`（同じ名前の全種類の規則の代わり） | — | — | — | — | ○ |
| `claude/` | 製品リポジトリの AI 設定（rules / agents / skills） | `.claude/` | 下の 3 行 | 下の 3 行 | 下の 3 行 | 下の 3 行 | 下の 3 行 |
| `claude/rules/`、`claude/agents/reviewer.md`、`claude/skills/ccsdd-gate/` | rule、品質担当の subagent、判定の skill | `.claude/` | ○ | ○ | ○ | ○ | ○ |
| `claude/skills/` の段階の skill | 段階の skill | `.claude/skills/` | 段階 1・2 | 段階 3・6 | 段階 4・5 | 段階 7〜12 | 段階 3・6・7〜12 |
| `claude/agents/` の工程担当の subagent | 工程担当の subagent | `.claude/agents/` | 段階 1・2 | 段階 3・6 | 段階 4・5 | 段階 7〜12 | 段階 3・6・7〜12 |
| `claude/settings.json`、`claude/settings.fe.json`、`claude/settings.be.json`、`claude/settings.infra.json`、`claude/settings.app.json` | 雛形の種類（spec / fe / be / infra / app）ごとの settings（permissions） | `.claude/settings.json` | `claude/settings.json` | `claude/settings.fe.json` | `claude/settings.be.json` | `claude/settings.infra.json` | `claude/settings.app.json` |
| `vendored/<種類>/skills/<skill 名>/` | 輸入物（skills-vendored から無改変で取り込んだ外部の skill とライセンスの写し）。輸入物ごとのライセンス（輸入の記録の SPDX の識別子）に従い、core の LICENSE（MIT）の対象の外 | `.claude/skills/<skill 名>/`（種類は置き場のディレクトリ名） | `vendored/common/skills/`、`vendored/spec/skills/` | `vendored/common/skills/`、`vendored/fe/skills/` | `vendored/common/skills/`、`vendored/be/skills/` | `vendored/common/skills/`、`vendored/infra/skills/` | `vendored/common/skills/`、`vendored/fe/skills/`、`vendored/infra/skills/`、`vendored/app/skills/` |
| `vendored/vendored.lock` | 輸入の記録（出所、ライセンス、ファイルごとの hash） | 配布しない | — | — | — | — | — |
| `scripts/run-stage.sh` | 製品リポジトリで段階の skill をヘッドレス起動する | `.ccsdd/scripts/run-stage.sh` | ○ | ○ | ○ | ○ | ○ |
| `scripts/aws-price.mjs` | AWS Price List の公開ファイルから単価の行を取り出す（段階 11。L359） | `.ccsdd/scripts/aws-price.mjs` | — | — | — | ○ | ○ |
| `scripts/sync-core.sh`（本体は `sync-core.ts`） | core の配布物を雛形の種類ごとに対象リポジトリへコピーし `core.lock` を書く | 配布しない（core から実行） | — | — | — | — | — |
| `scripts/import-vendored.ts` | 輸入物の取り込みと、輸入物と輸入の記録の照合（`--check`） | 配布しない | — | — | — | — | — |
| `scripts/check-spec-assets.ts` | 機能と資材の対応表（`docs/reference/ecosystem/assets.yaml`）の検査（core と、`--repo` で渡した雛形） | 配布しない | — | — | — | — | — |
| `scripts/watch-upstream.ts` | 外の版と脆弱性の見張り（読む場所の表 `docs/reference/ecosystem/watch-upstream.yaml` のとおりに版を読み、上流と比べ、表と実物を照らす。照らすだけのときは `--check`） | 配布しない | — | — | — | — | — |
| `scripts/watch-upstream-issues.ts` | 見張りの結果の JSON から、ラベル `検知` の core の Issue を作り、前の実行のまとめを閉じる | 配布しない | — | — | — | — | — |
| `.github/workflows/ci.yml` | lint / typecheck / test / build と、輸入物の照合と、対応表の検査（4 つの雛形の main を取得して渡す） | 配布しない | — | — | — | — | — |
| `.github/workflows/watch-upstream.yml` | 外の版と脆弱性の見張りの定期の workflow（7 つのリポジトリの main を取得して見張りのスクリプトを実行し、検知の Issue を作る） | 配布しない | — | — | — | — | — |
| `.claude/skills/review-design-docs/` | core の作業用の skill（設計文書のレビュー。機能仕様書の F8-3） | 配布しない | — | — | — | — | — |

- 種類の決め方
  - skill: SKILL.md の `metadata.ccsdd-stage` の段階。複数の種類の段階を担当する skill（`ccsdd-inputs`、`ccsdd-issues`、`ccsdd-implement`）は、その種類すべてに配る。`ccsdd-stage` の無い skill があると配布は終了コード 2
  - subagent: frontmatter の `skills` に並ぶ skill の種類の共通部分（全種類に配る skill と、core に無い skill は数えない）。`skills` に段階の skill が無ければ全種類
  - 段階と種類の対応は `sync-core.ts` の `STAGE_TYPES`（段階ごとに app のほかの 4 種類の 1 つ）。段階 7〜12 の skill と subagent は infra と app だけに配り、spec / fe / be に配らない。種類の決まっていない段階 13 以降だけの skill は、どの種類にも配らない
  - スクリプト: `sync-core.ts` の `SCRIPT_TYPES` にあるスクリプトはその種類だけに配る（`aws-price.mjs` は infra と app だけ）。無いスクリプトは全種類に配る
  - 輸入物: 置き場のディレクトリ名（`vendored/common/` は全種類）。SKILL.md の `metadata.ccsdd-stage` は読まない。skill 名が `claude/skills/` の skill 名と重なると配布は終了コード 2。輸入の記録（`vendored/vendored.lock`）は配らない
  - app（L472）: settings のほかは、上の決め方を spec / fe / be / infra の 4 種類で当てた結果に fe か infra があるファイルを、app にも配る。subagent も、4 種類の skill の種類の共通部分に当てる（fe の skill と infra の skill を両方使う subagent は、どの種類にも配らない）。`templates/app/` と `vendored/app/skills/` は、置き場のディレクトリ名のとおり app だけに配る。settings は `claude/settings.app.json` だけを配り、fe と infra の settings は配らない
  - 完了条件の規則（L474）: `gate-checker/rules-app/<名前>` は app だけに、`.ccsdd/gate-checker/rules/<名前>` へ配る。同じ名前の `gate-checker/rules/<名前>` は app に配らず、spec / fe / be / infra に配る。同じ名前の app 用の規則の無い規則は、全種類に配る。`core.lock` の `source` は、配った規則の core のパス
- settings の中身
  - fe・be の settings は、spec の allow と deny に次を足したもの。依存の導入（`npm ci`、`npm install`）は許可しない
    - allow: `gh label list`、`gh label create`、`gh issue reopen`、本文を `.ccsdd/runs/pr-body-issue-` のファイルから渡す `gh pr edit`（実装ループの PR の本文の差し替え。L398）、`npm run build`。fe は `npm run e2e`、`npm run generate:api`、be は `npm run contract`
    - Edit の deny: `CLAUDE.md`、`package.json`、`package-lock.json`、`tsconfig*.json`、`biome.json`、`vite.config.*`、`vitest.config.*`、`playwright.config.*`、`.ccsdd/inputs/**`。fe は `scripts/**`、`src/test/**`、`src/api/schema.d.ts`、be は `scripts/**`、`test/contract.ts`、`test/fixtures/**`（検査のコマンドと試験の基盤）。fe は、加えて `src/mock/**`（雛形の部品）
  - infra の settings は、spec の allow と deny に次を足したもの（L282、L302、L380、L411）。ビルド・試験のコマンドは許可しない
    - allow: `gh label list`、`gh label create`、`gh issue reopen`、本文を `.ccsdd/runs/pr-body-issue-` のファイルから渡す `gh pr edit`（be・fe と同じ）、`gh issue close <番号> --reason "not planned" --comment <理由>`（11-5 の起動し直し。L411）、`terraform -chdir=<環境のディレクトリ>` の `init`・`fmt`・`validate`・`plan`・`providers lock`、`terraform version`、`terraform providers lock`、`tflint`、`gh secret list`、`gh variable list`、environment と外部の貢献者の承認の設定の `gh api` の GET（`repos/*/environments*`、`repos/*/actions/permissions/fork-pr-contributor-approval`）、デプロイの実行の承認の履歴の `gh api` の GET（`repos/*/actions/runs/*/approvals`。段階 12 の 12-3。`--jq` などの引数を付けない形だけ）
    - Bash の deny: 引数の無い `terraform apply`・`destroy`、`terraform` の `import`・`state`・`force-unlock`・`taint`・`untaint`・`refresh`・`workspace`・`console`・`login`・`output`・`show`、`terraform init` の `-migrate-state`・`-force-copy`、`gh secret set`、`gh variable set`・`delete`、`gh workflow run`、`gh run rerun`、保留中のデプロイの承認の `gh api`、`gh api` の書き込みの引数（`-X`、`--method`、`-f`、`-F`、`--field`、`--raw-field`、`--input`）、`aws`
    - Read の deny: `**/*.tfvars`、`**/*.tfplan`、`**/.terraform/**`、`**/backend.hcl`
    - Edit の deny: `CLAUDE.md`、`.ccsdd/inputs/**`
  - app の settings は、fe の settings から `npm run generate:api` の allow だけを外したもの。ほかの allow、deny、項目は fe と同じ（L473）
  - 全種類の settings の allow は、影響の一覧を作るための、取得したコミットの中の検索（`git grep`）と、本文を `.ccsdd/runs/impact-` のファイルから渡す `gh issue comment`（変更の Issue へのコメント）を持つ（L440）
  - 全種類の settings の allow は、人の GitHub アカウントの既定（判定者、評価者など）を取る `gh api user --jq .login` を、完全一致だけで持つ（L130、L462）
  - 全種類の settings は、利用者の `~/.claude/CLAUDE.md`（リポジトリがホームの下にあると、上位のディレクトリの `.claude/CLAUDE.md` として読まれる）と auto memory を読まない設定（`claudeMdExcludes: ["**/.claude/CLAUDE.md"]`、`autoMemoryEnabled: false`）を持つ
- ライセンス: core と雛形（template-*）は MIT（core の [LICENSE](../../../LICENSE)）。製品リポジトリは LICENSE を置かない（全権利保留）。sync-core は LICENSE を配らず、雛形から複製された LICENSE は製品の生成時（1-1）に削除する。輸入物（`vendored/`）は MIT の対象の外で、輸入物ごとのライセンスに従う。輸入物のフォルダのライセンスの写しは一緒に配り、製品の生成時にも消さない

- 製品リポジトリの配置は、[段階に共通の進め方](../process/common.md) の「パスの書き方」にある
- 雛形の CI の定義（`.github/workflows/`）と、それが参照する actions の部品は配らない。CI の定義は雛形から写し、部品の版は CI の定義の中の SHA で決まる（[段階に共通の進め方](../process/common.md) の「core への追従」）

## 3. 版の記録（`core.lock`）

- 対象リポジトリのルートに `core.lock`（雛形の種類、core のコミット、コピーしたファイルと hash）を書く
- `core.lock` の `ref` は `--ref` の値。省略時は core の現在のブランチ名（detached HEAD ならコミット）
- core で実行権限（100755）を持つファイル（`run-stage.sh`）は、`core.lock` に `executable: true` を記録し、対象が git リポジトリなら `git add --chmod=+x` で index に 100755 で載せる（Windows の `core.filemode=false` でも落とさない）
- hash は改行を LF に揃えて計算する。対象リポジトリには `.gitattributes`（`* text=auto eol=lf`）を置く

## 4. 照合（`--check`）

- `--check` は書き込まずに、配布先のファイルと `core.lock` の hash・実行権限を照合する。不一致なら終了コード 1
  - 報告するもの: `core.lock` に無いファイル（`.ccsdd/runs/`、`.ccsdd/inputs/`、`.claude/settings.local.json` を除く）、無くなったファイル、対象が git リポジトリなら git の index に無いファイル（コミットに入らないため。配った直後は `git add` してから照合する）
  - 種類は `core.lock` の `type` で読む。`--type` を付けると、`core.lock` の `type` との一致も確かめる（違えば終了コード 2）

## 5. 終了コード

| 終了コード | 意味 |
|---|---|
| 0 | 配布した（ローカルで変更されたファイルが無い）。`--check` では不一致が 0 件 |
| 1 | ローカルで変更されたファイルか `core.lock` に無いファイルがあり、更新しなかった。`--check` では不一致がある |
| 2 | 引数の誤り、種類の誤り、`ccsdd-stage` の無い skill、輸入物と `claude/skills/` の skill 名の重なり |

## 6. 再実行の挙動

| 対象リポジトリのファイル | 動作 |
|---|---|
| 無い | 追加する |
| 前回のコピーから変更されていない | core の内容に更新する |
| ローカルで変更されている、または `core.lock` に無いファイルが既にある | 更新せずに報告し、終了コード 1（`--force` で上書き） |
| core から消えた | 変更が無ければ削除する。変更があれば残して報告する |
