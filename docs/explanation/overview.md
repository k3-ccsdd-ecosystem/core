# 全体構成書

CCSDD エコシステムの全体像と、構成するリポジトリの役割、リポジトリの間の関係、人と AI の分担を示す。

結論: core が工程を持って雛形と製品リポジトリへ配り、雛形がアプリの技術を持ち、製品リポジトリで AI が成果物を作って人が判定する。

この文書の構成（大きな単位から小さな単位へ、上から順に読む）:

1. 全体像
2. 部品の役割
3. 部品の関係
4. 人と AI の分担

文書で使う語の意味は [用語](../reference/ecosystem/glossary.md) にある。

## 1. 全体像

エコシステムは、配布元・雛形・管理のリポジトリと、雛形から作る製品リポジトリで構成する。core の配布物は版を記録して雛形と製品リポジトリへコピーする。AI が成果物を作り、人が判定してマージし、GitHub が検査の合格をマージの条件にする。

## 2. 部品の役割

リポジトリは、配布元・雛形・製品・管理の群に分かれる。

| 群 | リポジトリ | 役割 |
|---|---|---|
| 配布元 | core | 工程の定義、テンプレート、ID 規約、機械チェック、AI 設定、起動スクリプトを持ち、雛形と製品リポジトリへ配る |
| 配布元 | skills-vendored | 輸入する skill を、出所と hash を記録して集める（D4、D5） |
| 配布元 | actions | 各リポジトリの CI が参照する部品（D4）。雛形の種類によらない CI の検査を composite action として持ち、雛形の CI がコミットの SHA で固定して参照する（機能仕様書の F5-6。L259、L260） |
| 雛形 | template-spec | spec リポジトリ（段階 1・2）の雛形。配布物、成果物ディレクトリ、CI、ruleset の定義を持つ |
| 雛形 | template-fe、template-be、template-infra | fe、be、infra の製品リポジトリの雛形（D7） |
| 製品 | `<製品>-spec`、`<製品>-fe`、`<製品>-be`、`<製品>-infra` | 製品ごとの成果物、判定記録、実装 |
| 管理 | 管理リポジトリ | エコシステム自身の企画と検証、改善提案の Issue、上位の決定（D 系） |

- 配布元・雛形・製品は GitHub 組織 `k3-ccsdd-ecosystem` に置く（D16）
- 各段階をどのリポジトリで行うかは、工程定義書の各段階の冒頭（[docs/reference/process/stages/](../reference/process/stages/)）と D7
- core の中のディレクトリと配布先は、[sync-core リファレンス](../reference/ecosystem/sync-core.md) の「配布物」
- リポジトリの保護
  - main: 製品リポジトリと雛形は ruleset `main` と `stage`（作業ブランチ）、core と skills-vendored は ruleset `main` で守る（機能仕様書の F6-2。L233）
  - 秘密情報の push: 組織のすべてのリポジトリ（core、skills-vendored、雛形、製品）で、GitHub の secret scanning と push protection を有効にする（F4-3。L234）
  - ruleset の定義と、ruleset と設定の適用の手順は、各リポジトリにある（製品リポジトリは雛形から複製される）。適用は人が行う
- actions の部品
  - 実装する部品: 配布物と `core.lock` の照合（`core-lock`）、PR ごとの成果物と判定記録の検査（`gate-check`）、段階の実装の Issue の完了の検査（`stage-issues`）、実装の PR の本文の検査（`pr-body`）、既定のブランチ以外へマージした PR の Issue のクローズ（`close-issues`）。部品の名前は、呼び出す job の名前（必須のステータスチェックの名前）と同じ
  - 未実装の部品: CI 上の AI レビュー（F3-3 の CI での実行）、更新 bot（skills-vendored の上流の更新を PR にする。今は人が更新を確かめる。F5-5）、依存監査（依存ライブラリの脆弱性の検査）
  - 部品の入力と呼び出し方は actions の README にある

