---
name: ccsdd-security-cost
description: 段階 11 の中項目「評価」「判断」と評価レポートを行う。小項目 11-1 脅威モデリング（データフロー図と STRIDE の検討、THR-n、脆弱性スキャンの指摘）、11-2 対策一覧（案ごとの置き場、月額、指摘、残存リスク）、11-3 コスト見積（前提、見積、予算との比較、予算アラート）、11-4 判断記録と .trivyignore.yaml、11-8 評価レポート。単価は AWS Price List の公開ファイルから aws-price.mjs で取る。脅威一覧・対策・見積・判断・評価レポートの作成・修正を頼まれたときに使う。
argument-hint: "11-1 | 11-2 | 11-3 [前提（YYYY-MM-DD、決めた人: <アカウント>）: …] | 11-4 [判断（YYYY-MM-DD、決めた人: <アカウント>）: …] | 11-8 [実績（YYYY-MM-DD、確かめた人: <アカウント>）: …]"
metadata:
  ccsdd-stage: "11"
  ccsdd-subitems: "11-1 11-2 11-3 11-4 11-8"
---

# セキュリティ・コスト評価（小項目 11-1、11-2、11-3、11-4、11-8）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`11-1`、`11-2`、`11-3`、`11-4`、`11-8`）。残りは所有者が渡す事項（11-3 の前提、11-4 の判断、11-8 の実績）か補足
- 対応表と書く範囲: `.ccsdd/docs/reference/process/stages/stage-11.md`（特に「書く範囲」と、「入力の読み方」「脅威モデリング」「脆弱性スキャン」「単価の取得」「見積と予算アラート」「所有者が渡す事項」）。完了条件: `.ccsdd/docs/reference/process/gates.md` の「段階 11 の完了条件」。ID: `.ccsdd/docs/reference/process/ids.md`
- 同じリポジトリの入力（作業ツリーで読む）: `gates/gate-10.md`、`docs/07-nfr/requirements.md`（7-3）、`docs/08-infra/`（8-1 構成図とリソース一覧、8-2 環境とデプロイ方式）、`docs/09-observability/alerts.md`（9-3）、`docs/10-system-test/load-results.md`（10-5 のリソース使用量）、IaC のコード（`envs/`、`modules/`、`observability/`、`controls/`、`bootstrap/budget.tf`）、`docs/11-security-cost/` の前の小項目の成果物
- 他リポジトリの入力: 5-1 シーケンス図・データフローは 7-2 の入力記録（`docs/07-nfr/inputs.md`）の固定先、4-5 openapi.yaml は 10-1 の入力記録（`docs/10-system-test/inputs.md`）の固定先。`git show <コミット>:<パス>` で読み、作業ツリーにコピーしない（`commands.md`）。新しい固定はしない
- 11-8 の入力: 11-5 の Issue と 11-6 の PR（`gh issue view`、`gh pr view` で URL と状態を読む）、`docs/11-security-cost/requests.md`、`retest.md`
- テンプレート → 出力

| 小項目 | テンプレート | 出力 |
|---|---|---|
| 11-1 | `.ccsdd/templates/infra/11-security-cost/threats.md` | `docs/11-security-cost/threats.md` |
| 11-2 | `.ccsdd/templates/infra/11-security-cost/countermeasures.md` | `docs/11-security-cost/countermeasures.md` |
| 11-3 | `.ccsdd/templates/infra/11-security-cost/cost.md` | `docs/11-security-cost/cost.md` |
| 11-4 | `.ccsdd/templates/infra/11-security-cost/decisions.md` | `docs/11-security-cost/decisions.md`、`.trivyignore.yaml` |
| 11-8 | `.ccsdd/templates/infra/11-security-cost/evaluation.md` | `docs/11-security-cost/evaluation.md` |

- 守る規約: `.claude/rules/`（特に security.md、commands.md、documents.md、ids.md、git-issue-pr.md）

## 守ること

- 所有者が渡していない値（見積の前提、判断と理由、見直しの周期、費用の実績）を推測で書かない。「未決定」と書いて報告する
- 11-3・11-4・11-8 を起動し直すときは、成果物にある所有者が渡した値（11-3 の「前提」の行、11-4 の「判断」の行と「見直し」、11-8 の「実績」）を、値、決めた人、日付ごと残し、引数で渡した項目だけを置き換える（`stage-11.md` の「所有者が渡す事項」）
  - 新しく要る項目（11-1 に足された `THR`、見積に足された従量の項目）は「未決定」にする
  - 対象が無くなった行（11-1 から消えた `THR`、見積で使わなくなった前提）は消して、報告に書く
