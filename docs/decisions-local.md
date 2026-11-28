# core の暫定決定

core v0.1 の構築で、管理リポジトリの決定事項（D1〜D25）に書かれていない部分を埋めた暫定の決定。拒否・変更する場合は、該当する番号を挙げて管理リポジトリの Issue に積む。

この文書の構成:

1. 製品リポジトリの配置と成果物
2. ID と判定
3. gate-checker
4. 配布（sync-core.sh と core.lock）
5. 起動（run-stage.sh）
6. AI 設定（.claude/）
7. 開発環境
8. 先行事例からの取り込み
9. 未決定のこと

「見直し」は、決定を見直す時期。

## 1. 製品リポジトリの配置と成果物

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L1 | 成果物は `docs/<段階番号 2 桁>-<英名>/`（`docs/01-planning/`、`docs/02-ux/`）、判定記録は `gates/`、core の配布物は `.ccsdd/`、AI 設定は `.claude/` に置く | D7「成果物は可視ディレクトリに集め、AI 設定は `.claude/`」。段階番号で並び、fe / be / infra でも同じ形（`docs/03-ui/` など）にできる | template-fe の作成時 |
| L2 | 成果物のファイル名: `brainstorm.md`、`concept.md`、`research.md`、`as-is.md`、`constraints.md`、`plan-path.md`、`personas.md`、`stories/US-<n>.feature`、`screens.md`、`mvp.md`。ストーリー一覧は `stories/` ディレクトリそのもので、索引ファイルを置かない | 索引と `.feature` の二重管理を避ける | 段階 3 の入力の固定で不便が出たら |
| L3 | テンプレートの記入欄は `{{...}}`、記入の手引きは HTML コメント。gate-checker は記入欄の残りを不合格にし、HTML コメントを読まない | 埋め忘れを機械的に検出でき、手引きを成果物に残しても判定に影響しない | PoC-1 の振り返り |
| L4 | 判定記録と入力記録のテンプレートは `templates/common/` に置く（依頼では `templates/spec/` の対象） | fe / be / infra の雛形も同じテンプレートを使う | template-fe の作成時 |
| L5 | 計画パスの「深さ」は「適用」列（実施 / 縮小 / 省略）で表し、深さの列を置かない | 段階ごとに深さの尺度が違い、v0.1 では選択の記録で足りる | PoC-1 の振り返り |
| L6 | 価値仮説は ID を持たず「仮説 n」で参照する。MVP スライスと価値仮説の対応は機械チェックしない（空欄だけを検査） | D24 に接頭辞が無い。接頭辞を足すなら D24 の改定になる | D24 の見直し時 |
| L7 | ジャーニーは各ペルソナの見出し `### ジャーニー: PER-<n>` の下に表で書く | ID を見出しの先頭に置くと定義の重複になる（L10） | PoC-1 の振り返り |
| L53 | 1-1 のアウトプットに CI（`gate-check --stage <n> --record` を実行する workflow）を含める。workflow は template-spec で作る | process-flow の 1-1「CI、ゲートチェックを同梱」 | template-spec の作成時 |
| L58 | 段階 1 の企画は、ブレスト記録（1-2）→ 調査メモ（1-3）→ 企画書（1-4）の順に作る。調査メモのインプットはブレスト記録、企画書のインプットはブレスト記録と調査メモ | 類似事例の調査の結果を企画書の判断に使う | — |
| L59 | 成果物には小項目の範囲のことだけを書く（`claude/rules/documents.md` の「書く範囲」）。後工程の決定と予告（「未確定」「〜で確定する」を含む）と入力に無い事項を書かず、入力から書けない節は「該当なし（理由）」、暫定の決定は報告に書く。小項目ごとの「書くこと・書かないこと」を skill とテンプレートの冒頭に置く | 成果物は人が読んで承認する。範囲外の記述は承認の負担を増やし、後工程の決定と食い違う | PoC-1 の次の縦断 |
| L60 | テンプレートから、範囲外の記述を誘う節・列を外す: ブレスト記録の「未解決の問い」、調査メモの「技術」、制約一覧の「後工程への影響」列と「未確定の制約」。現状調査報告の「後工程への影響」は「制約に当たる事実」にする | 予告と先取りの置き場になる。制約一覧の影響は「影響する段階」の番号で足りる | PoC-1 の次の縦断 |
| L61 | 調査メモ（1-3、小項目名「類似事例の調査」）は、企画の判断に要る類似事例と出典ページに書かれた事実だけを書く。技術の比較をしない | 技術の選定を企画の段階で先取りしない | 段階 3 以降で技術の調査の置き場が要るとき |
| L62 | 制約一覧は与件（引数の外部条件と、現状調査報告の「制約に当たる事実」）だけを書く。与件に無い観点は「与件なし」、外部条件の値と受領日は「参照元」に書く。インプットから調査メモを外す | 制約は外から与えられる条件で、AI が推定すると構成・方式の先取りになる。調査メモは企画の判断に絞った（L61） | — |
| L63 | 開発パターン（新規 / 既存）は人が段階 1 を始める前に決め、既存のときだけ 1-5 を起動する。計画パスは現状調査報告の有無で開発パターンを書く | 1-5 は 1-7 より前に行うため、計画パスで決めてからでは間に合わない。新規開発で 1-5 を起動させない | 既存システムの更改を扱うとき（D1 の v0.2） |