core の役割:

- 工程の定義を、AI と機械チェックが使える形にする（段階ごとのインプット、アウトプット、skill、完了条件）
- 成果物の形式を揃える（テンプレート、ID 規約、記法）
- 判定の前に完了条件を機械チェックし、人の判定を記録する形式を決める
- 製品リポジトリで Claude Code が使う設定と手順（rules / agents / skills / settings.json）を、雛形の種類（spec / fe / be / infra）ごとに配る

## 3. 部品の関係

製品リポジトリの間の受け渡し、配布の関係、core と雛形の線引きの順に示す。

### 製品リポジトリの間の受け渡し

段階 3〜7 では、fe、be、infra が前段階の成果物を、コピーせずに入力記録で固定して受け取る（D20）。

```mermaid
flowchart LR
  spec["spec（段階 1・2）"] -->|"ストーリー群、画面遷移、MVP スライス、制約一覧"| fe3["fe（段階 3）"]
  fe3 -->|"画面仕様、データ要求一覧"| be["be（段階 4・5）"]
  spec -->|"制約一覧"| be
  be -->|"openapi.yaml、動く BE、ローカル実行手順"| fe6["fe（段階 6）"]
  fe3 -.->|"同じリポジトリ"| fe6
  fe6 -->|"接続済み FE、fe の入力記録"| infra["infra（段階 7）"]
  be -->|"実行環境要件、シーケンス図"| infra
  spec -->|"制約一覧、ストーリー群"| infra
```

- infra は fe だけを渡されて固定し、be と spec のコミットは fe の入力記録から決める。段階 6 で結合を確かめた組み合わせを、そのまま受け取るため（L276）
- 段階 8 は同じ infra で、段階 7 の入力記録の fe と be のコミットをビルドしてデプロイする。インフラに載せるために要る be と fe の変更は、依頼の Issue で出し、fe の段階 6 と infra の段階 7 の再判定を経て受け取る（L289、L290）
- 段階 9 は同じ infra で、監視の SaaS（New Relic）の設定を段階 8 と同じ環境の IaC に足す。be と fe への計装は依頼の Issue で出し、段階 8 の依頼と同じ道に加えて infra の段階 8 の再判定（デプロイのやり直し）を経て受け取る（L333）

- 受け渡す成果物と受け取る小項目は、工程定義書の各段階の文書の「判定と引き渡し物」と、入力の固定の小項目（3-2、4-2、6-1、7-2）のインプットにある
- 固定先の読み方、検査、更新は、機能仕様書の F2-4（段階をまたぐ参照の固定。[functions.md](../reference/ecosystem/functions.md)）
- 前段階の成果物の変更の依頼は、工程定義書の「段階に共通の進め方」（[docs/reference/process/common.md](../reference/process/common.md)）の「前段階の成果物の変更」
  - fe の評価の修正点が spec の受け入れ条件の変更を要るときに、spec の変更から fe の再評価・再判定までを進める順序（今入れる道）と、spec への依頼を残して判定へ進む順序（見送る道）は、工程定義書の段階 3 の文書（[docs/reference/process/stages/stage-03.md](../reference/process/stages/stage-03.md)）の「受け入れ条件の変更が要る修正点」
- 段階 6 の E2E で fe が be を起動するため、fe と be の雛形は次の形をそろえる（L97）
  - be: 依存の導入と起動を決まったコマンドで行い、待ち受けるポートと許可する送り元（CORS）を設定値で受け取る。Node.js と npm のほかにミドルウェアを要らない
  - fe: BE の URL を設定値で受け取り、その URL へ API の要求を送る

### 配布の関係

core の配布物は配布スクリプト（sync-core）で雛形へコピーし、製品リポジトリは雛形から作る。製品リポジトリを作った後の core の更新は、配布スクリプトで製品リポジトリへ直接配る。外部の skill は skills-vendored に集めてから core に取り込み、core の配布物として配る。CI の部品は actions に置き、雛形の CI が SHA で参照し、CI の定義と一緒に雛形から製品リポジトリへ届く。

