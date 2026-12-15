---
name: ccsdd-pipeline
description: 段階 8 の所有者の操作の結果を読み取りで確かめて記録する。小項目 8-5 連携の確認記録（AWS と GitHub の連携の設定を gh の読み取りで確かめる）と、8-8 稼働記録（所有者が承認した apply とデプロイの workflow の実行の結果と疎通を gh run view で読む）。連携の設定の確認、apply・デプロイ・疎通の結果の記録を頼まれたときに使う。
argument-hint: "8-5 | 8-8"
metadata:
  ccsdd-stage: "8"
  ccsdd-subitems: "8-5 8-8"
---

# 連携の確認と稼働の記録（小項目 8-5、8-8）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`8-5`、`8-8`）。残りは補足
- 対応表と書く範囲: `.ccsdd/docs/reference/process/stages/stage-08.md`（特に「plan と apply」「8-5 と 8-8 の記録」「デプロイ」）。完了条件: `.ccsdd/docs/reference/process/gates.md` の「段階 8 の完了条件」
- 同じリポジトリの入力: `docs/08-infra/environments.md`（8-2）、`docs/08-infra/deploy.md`（8-7）、`docs/07-nfr/inputs.md`（7-2）。構成規約: ルートの `CLAUDE.md`。連携の準備の手順: ルートの `README.md` の「AWS と GitHub の連携の準備」
- テンプレート → 出力: 8-5 は `.ccsdd/templates/infra/08-infra/pipeline.md` → `docs/08-infra/pipeline.md`、8-8 は `.ccsdd/templates/infra/08-infra/operation.md` → `docs/08-infra/operation.md`
- 守る規約: `.claude/rules/`（特に security.md、commands.md、documents.md、git-issue-pr.md）

## 守ること

- 読み取りのコマンドだけを使う（`commands.md` の「段階 8（infra）」の表）。secret・変数・environment を作らず、変えない
- apply、デプロイ、保留中のデプロイの承認、workflow の起動と再実行は、所有者の操作。この skill は行わず、要るときは「所有者が行うこと」として報告する
- コマンドの出力に値（secret の値、ロールの ARN、バケット名、アカウント ID）が出ても、成果物・報告に写さない。名前と設定の有無と結果だけを書く

## 手順

1. 作業ブランチ `stage-8` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜11 の作業ブランチ」）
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
     - 所有者が承認した apply とデプロイの workflow の実行を探し、`gh run view <番号> --json jobs,conclusion,headSha,createdAt,url` で読む。apply の実行は `gh run list --workflow apply.yml --branch main --limit 100 --json databaseId,headSha,conclusion,createdAt,url`、デプロイの実行は `gh run list --workflow <ファイル> --limit 5 --json databaseId,headSha,conclusion,createdAt,url` で探す。実行が無ければ、書かずに止まり、所有者が承認する実行を報告する
     - apply: main の apply の workflow の実行のうち、`conclusion` が success の実行を古い順にすべて 1 行ずつ書く（L327）。最新の実行が success でなければ、その実行も最後の行に「不合格」で書く。最新でない失敗と取り消された実行は書かない（その変更は後の成功した実行が含む）。最新の実行が終わっていない（`conclusion` が空。承認待ちか待機）ときは、書かずに止まり、所有者が承認する実行を報告する
       - 行ごとに、実行の URL、適用したコミット（`headSha`）、日時、結果（success なら合格）
     - デプロイ: fe と be の行ごとに、実行の URL、デプロイしたコミット、日時、結果。デプロイしたコミットと結果は、fe は job `build-fe` と `deploy-fe`、be は job `build-be` と `deploy-be` の結果（job の名前と出力）から読む。結果は、2 つの job がともに success なら合格、それ以外は不合格。7-2 の入力記録の「6-3 接続済み FE」と「5-7 実行環境要件」のコミットと違えば、そのまま書いて報告する
     - 疎通: 8-2 の「疎通の確認」の行ごとに、job `smoke` の結果から、確かめた URL、応答、結果を書く。代表画面は、判定者が判定の前にブラウザで確かめる（8-9）
     - apply かデプロイが不合格なら、原因のモジュールの実装の Issue を再び開く（`git-issue-pr.md`）。疎通が不合格なら、確かめた事実（URL、応答）だけを報告し、原因を推測で書かない
3. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 8 --subitem <小項目 ID>` の終了コード 0 を確かめる。不合格の行があれば、成果物は直さずに報告する（結果を変えない）
4. `git status --porcelain -- <出力のパス>` が空なら、コミットせずに 5 へ進む。差分があれば、出力のパスだけを `git add` し、`docs: <小項目 ID> <成果物名>` でコミットして、`git push -u origin stage-8` を実行する
5. 報告する: 作った・直したファイル、確認ごとの結果、gate-checker の結果、所有者が行うこと（足りない設定、承認する実行）、再び開いた Issue

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表がそろっている、記入欄が残っていない、「参照元」のパスが存在する
- 成果物と報告に、secret の値、ロールの ARN、バケット名、アカウント ID が無い
- 8-5: 確かめたコマンドが読み取りだけで、各行の結果がコマンドの出力に合う
- 8-8: 実行の URL とコミットが `gh run view` の出力と同じ。デプロイの fe と be のコミットが 7-2 の固定先と同じか、違えば報告にある。疎通の行が 8-2 の「疎通の確認」の全行にある
