---
name: ccsdd-pipeline
description: 段階 8 と段階 12 の所有者の操作の結果を読み取りで確かめて記録する。小項目 8-5 連携の確認記録（AWS と GitHub の連携の設定を gh の読み取りで確かめる）、8-8 稼働記録（所有者が承認した apply とデプロイの workflow の実行の結果と疎通を gh run view で読む）、12-3 リリース記録（GATE-12 の判定の後に所有者が起動して承認したデプロイの実行の結果、承認した人、ロールバック、不具合を読み、リリース記録の PR を作る。アプリのリポジトリでは、所有者が引数で渡した手元のビルドと起動の確かめの結果を書く）。連携の設定の確認、apply・デプロイ・疎通・リリースの結果の記録を頼まれたときに使う。
argument-hint: "8-5 | 8-8 | 12-3 [原因（YYYY-MM-DD、決めた人: <アカウント>）: <実行の URL> = <fe / be / infra #<Issue 番号> / 一時的>、…] | 12-3（アプリのリポジトリ） 確かめ（YYYY-MM-DD、確かめた人: <アカウント>）: コミット = <40 桁>、結果 = <合格 / 不合格>"
metadata:
  ccsdd-stage: "8 12"
  ccsdd-subitems: "8-5 8-8 12-3"
---

# 連携の確認と稼働・リリースの記録（小項目 8-5、8-8、12-3）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`8-5`、`8-8`、`12-3`）。残りは補足か、12-3 で所有者が渡す原因（`原因（YYYY-MM-DD、決めた人: <GitHub アカウント>）: <実行の URL> = <fe / be / infra #<Issue 番号> / 一時的>、…`）
- アプリのリポジトリ（ルートの `core.lock` の `type` が `app`）では、8-5 と 8-8 を行わない（段階 8 を省略する）。12-3 は、下の「アプリのリポジトリでの読み替え」で行う
- 対応表と書く範囲: `.ccsdd/docs/reference/process/stages/stage-08.md`（特に「plan と apply」「8-5 と 8-8 の記録」「デプロイ」）。完了条件: `.ccsdd/docs/reference/process/gates.md` の「段階 8 の完了条件」。12-3 は `.ccsdd/docs/reference/process/stages/stage-12.md`（特に「書く範囲」の「12-3 リリース記録」と、「判定の後の実施」「デプロイの実行と記録」「2 回目以降のリリース」）と gates.md の「段階 12 の完了条件」
- 同じリポジトリの入力: `docs/08-infra/environments.md`（8-2）、`docs/08-infra/deploy.md`（8-7）、`docs/07-nfr/inputs.md`（7-2）。12-3 は加えて `gates/gate-12.md`、`docs/12-release/plan.md`（12-1）、前のリリース記録 `docs/12-release/release-record.md`。構成規約: ルートの `CLAUDE.md`。連携の準備の手順: ルートの `README.md` の「AWS と GitHub の連携の準備」
- テンプレート → 出力: 8-5 は `.ccsdd/templates/infra/08-infra/pipeline.md` → `docs/08-infra/pipeline.md`、8-8 は `.ccsdd/templates/infra/08-infra/operation.md` → `docs/08-infra/operation.md`、12-3 は `.ccsdd/templates/infra/12-release/release-record.md` → `docs/12-release/release-record.md`
- 守る規約: `.claude/rules/`（特に security.md、commands.md、documents.md、git-issue-pr.md）

## 守ること

- 読み取りのコマンドだけを使う（`commands.md` の「段階 8（infra）」の表。12-3 は「段階 12（infra）」の表も）。secret・変数・environment を作らず、変えない
- apply、デプロイ、保留中のデプロイの承認、workflow の起動と再実行は、所有者の操作。この skill は行わず、要るときは「所有者が行うこと」として報告する
- 12-3: 所有者が渡していない原因を推測で書かない（「未決定」）。git のタグと GitHub の Release を作らない（L373）
- コマンドの出力に値（secret の値、ロールの ARN、バケット名、アカウント ID）が出ても、成果物・報告に写さない。名前と設定の有無と結果だけを書く

## 手順

12-3 は下の「12-3 リリース記録」の手順で行う（アプリのリポジトリでは「アプリのリポジトリでの読み替え」の手順）。8-5 と 8-8 は次の 1〜5 で行う。