```mermaid
flowchart LR
  up["上流（外部の skill）"] -->|"skills の CLI"| sv["skills-vendored"]
  sv -->|"取り込み（輸入物と輸入の記録）"| core
  act["actions"] -->|"CI の部品（SHA で参照）"| tpl
  core["core"] -->|"配布（配布物と版の記録）"| tpl["雛形"]
  tpl -->|"テンプレートリポジトリからの作成"| prod["製品リポジトリ"]
  core -->|"配布（core の更新）"| prod
  prod -.->|"Issue（配布物の変更の依頼）"| core
```

| 経路 | 運ぶもの | 手段 | 行う人 |
|---|---|---|---|
| 上流 → skills-vendored | 外部の skill と、出所と hash の lockfile | skills の CLI（`npx skills add`、`npx skills update`） | 人（skills-vendored のクローンで実行） |
| skills-vendored → core | 輸入物と輸入の記録 | 取り込みスクリプト | 人（core のクローンで実行） |
| core → 雛形 | 配布物と版の記録 | 配布スクリプト | 人（core のクローンで実行） |
| actions → 雛形 | CI の部品の版（SHA） | 雛形の CI の SHA を置き換える PR | 人（雛形ごとに PR を作ってマージ） |
| 雛形 → 製品リポジトリ | 雛形のファイル | GitHub のテンプレートリポジトリからの作成 | 人（小項目 1-1、3-1、4-1、7-1） |
| core → 製品リポジトリ | 配布物と版の記録 | 配布スクリプト | 人（core のクローンで実行） |
| 製品リポジトリ → core・雛形 | 配布物の変更の依頼 | Issue | 利用者、AI |

- 配布で届くもの
  - 配布物: `.claude/`（AI 設定）と `.ccsdd/`（テンプレート、機械チェック、工程定義書、起動スクリプト）の下のファイル。一覧は [sync-core リファレンス](../reference/ecosystem/sync-core.md) の「配布物」（L22）。索引（`docs/README.md`）、`docs/how-to/maintain.md`、`docs/explanation/`、`docs/reference/ecosystem/` と core のライセンスは配らない
  - 輸入物: AI 設定の skill と同じ置き場に、ライセンスの写しと一緒に届く。ほかの配布物と同じく版の記録に載る（L175、L177）
  - 版の記録: 対象リポジトリのルートの `core.lock`。core のコミットと、ファイルごとの hash を持つ（L24）
- 配布で届かないもの
  - 輸入の記録: core にだけ置く。製品リポジトリからは、版の記録の core のコミットでたどる（L176）
  - CI と ruleset の定義: 雛形にあり、配布スクリプトでは届かない。作った製品リポジトリへは、雛形の変更を手で写す（決まりは工程定義書の「段階に共通の進め方」の「core への追従」、手順は雛形の README の「core への追従」）
  - CI の部品: actions にあり、配布スクリプトでは届かない。部品の版（SHA）は雛形の CI の定義の中にあり、CI の定義と同じく core への追従で届く。core を変えずに部品の版だけを上げたときも同じ追従を行う（L264）
  - 段階間の成果物: 製品リポジトリの間ではコピーせず、入力記録にパスとコミットを固定して参照する（D20）
  - fe・be のアプリの骨組みと構成規約: 雛形にあり、配布スクリプトでは届かない（下の「core と雛形の線引き」）

### core と雛形の線引き

工程（どの段階で何を作り、どう検査するか）は core が持ち、アプリの技術（フレームワーク、ビルド、試験の基盤、CI の手順）は雛形が持つ。