## 2. ID と判定

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L8 | 連番は 1 から、ゼロ埋めしない。範囲の表記（`US-1〜3`）は使わない。`GATE` は 1〜12 | 形式の検査と参照の検査を単純にする | — |
| L9 | 受け入れ条件の Gherkin はキーワードを英語、本文を日本語で書く。各 Scenario に When と Then を必須にする（Given は Background でもよい） | E2E ツールとの互換。観察できる結果を必ず持たせる | 段階 6 の E2E ツールの選定時 |
| L10 | ID の定義は「見出しの先頭」か「第 1 列の見出しが `ID` の表の第 1 列」（Markdown）、Feature / Scenario のタグ（Gherkin）。定義になるのは、その接頭辞を定義する文書の中だけ。それ以外はすべて参照 | 書き手の負担を増やさずに、定義と参照を機械的に区別できる最小の規則 | PoC-1 の振り返り |
| L11 | 他リポジトリの ID はリポジトリ名を付けずに書き、入力記録の「参照する ID」に並べる | 接頭辞ごとに定義するリポジトリが 1 つに決まり、`GATE-<n>` も段階番号で一意になる | template-fe の作成時 |
| L12 | 判定の値は Go / 条件付き Go / 保留 / No-Go。Go と条件付き Go は機械チェックの合格を前提にする | D25（Go / No-Go / 条件付き）と 1-8 のアウトプット（Go / No-Go / 保留）を合わせた | PoC-1 の振り返り |
| L13 | 判定記録の「機械チェック結果」に小節「AI レビューの所見」を置く | D25 の 4 節を保ったまま、reviewer の所見（判定の参考）の置き場を作る | PoC-1 の振り返り |
| L14 | 判定 1 の完了条件に 1-2 ブレスト記録を含める。1-5 現状調査報告は計画パスの「開発パターン: 既存」のときだけ必須 | ブレスト記録は企画書の参照元が指す。現状調査報告は既存のときだけの小項目 | PoC-1 の振り返り |
| L15 | v0.1 の完了条件は計画パスの省略・縮小を読まない。省略した段階の判定は、判定記録に「省略（計画パスによる）」と書いて人が判定する | 省略の条件を完了条件に入れると規則が段階ごとに分岐する。v0.1 の題材は全段階を実施する | 省略する段階が出たとき |
| L16 | 作業ブランチは `stage-<n>`。小項目ごとにコミットし、メッセージは `docs: <小項目 ID> <成果物名>`。判定の PR のタイトルは `GATE-<n>: <判定名>`、本文の `Refs:` は半角スペース区切り | D24 の Issue / PR の書き方を、段階の作業に当てはめた | PoC-1 の振り返り |
| L51 | 判定記録の「人の判定」は 5 項目（判定、判定者、日付、条件、理由）すべてを必須にする。条件が無ければ「なし」と書く | 条件付き Go の条件と判定の理由を、記入漏れのまま確定させない | PoC-1 の振り返り |
| L54 | 接頭辞 `E2E` を新設し、fe の E2E 試験シナリオ（段階 6）に使う。`TST` は infra の実環境試験のシナリオ（段階 10）だけに使う | `TST` を fe と infra の 2 か所で定義すると、リポジトリ名なしの参照（L11）が一意にならない。D24 の接頭辞の追加に当たる | template-fe の作成時 |
| L57 | 文書・フィクスチャ・使用例の判定者の例は「判定者名」と書き、個人のユーザー名を使わない | 配布物に個人の名前を残さない | — |