1. 作業ブランチ `stage-8` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」）
2. 小項目ごとに確かめて書く
   - 8-5
     - このリポジトリの名前を `gh repo view --json nameWithOwner` で読む
     - 8-2 の「環境」の各行の GitHub の environment について、次を確かめる
       - state のバケットと plan 用・apply 用のロールの値の置き場（8-2 の「設定値の配置」の、置き場が GitHub の secret か変数の行）の名前が、`gh secret list`・`gh variable list`（environment の値は `--env <environment>` を付ける）の出力にある
       - environment の承認者が 8-2 の承認者と同じで、デプロイできるブランチが main だけ（`gh api repos/<組織>/<リポジトリ>/environments/<environment>` と `.../deployment-branch-policies`）
     - 外部の貢献者の workflow の承認が `all_external_contributors`（`gh api repos/<組織>/<リポジトリ>/actions/permissions/fork-pr-contributor-approval`）
     - 確認ごとに 1 行を書く。「結果」は、そろっていれば合格、足りなければ不合格。足りない設定は、所有者が行う操作として報告する（手順は README の「AWS と GitHub の連携の準備」）
     - OIDC と state の接続は、最初の IaC の実装の PR の plan で確かめる（8-6）。8-5 では確かめない
   - 8-8
     - 所有者が承認した apply とデプロイの workflow の実行を探し、`gh run view <番号> --json jobs,conclusion,headSha,startedAt,url` で読む。apply の実行は `gh run list --workflow apply.yml --branch main --limit 100 --json databaseId,headSha,conclusion,startedAt,url`、デプロイの実行は `gh run list --workflow <ファイル> --limit 5 --json databaseId,headSha,conclusion,startedAt,url` で探す。日時は実行の `startedAt`（再実行した実行は、最新の試行の開始の日時）で書く。実行が無ければ、書かずに止まり、所有者が承認する実行を報告する
     - apply: main の apply の workflow の実行のうち、`conclusion` が success の実行を日時の古い順にすべて 1 行ずつ書く（L327）。最新の実行が success でなければ、その実行も最後の行に「不合格」で書く。最新でない失敗と取り消された実行は書かない（その変更は後の成功した実行が含む）。最新の実行が終わっていない（`conclusion` が空。承認待ちか待機）ときは、書かずに止まり、所有者が承認する実行を報告する
       - 行ごとに、実行の URL、適用したコミット（`headSha`）、日時、結果（success なら合格）
     - デプロイ: fe と be の行ごとに、実行の URL、デプロイしたコミット、日時、結果。デプロイしたコミットと結果は、fe は job `build-fe` と `deploy-fe`、be は job `build-be` と `deploy-be` の結果（job の名前と出力）から読む。結果は、2 つの job がともに success なら合格、それ以外は不合格。7-2 の入力記録の「6-3 接続済み FE」と「5-7 実行環境要件」のコミットと違えば、そのまま書いて報告する
     - 疎通: 8-2 の「疎通の確認」の行ごとに、job `smoke` の結果から、確かめた URL、応答、結果を書く。代表画面は、判定者が判定の前にブラウザで確かめる（8-9）
     - apply かデプロイが不合格なら、原因のモジュールの実装の Issue を再び開く（`git-issue-pr.md`）。疎通が不合格なら、確かめた事実（URL、応答）だけを報告し、原因を推測で書かない
3. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 8 --subitem <小項目 ID>` の終了コード 0 を確かめる。不合格の行があれば、成果物は直さずに報告する（結果を変えない）
4. `git status --porcelain -- <出力のパス>` が空なら、コミットせずに 5 へ進む。差分があれば、出力のパスだけを `git add` し、`docs: <小項目 ID> <成果物名>` でコミットして、`git push -u origin stage-8` を実行する
5. 報告する: 作った・直したファイル、確認ごとの結果、gate-checker の結果、所有者が行うこと（足りない設定、承認する実行）、再び開いた Issue

## 12-3 リリース記録

GATE-12 の判定の PR のマージの後に行う（判定の後の実施。L377）。リリース記録は 1 つのファイルを使い続け、実施は最新のリリースの実行に書き換え、実施の履歴と不具合の行は足すだけにする（L379）。

1. 作業ブランチ `stage-12` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」。リモートに `stage-12` が無ければリモートの main の最新から作り、リモートの main をマージコミットで取り込む。リモートの main の `gates/gate-11.md` と `gates/gate-12.md` の判定が Go か条件付き Go であること）。取り込みが競合したら、直さずに作業をやめ、競合したファイルを報告する
2. 実施の実行を探す
   - `gh run list --workflow deploy.yml --branch main --limit 20 --json databaseId,displayTitle,headSha,status,conclusion,attempt,startedAt,url` で、実行の名前（`displayTitle`）が `deploy <範囲の環境>`（計画の範囲の環境）の実行を新しい順に見る
   - 各実行のコミットの判定記録を `git show <headSha>:gates/gate-12.md` で読み、判定が Go か条件付き Go の実行のうち最新のものを実施にする（判定の前の実行と、判定の後に 7-2 が変わった後の実行を除くため）
   - 当たる実行が無いか、実施の実行が終わっていない（`status` が `completed` でない。承認待ちを含む）ときは、書かずに止まり、所有者が起動か承認する実行（how-to の「デプロイの起動と承認」）と、見た実行の名前を報告する。workflow に `run-name` が無い製品では実行の名前が `deploy` だけになり、当たる実行が無い
3. 実施を書く
   - 実行の URL（`url`）、試行（`attempt`）、環境（実行の名前の環境）、infra のコミット（`headSha`）、開始日時（`startedAt`）
   - fe と be のコミットと結果は、8-8 と同じく `gh run view <番号> --json jobs,conclusion,headSha,attempt,startedAt,url` の job（fe は `build-fe` と `deploy-fe`、be は `build-be` と `deploy-be`）の結果と出力から読む。結果は、build と deploy の job と job `smoke` がすべて success なら合格、それ以外は不合格
   - 承認した人は `gh api repos/<組織>/<リポジトリ>/actions/runs/<番号>/approvals` の要素のうち `state` が `approved` のものの `user.login`。複数なら「、」で並べる。`--jq` を付けない（settings の allow は付けない形だけ）
   - ロールバック: 計画のロールバックの「デプロイの再実行」の実行を `gh run view <番号> --json attempt,startedAt,conclusion,url` で読み、実施の開始日時より後に始まった試行（前の記録より大きい `attempt`。各試行は `gh run view <番号> --attempt <試行> --json jobs,conclusion,headSha,attempt,startedAt,url`）があれば、その実行の URL を書き、実施の履歴に試行と合わせて足す。無ければ「なし」
4. 疎通: 8-2 の「疎通の確認」の行ごとに、実施の実行の job `smoke` の結果から、確かめた URL、応答、結果を書く（8-8 と同じ）
5. 実施の履歴: 読んだリリースの実行とロールバックの試行ごとに 1 行を足す（同じ実行の URL と試行の行が既にあれば足さない）。前のリリースの行を消さない
6. 不具合: 結果が不合格の実行（リリースとロールバック）ごとに 1 行。確かめた事実（不合格の job、実行の URL）を書き、原因は引数の `原因（…）: <実行の URL> = <原因>` の値、無ければ「未決定」
   - fe・be: そのリポジトリに依頼の Issue（題 `GATE-12: <要約>`、段階のラベルなし、本文に確かめた事実、実行の URL、デプロイした版、受けた側がすること）を作る。開いている同じ題の Issue があれば作らない（`commands.md` の「段階 12（infra）」の表）。「Issue」にその URL、状態は依頼中
   - infra: 渡された段階 8・9・11 のモジュールの Issue を `gh issue reopen <番号> --comment "リリースの不具合: <実行の URL>"` で再び開く。「Issue」にその URL、状態は依頼中
   - 一時的: Issue を作らない。「Issue」は「—」。所有者がデプロイの workflow を起動し直す
   - 未決定: 「Issue」は「—」、状態は未決定
   - 解消は、Issue が閉じていて（一時的は Issue なし）、その後の実施の結果が合格であることの両方を確かめたときだけ書く
   - 不合格の実行が無ければ、表を消して「なし（<理由>）」
7. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 12 --subitem 12-3` の終了コード 0 を確かめる。不合格の行と警告（実施の結果が合格でない、ロールバックがある）は、成果物は直さずに報告する（結果を変えない）
8. `git status --porcelain -- docs/12-release/release-record.md` が空なら、コミットせずに 9 へ進む。差分があれば、`docs/12-release/release-record.md` だけを `git add` し、`docs: 12-3 リリース記録` でコミットして、`git push -u origin stage-12` を実行する
9. リリース記録の PR を作る（`git-issue-pr.md` の「判定の後の実施の PR」）。開いている PR があれば作らない
10. 報告する: 実施の実行の URL と結果、承認した人、ロールバックの有無、作った Issue と再び開いた Issue、gate-checker の結果と警告、PR の URL、所有者が行うこと（CI の合格を確かめてマージコミットでマージする。不合格なら原因を渡して起動し直す。フローの完了は、実施の結果が合格でロールバックが「なし」の記録が main に入った状態）

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表がそろっている、記入欄が残っていない、「参照元」のパスが存在する
- 成果物と報告に、secret の値、ロールの ARN、バケット名、アカウント ID が無い
- 8-5: 確かめたコマンドが読み取りだけで、各行の結果がコマンドの出力に合う
- 8-8: 実行の URL とコミットが `gh run view` の出力と同じ。日時が実行の `startedAt`（`createdAt` でない）。デプロイの fe と be のコミットが 7-2 の固定先と同じか、違えば報告にある。疎通の行が 8-2 の「疎通の確認」の全行にある
- 12-3: 実施の実行のコミットに GATE-12 の判定記録（Go か条件付き Go）がある。実施の環境と fe と be が計画の範囲と同じ。承認した人が承認の履歴と同じ。実施の実行の URL が実施の履歴にある。前の実施の履歴と不具合の行が残っている。原因が渡された値だけ