- core（配る）: AI 設定（rule、skill、subagent、settings）、輸入物、成果物のテンプレート、機械チェック、工程定義書、起動スクリプト
- actions（雛形の CI が参照する）: 雛形の種類によらない CI の検査の手順（core の機械チェックと配布スクリプトを呼ぶ）と、infra の IaC の検査・plan・apply・デプロイ・疎通の手順（L296）。検査の規則は持たない
- 雛形（作成のときに複製される）
  - 工程に関わるもの: 成果物ディレクトリ、CI（トリガー、権限、job の名前と、actions の部品の呼び出し）、ruleset の定義、作り方の README
  - アプリの技術: 構成規約（ルートの `CLAUDE.md`）、アプリの骨組み、雛形の部品（fe のモックの状態の選択、見本、部品の型ごとのスタイル）、依存とビルド・試験・lint の設定、試験の基盤（応答と契約の照合）、git の設定
  - コマンド: 契約の検証、モックサーバ、E2E、API クライアントの生成
  - infra のクラウドとの連携: Terraform の骨組み（`envs/`、`modules/`、段階 9 の `observability/`）、AWS 側の最初の準備（`bootstrap/`）、plan / apply とデプロイの workflow（L294、L304、L342）
- 製品リポジトリ（工程で作る）: 成果物、入力記録、判定記録、アプリのコード

補足:

- 構成規約はコードの書き方（置き場、層、命名、試験の書き方）で、Claude Code がプロジェクトの指示として読む。`.claude/` は core の配布物の照合の対象のため、雛形の規約は `.claude/` に置かない
- settings は core が配るため、雛形のコマンドの名前（ビルド、E2E、API クライアントの生成、契約の検証）と設定ファイルの名前は、core の settings と雛形でそろえる

## 4. 人と AI の分担

文書の作成・分解・実装・セルフレビューは AI が、判定とマージは人が行い、検査とマージの条件は GitHub が強制する（D9）。

作業の順に並べる。

| 作業 | 担い手 |
|---|---|
| 製品リポジトリの作成と、ruleset・リポジトリの設定の適用 | 人 |
| fe・be の依存の導入（E2E のブラウザを含む） | 人 |
| 開発パターンの決定、着想メモと外部条件の提供 | 人 |
| 小項目の成果物の作成とセルフレビュー | AI（Claude Code） |
| 機械チェックの実行、作業ブランチへのコミットと push | AI |
| 実装の Issue の起票、実装ループ（コード、試験、実装の PR） | AI |
| 実装の PR のマージ | 人 |
| 実装ループが入力に無く決めた画面の見え方の決定と、変更を依頼した Issue のクローズ | 人（決定の画面仕様への反映は AI） |
| 動くモックの評価 | 人（評価手順の用意と結果の転記は AI） |
| 判定記録と判定の PR の作成 | AI |
| 判定 | 人（記入するか、AI に伝えて転記させる） |
| AWS 側の最初の準備の apply と、GitHub の environment・secret・変数の設定（段階 8） | 人（所有者） |
| IaC の実装と `terraform plan` | AI（apply はしない） |
| apply とデプロイの承認、ロールバック（段階 8） | 人（所有者。承認した job を GitHub Actions が実行する） |
| New Relic のアカウントとキーの用意、キーの SSM Parameter Store への配置、GitHub の変数と secret の設定（段階 9） | 人（所有者） |
| 発報試験の操作（BE の停止、試験のしきい値の変数と apply の起動）と通知の受信の確認（段階 9） | 人（所有者。結果の記録は AI） |
| PR ごとの機械チェックと配布物の照合 | GitHub Actions |
| 検査の合格をマージの条件にすること | ruleset |
| 判定の PR のマージ（判定の確定） | 人 |

- 分担の原則は D9 と、core の `claude/rules/delegation.md`
- 判定の流れの詳細は、工程定義書の [gates.md](../reference/process/gates.md) の「判定の流れ」
- AI が行わない操作（判定、マージ、取り消せない操作、配布物の編集）の止め方は、機能仕様書の F4（権限の統制。[functions.md](../reference/ecosystem/functions.md)）