## 3. gate-checker

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L17 | 完了条件は JSON（`rules/stage-<n>.json`）で書く。YAML にしない | 依存を増やさない。型は `src/types.ts` | — |
| L18 | 依存込みの 1 ファイル（esbuild で `dist/gate-check.mjs`）をコミットし、製品リポジトリへはコピーで配る。CI で src から作り直したものと一致することを検査する。同梱した依存のライセンスは `dist/THIRD_PARTY_LICENSES.md` | D5 のコピー型。製品リポジトリで npm install を要らなくする | npm パッケージ化（v0.2 以降） |
| L19 | 終了コードは 0 = 合格、1 = 不合格、2 = 引数・完了条件の誤り。`--record` で判定記録も検査し、`--no-write` で結果 JSON を書かない | CI と skill の両方から同じ CLI を使う | template-spec の CI の作成時 |
| L20 | 構文エラーの `.feature` の中の ID は参照の検査から除く（他の文書からの参照は未解決として残す） | 1 つの構文エラーから自身のタグの「未解決」が連鎖する誤検出を避ける | — |
| L21 | 結果 JSON の `commit` と `dirty` は git から取る（`dirty` は結果 JSON 自身を除く。未追跡のファイルも含む） | 判定記録の「対象」のコミットに使う | — |
| L52 | `docs/gates.md` と完了条件の差は、完了条件を厳しくする方で解消した: 1-2 ブレスト記録と 1-5 現状調査報告にも「参照元」のパスの検査を入れ、2-1 のジャーニーの「考え・感情」を必須の列にした。完了条件の方が厳しかった箇所（1-2〜1-5 の表の検査）は、文書の記述を完了条件に合わせた | 文書が「すべての成果物に共通」と定める検査を例外なく適用する方が、判定の基準として一貫する。1-2・1-5 の参照元は外部・既存の所在が中心で、パスを書いたときだけ検査されるため、書き手の負担は増えない | PoC-1 の振り返り |

## 4. 配布（sync-core.sh と core.lock）

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L22 | 配布先: `claude/` → `.claude/`、`templates/` → `.ccsdd/templates/`、`gate-checker/{dist,rules}/` → `.ccsdd/gate-checker/`、`docs/{ids,gates}.md` と `docs/stages/` → `.ccsdd/docs/`、`scripts/run-stage.sh` → `.ccsdd/scripts/`。v0.1 は製品リポジトリの種類（spec / fe …）で配布対象を分けない | skill が規約・対応表を製品リポジトリの中で読めるようにする | template-fe の作成時 |
| L23 | 配る内容は core の git の ref（既定 HEAD、`--ref` で指定）の内容。作業ツリーの未コミットの変更は配らない | `core.lock` の commit と中身を一致させる | — |
| L24 | `core.lock` は対象リポジトリのルートに JSON で置く（schemaVersion、source、ref、commit、syncedAt、files[path, source, sha256]）。source は origin の URL から認証情報を除いたもの | `skills-lock.json`（D4）と同じ置き場。URL にトークンが入っていても記録しない | skills-vendored の lockfile と揃える時 |
| L25 | hash は改行を LF に揃えた内容の SHA-256 | Windows の改行の自動変換（core.autocrlf）で CRLF になっても、ローカルの変更と誤判定しない | — |
| L26 | 再実行では、前回のコピーから変更されていないファイルだけを更新する。ローカルで変更されたファイルは上書きせず終了コード 1（`--force` で上書き）。core から消えたファイルは、変更が無ければ削除する | D5「改変は上流へ PR するか fork する」。ローカルの改変を黙って消さない | 差分 PR の自動化（v0.2） |
| L27 | sync-core の本体は TypeScript（`sync-core.ts`）を Node.js 24 が直接実行する。`sync-core.sh` は Node.js の版を確かめて呼ぶだけ | JSON の読み書きと hash を依存なしで扱い、試験を Vitest で書ける | — |