- AWS の認証情報を使わない。aws コマンドを実行しない。単価は `node .ccsdd/scripts/aws-price.mjs` だけで取る（宛先は `pricing.us-east-1.amazonaws.com` に固定）
- 手元で trivy を実行しない。脆弱性スキャンの結果は、リモートの main の CI の job `security-scan` の結果の行から読む
- 秘密情報の値、AWS のアカウント ID、稼働環境の URL、通知先のメールアドレス、請求の画面の URL を、成果物と報告に書かない（`security.md`）
- 段階 7〜10 の成果物と IaC のコードを変えない（IaC は 11-6 で変える）

## 手順

成果物が既にあっても、現在のインプットから作り直して上書きする（`.claude/rules/documents.md` の「作り直し」）。`THR` は作り直しでも同じ対象と種類に同じ ID を使い、既にある番号を変えない。

1. 作業ブランチ `stage-11` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」。段階 11 はリモートの main をマージコミットで取り込み、リモートの main の `gates/gate-10.md` の判定が Go か条件付き Go であること）。取り込みが競合したら、直さずに作業をやめ、競合したファイルを報告する
2. 7-2・10-1 の入力記録の固定先のコミットが手元に無ければ、`git fetch https://github.com/<リポジトリ>.git <コミット>` で取得する
3. 小項目ごとに書く（下の各節）
4. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 11 --subitem <小項目 ID>` の終了コード 0 を確かめる。不合格なら指摘を直して再実行する（全脅威の判断、「未決定」が無いこと、全リソースの見積などは判定（11-9）でだけ検査する）
5. `git status --porcelain -- <出力のパス>` が空なら、コミットせずに 6 へ進む（「変更なし」）。差分があれば、出力のパスだけを `git add` し、`docs: <小項目 ID> <成果物名>` でコミットして、`git push -u origin stage-11` を実行する
6. 報告する: 作った・直したファイルと `THR`、gate-checker の結果、「未決定」の値と渡す入口（`.ccsdd/docs/how-to/stages/stage-11.md` の手順の表）、入力に無く書けなかったこと、所有者が行うこと

### 11-1 脅威一覧

1. 脆弱性スキャンの結果を読む
   - `gh run list --workflow ci.yml --branch main --limit 20 --json databaseId,headSha,conclusion,createdAt,url` で、終わった最新の実行を探す
   - `gh run view <番号> --json jobs` で job `security-scan` の ID を読み、`gh run view <番号> --log --job <job の ID>` の、接頭辞 `ccsdd-result ` の 1 行の JSON を読む。実行か行が無ければ、作業をやめて報告する（how-to の「うまくいかないとき」）
   - 指摘は `targets[].findings[]`（`id`、`severity`、`location`、`title`、`fixed`）。`target` は `iac`、`fe`、`be`。`skipped[]` の対象と、`expiredIgnores[]`・`invalidIgnores[]` があれば報告に書く
   - 「参照元」の脆弱性スキャンの結果に、その実行の URL を書く
2. データフロー図、要素、データフローを書く（`stage-11.md` の「脅威モデリング」）。8-1 のすべての `RES` をいずれかの要素の「構成要素」に置く。デプロイの経路と監視の送り先も要素にする
3. 検討: 要素とデータフローごとに、検討する STRIDE の種類（外部実体は S と R、プロセスは 6 つ、データストアとデータフローは T と I と D）を 1 行ずつ置く。当たらない種類も「該当なし（理由）」で残す
4. 脅威: `THR` ごとに 1 つの対象と 1 つの種類。既存の対策は 7-3 の `NFR` か 8-1 の `RES`、検知は 9-3 の `ALT`
5. スキャンの指摘: 結果の行の指摘ごとに 1 行。「指摘」は `id`、「対象」は `location`、「脅威」はその指摘が表す `THR`（既存の `THR` に当たらなければ新しい `THR` を作る）。指摘が無ければ「なし（<理由>）」
   - 指摘が無いことを、脅威が無いことの根拠にしない。Trivy 0.77.0 の `AWS-0107` は SSH と RDP の公開だけを指摘し、公開の入口（443 番を `0.0.0.0/0`）は指摘しない
   - 既定では fe と be の devDependencies を読まない（trivy-scan の入力 `include-dev-deps` が `false`）。ビルドの道具の脆弱性は結果に出ない。結果の行の `includeDevDeps` を報告に書く

### 11-2 対策一覧と 11-3 コスト見積の単価

1. 単価を取る: `node .ccsdd/scripts/aws-price.mjs <サービスコード> <リージョンコード> --match <列名>=<値> … --match …`
   - 条件は `<列名>=<値>`（一致）か `<列名>~<値>`（含む）。列名は CSV の列名。わからなければ条件を渡さずに起動して列名の一覧を読む
   - 1 回の起動で、同じファイルのまとまりをすべて `--match` で渡す（EC2 の東京リージョンの CSV は全体を読むのに十数秒かかる）
   - 出力の JSON の `url` と `version` を「出所」に、起動した日を「取得日」に書く。`groups[].truncated` が真なら条件を足して絞る
   - 例: EC2 のインスタンスは `TermType=OnDemand`、`Instance Type=<種類>`、`Operating System=Linux`、`Tenancy=Shared`、`Pre Installed S/W=NA`、`CapacityStatus=Used`。EBS は `usageType=APN1-EBS:VolumeUsage.gp3` の形
   - CloudFront の日本のエッジの単価は、リージョンコード `aws-other` のファイルにある（`ap-northeast-1` のファイルには Origin Shield と Lambda@Edge の行だけがある）
   - EC2 のデータ転送（アウト）とパブリック IPv4 アドレスの行は、`AmazonEC2` のファイルに無い。ほかのサービスコードのファイルで取る
   - 終了コード 2 は引数の誤り（索引に無いコード、CSV に無い列名）。1 は取得の失敗。取れない単価は報告に書く
2. 1 か月は 730 時間で計算する。無料枠と割引を差し引かない。金額は USD の小数 2 桁
3. 11-2: 11-1 のすべての `THR` に 1 行以上の案を置く。追加しない案も「追加しない」「なし」「0」で 1 つの案にする。従量の月額は 11-3 の「前提」の値で計算し、前提に無ければ「未決定」
   - 「指摘」: その脅威が 11-1 の「スキャンの指摘」の「脅威」にあれば、案を採るとその脅威を表す指摘がすべて結果の行から消えるなら「消える」、1 つでも残るなら「残る」。無ければ「—」
   - 消えると確かめられない案（指摘の検査が見る設定を案が変えるか分からない案）は「残る」。追加しない案と置き場が運用の案は、IaC と lock ファイルを変えないため「残る」
4. 11-3: 引数に前提があれば「前提」の表に写す（日付か決めた人が違うまとまりは ` / ` で区切られている）。8-1 のすべての `RES` に見積の行を置き、使用量の出所を書く。10-5 のリソース使用量は「負荷試験の実測」に写すだけで計算に使わない
   - 予算との比較: 7-3 の「コスト上限」の節の上限ごとに 1 行。金額でない上限（例: SaaS の無料枠の量）も 1 行にし、「上限」は量と単位と期間（例: `100 GB/月`）、「見積の合計」は同じ単位の使用量の見積を「前提」の項目か `NFR` から取る（無ければ「未決定」）。金額の見積の合計に足さない
   - 予算アラートは、7-3 の「コスト上限」の節の予算の通知を求める金額の上限の `NFR` ごとに、`bootstrap/budget.tf` で満たすか、`controls/<モジュール>/` に足すかを書く。金額でない上限には置かない（通知は段階 9 のアラート）
   - 予算アラートの名前は IaC の定義の形で書き、値のファイル（コミットしない）で決まる部分は変数の名前で書く（例: `bootstrap/budget.tf` の予算は `<name_prefix>-monthly`）。適用された名前を推測で書かない
5. 11-3 で前提を渡された後に、11-2 に「未決定」の月額があれば、報告に 11-2 を起動し直すことを書く

### 11-4 判断記録と .trivyignore.yaml

1. 引数の判断を「判断」の表に写す。渡されていない `THR` は、既にある行があれば残し、無ければ「未決定」にして案・理由・決めた人・日付を「—」にする。判断が対策なら、案は 11-2 のその脅威の案で、置き場が「なし」でなく、「指摘」が「残る」でないこと
   - 渡された対策の案の「指摘」が「残る」なら、写さずに「未決定」にして報告する。「残る」の案しか無い脅威は受容か見送りにし、「残る」の案を採りたいときは受容にして理由に採る案と指摘が残ることを書き、その構成の変更は段階 8 の構成の変更（8-1 の作り直し、モジュールの Issue と 8-6、段階 8 の再判定）で行うことを報告に書く（`stage-11.md` の「所有者が渡す事項」）
2. 見直し: 周期は渡された値（例: `3 か月`）。次の見直しは判断の日に周期を足した日。渡されていなければ、既にある値を残し、無ければ「未決定」
3. `.trivyignore.yaml`（リポジトリのルート）: 判断が受容か見送りの `THR` を表す 11-1 のスキャンの指摘ごとに 1 項目。無ければファイルを置かない（既にあれば、その項目を消す）
   - 指摘の種類は `misconfigurations`（IaC の設定の検査）と `vulnerabilities`（依存の脆弱性）だけ。ほかの種類（`secrets` など）は trivy-scan が形の誤りとして失敗にする
   - `id` は短い形（例: `AWS-0132`。`AVD-` を付けない）か `CVE-<年>-<番号>`
   - `paths` はリポジトリのルートからのパス。設定の検査は `location` の行番号を除いたファイル（例: `modules/be-host/main.tf`）、依存は `fe/package-lock.json`、`be/package-lock.json`
   - `statement` は `THR-<n>` で始め、判断と決めた人を書く。「: 」を含めるなら値の全体を引用符で囲む
   - `expired_at` は「次の見直し」の日を、引用符なしの `YYYY-MM-DD` で書く
4. 出力のパスは `docs/11-security-cost/decisions.md` と `.trivyignore.yaml`。コミットは `docs: 11-4 判断記録`

### 11-8 評価レポート

1. 脅威と判断: 11-1 のすべての `THR` を 1 行ずつ。判断が対策なら、対策の要約と、Issue（infra は 11-5 の実装の Issue、fe・be は `requests.md` の依頼の Issue）と PR（infra は実装の PR、fe・be は受けた側の PR）の URL を `gh issue view`・`gh pr view` で確かめて書く。置き場が運用の対策と、対策でない判断は「—」
2. コスト: 見積の合計、採った対策の月額、見積の総額、上限、実績、同じ期間の見積（見積の総額を日数で按分）、差。実績は引数で渡された値だけ。渡されていなければ既にある実績を値と出所ごと残し、どちらも無ければ「未決定」
3. 残るリスク: 判断が受容か見送りの `THR` と、採った案の残存リスク
4. 見直し: 11-4 の周期と次の見直しと、見直しの契機（除外の期限で `security-scan` が失敗する、新しい指摘、構成の変更）

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表と列の名前がそろっている、記入欄が残っていない、「参照元」のパスが存在する、「書かないこと」が入っていない、推測の値が無い
- 11-1: 8-1 の全 `RES` が要素にある。全要素と全データフローに検討の行がそろう。各 `THR` が 1 つの対象と 1 つの種類。結果の行の全指摘に行がある
- 11-2・11-3: 単価の出所が公開ファイルの URL と版。730 時間、無料枠と割引なし。全 `THR` に案、全 `RES` に見積。「指摘」が 11-1 のスキャンの指摘の `THR` の行で消える か 残る、ほかは —。7-3 の全コスト上限（金額でないものを含む）に予算との比較の行。予算アラートの根拠が 7-3 の金額の上限の `NFR` で、名前が IaC の定義の形。所有者が渡した前提を消していない
- 11-4: 全 `THR` に判断の行。対策の案が 11-2 にあり、置き場が「なし」でなく、「指摘」が「残る」でない。渡されていない判断の行を消していない。`.trivyignore.yaml` の各項目の `THR` の判断が受容か見送り、`expired_at` が次の見直しの日
- 11-8: 全 `THR` に行。Issue と PR の URL が実在する。実績が渡された値か、渡されていなければ前の実績と同じ