## アプリのリポジトリでの読み替え

アプリのリポジトリ（ルートの `core.lock` の `type` が `app`）には、デプロイの workflow と段階 8〜11 の成果物が無く、所有者が判定の後の main で手元の PC でアプリをビルドして起動し、確かめた結果を 12-3 の引数で渡す（`.ccsdd/docs/reference/process/stages/stage-12.md` の「アプリのリポジトリでの読み替え」。L490、L491、L494）。8-5 と 8-8 は行わない。12-3 の「入力」「守ること」「手順」「セルフレビューの観点」を、次のように読み替える。ほかは同じ。

- 入力
  - 引数: 最初の語は `12-3`。残りは所有者が渡す確かめの結果 `確かめ（YYYY-MM-DD、確かめた人: <GitHub アカウント>）: コミット = <40 桁>、結果 = <合格 / 不合格>`（かっこの中の日付が、確かめた日）。`原因（…）:` は使わない
  - 対応表と書く範囲: `stage-12.md` の「アプリのリポジトリでの読み替え」。完了条件: `gates.md` の「段階 12 の完了条件」の「種類 app の完了条件」
  - 同じリポジトリの入力: `gates/gate-12.md`、`docs/12-release/plan.md`（12-1）、前のリリース記録 `docs/12-release/release-record.md`
  - テンプレート → 出力: `.ccsdd/templates/app/12-release/release-record.md` → `docs/12-release/release-record.md`
- 守ること
  - ビルドと起動は所有者の操作。この skill は、アプリをビルドも起動もしない
  - 所有者が渡していない値を推測で書かない。コミットを `git rev-parse` で決めない（所有者がビルドした版と違うことがある）
  - 依頼の Issue を作らず、Issue を再び開かない
- 手順（「12-3 リリース記録」の 1〜10 の代わりに、次の 1〜5 で行う）
  1. 作業ブランチ `stage-12` を用意し、段階の開始を確かめる（「12-3 リリース記録」の 1 と同じ。リモートの main の `gates/gate-11.md` の代わりに `gates/gate-7.md` の判定が Go か条件付き Go であること。`gates/gate-12.md` も同じ）
  2. 引数を読む。引数が無いか、確かめた日、確かめた人、コミット、結果のどれかが無いか、形が違う（日付が YYYY-MM-DD でない、確かめた人が GitHub アカウントの形（英数字とハイフンの 1〜39 文字の 1 語で、ハイフンで始まらず、終わらず、続かない。`@` を付けない）でない、コミットが 40 桁の 16 進数でない、結果が「合格」「不合格」のほかの語）ときは、書かずに止まり、渡す形を報告する
  3. 渡されたコミットの判定記録を `git show <コミット>:gates/gate-12.md` で読み、判定が Go か条件付き Go であることを確かめる。コミットが無いか、判定が当たらなければ、書かずに止まり、判定の PR のマージの後の main でビルドし直すよう報告する
  4. 実施を書く
     - 実施: 4 行を、渡された値に書き換える
     - 実施の履歴: 4 つの値で 1 行を足す（4 つの値が同じ行が既にあれば足さない）。前のリリースの行を消さない
  5. 「12-3 リリース記録」の 7〜10 と同じに行う（セルフレビュー、`--stage 12 --subitem 12-3`、コミットと push、リリース記録の PR、報告）。7 の警告は、実施の結果が合格でないとき。10 の報告は、実施の結果、ビルドしたコミット、gate-checker の結果と警告、PR の URL と、所有者が行うこと:
     - CI の合格を確かめてマージコミットでマージする。フローの完了は、実施の結果が合格の記録が main に入った状態
     - 結果が不合格で、直しにコードの変更が要るとき: how-to の「製品の変更」の手順で直し、12-1 からやり直す
     - 結果が不合格で、コードを変えずに確かめ直したとき: 新しい結果を渡して 12-3 を起動し直す
- セルフレビューの観点
  - 12-3: 実施の値が渡された値と同じ。ビルドしたコミットに GATE-12 の判定記録（Go か条件付き Go）がある。ビルドしたコミットが実施の履歴にある。前の実施の履歴の行が残っている
  - 環境、fe と be、承認した人、ロールバック、疎通、不具合、原因の観点は当たらない