## 5. 起動（run-stage.sh）

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L28 | 第 2 引数は小項目 ID か skill 名。小項目 ID から skill を、SKILL.md の `metadata.ccsdd-subitems` で引き、`/<skill> <小項目 ID> <プロンプト>` で起動する | 段階の対応表と起動を同じ ID で扱う | — |
| L29 | 結果 JSON は `.ccsdd/runs/<日時>-<段階>-<小項目 ID または skill 名>.json`（依頼の `<日時>-<段階>.json` に識別子を足した） | 同じ段階の複数の起動を区別する | WBS 0-7 の集計の作成時 |
| L30 | 既定は `--max-turns 50`、`--model opus`。環境変数 `CCSDD_MAX_TURNS`、`CCSDD_MODEL` で上書きでき、`CCSDD_DRY_RUN=1` で起動せずにコマンドを表示する | D23 のモデル分担を既定にし、確認用に軽いモデルでも動かせるようにする | PoC-1 の利用量の測定後 |
| L31 | 終了コードは、claude が失敗したらその値、成功でも `permission_denials` があれば 3 | PoC-1 の成功基準（`permission_denials` が 0）をスクリプトの結果で判別する。ただし Read / Edit（Write）の deny で止めた操作は `permission_denials` に載らない（Bash の deny と許可外の拒否は載る。2026-11-09 に実測） | PoC-1 の振り返り |
| L32 | claude の起動に `MSYS_NO_PATHCONV=1` を付ける | Git Bash（Windows）では「/」で始まるプロンプトが `C:/Program Files/Git/…` に変換され、skill が起動しない（2026-11-09 に実測） | — |
| L55 | `.ccsdd/runs/`（run-stage.sh の結果 JSON、判定の PR 本文）はコミットしない。template の `.gitignore` に入れる | 実行の記録は手元の集計（WBS 0-7）に使い、記録の正は Issue と PR（D14）。コミットしないと gate-checker の `dirty` が真になるため、`.gitignore` で除く | WBS 0-7 の集計の作成時 |

## 6. AI 設定（.claude/）

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L33 | skill は中項目単位の 6 つ: `ccsdd-planning`（1-2〜1-4）、`ccsdd-as-is`（1-5）、`ccsdd-constraints`（1-6）、`ccsdd-plan-path`（1-7）、`ccsdd-ux-design`（2-1〜2-4）、`ccsdd-gate`（1-8、2-5）。名前に `ccsdd-` を付ける | 依頼の粒度（中項目単位）。輸入する skill と名前で区別する | PoC-1 の振り返り |
| L34 | skill の引数の最初の語は小項目 ID で、1 回の起動で 1 小項目だけを行う | 依頼された範囲だけを行い、ヘッドレス実行の 1 回の範囲を狭める | — |
| L35 | 1-1（spec リポジトリの作成と雛形適用）は skill を置かず、人が GitHub のテンプレートからリポジトリを作り、必要なら sync-core.sh を実行する | 公開リポジトリの作成は auto mode の分類器が拒否する（WBS 0-4）。core の外の操作 | v0.2（CI 上の実行基盤） |
| L36 | agents は planner（段階 1）、ux-designer（段階 2）、reviewer（品質、読み取り専用）。工程担当は担当の skill を `skills` で読み込み、`model` は `inherit` | D11 の工程担当と品質。reviewer はファイルを変えない | PoC-1 の振り返り |
| L37 | 判定の skill は人の判定を決めない。プロンプトで渡された判定を転記するか、記入欄を残す。PR の本文は `.ccsdd/runs/` に書いて `--body-file` で渡す | D9。複数行の本文をコマンドに埋め込むと権限の判定が不安定になる | — |
| L38 | settings.json の allow: `Edit(./**)`、WebSearch、WebFetch、git の参照・ブランチ・add・commit・push・pull、gh の PR・Issue の作成と参照、npm の lint / format / typecheck / test、gate-check、terraform の参照系（L46）。deny: D18 の項目（`gh pr merge`、force push（L47）、`terraform apply` / `destroy`、リポジトリ・リリース・シークレットの削除、`gh api` の DELETE）、リモートブランチの削除（L48）、秘密情報の Read（L49）、配布物・CI・`core.lock` の Edit（L50） | D18。WebFetch は 1-4 の調査に要る | template-infra の作成時 |
| L39 | hooks は置かない | permissions の deny で足りる。フックは ask / deny を覆せず（D18）、`jq` への依存で動かなかった例がある（WBS 0-2） | 拒否されるべき操作が通った例が出たら |
| L40 | rules は 6 つ（language、documents、ids、git-issue-pr、delegation、security）。コードの開発原則は fe / be の雛形で足す | D11 の項目（規約、委譲、セキュリティ、日本語）と、成果物の書き方 | template-fe の作成時 |
| L46 | allow に `terraform init` / `fmt` / `validate` / `plan` を入れる | D18 の allow に `terraform plan` がある。配布物を雛形の種類で分けず（L22）、ローカルの変更を上書きしない（L26）ため、後から足すより今入れる | template-infra の作成時 |
| L47 | force push の deny に、短いオプションの結合形を足す（`-f` で始まる形と、`-uf`、`-vf`、`-qf`、`-uvf`、`-vuf`。コマンドの直後と引数の後ろの両方）。確実な防御は template の ruleset（WBS 1-2、D12 の force push の禁止）で行う | 規則の `*` は 1 語に限れず、すべての結合形を列挙できない。`-u` を含む書き方（`-u*`）を deny にすると、通常の `git push -u origin <ブランチ>` まで止まる | template-spec の ruleset の作成時 |
| L48 | リモートブランチの削除を deny にする（`--delete`、`-d`。コマンドの直後と引数の後ろの両方）。`git push origin :<ブランチ>` は規則で表せないため入れず、ruleset の削除の禁止で守る | 末尾が `:*` の規則は旧記法の前方一致として読まれ、`Bash(git push * :*)` では削除を止められなかった（2026-11-09 に一時リポジトリで実測）。`scripts/test/settings.test.ts` が末尾 `:*` の規則を検出する | template-spec の ruleset の作成時 |
| L49 | Read の deny に `.npmrc`（リポジトリ内と `~/.npmrc`）、`id_ecdsa*`、`*.p12`、`*.pfx`、`~/.git-credentials`、`~/.netrc` を足す。`*.tfvars` は入れない | トークン・鍵・証明書の置き場。`*.tfvars` は PoC-3（WBS 3-1）で Terraform の構成と合わせて決める | WBS 3-1 |
| L50 | Edit の deny に、core の配布物（`.ccsdd/` の下の `gate-checker/`、`templates/`、`docs/`、`scripts/`）、`.github/workflows/**`、`core.lock` を入れる。`.ccsdd/runs/` は書けるままにする | 判定の PR で完了条件・テンプレート・CI を変えられないようにする。`.ccsdd/**` 全体を deny にすると、否定（`!`）で中のディレクトリを戻せない（公式ドキュメントの制約。2026-11-09 に実測）ため、判定の skill が `.ccsdd/runs/` に PR 本文を書けなくなる | `.ccsdd/` の下に配布先を足すとき（`scripts/test/settings.test.ts` が 4 つのディレクトリを検査する） |

## 7. 開発環境

| # | 決定 | 理由 | 見直し |
|---|---|---|---|
| L41 | package.json はリポジトリのルートに 1 つ（gate-checker 専用のパッケージにしない） | gate-checker と sync-core の試験・lint を 1 つの設定で回す | gate-checker を actions に移すとき |
| L42 | TypeScript 5.9.3、esbuild 0.28.2、@cucumber/gherkin 42.0.1、Biome 2.6.6、Vitest 3.2.7、@types/node 24 | D13。TypeScript 7 は Go 実装の新系統で、v0.1 は実績のある 5 系を使う | 依存の定期更新時 |
| L43 | Biome は Markdown を対象にしない | Biome 2.6 で Markdown の整形が入り、表の桁揃えで人と AI が書く文書の差分が大きくなる | — |
| L44 | Vitest は D13 どおり 3 系にした。`npm audit` で開発依存の既知の脆弱性（@vitest/mocker、tinypool。修正版は Vitest 4.1.11 / 5 以降）が出る | D13 に従った。試験の実行時だけの依存で、配布物（dist）には含まれない | D13 の見直し（Vitest 4 以降への更新を提案） |
| L45 | CI の actions は SHA で固定する（actions/checkout v7.0.1、actions/setup-node v7.1.0） | D4「actions はタグ / SHA 固定参照」 | 依存の定期更新時 |
| L56 | LICENSE は MIT（`Copyright (c) 2026 k3-ccsdd-ecosystem`）。core の LICENSE は core のコードに適用される | 管理リポジトリでの決定（2026-11-09） | — |

## 8. 先行事例からの取り込み

文章・コードのコピーは無い。構造の参考にしたもの:

| 参考 | 取り込んだ構造 |
|---|---|
| AI-DLC（A-1.3、A-5.1、A-5.2） | 制約の一覧（constraint registry）を段階 1 に置くこと、規模・リスクによる段階の選択、段階ごとの承認ゲート |
| BMad Method（B-1.2、B-2.1） | 弱点を突く問答による企画の検証、計画パスの選択 |
| Spec Kit（S-1.2、S-2.2） | ストーリーと受け入れ条件を先に決めること、要件の完全性のチェック |
| Fandhe-AI（F-7.2、F-7.13） | 判定記録と完了条件の機械チェック、フェーズ文書の品質レビュー（D6 によりコピーせず、構造だけを参考にした） |

## 9. 未決定のこと

- LICENSE と `.ccsdd/runs/` の扱いは決定した（L56、L55）
- 入力記録による他リポジトリの ID の解決: gate-checker は、他リポジトリで定義された ID を「未解決」と判定する。段階 3 以降の完了条件では、入力記録の「参照する ID」を定義済みとみなす仕組みが要る
