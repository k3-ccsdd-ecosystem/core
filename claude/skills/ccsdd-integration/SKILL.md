---
name: ccsdd-integration
description: 段階 6 の中項目「確認」を行う。小項目 6-4 E2E 試験（受け入れ条件の自動化。E2E 結果、E2E-n）。MVP の受け入れ条件の .feature のとおりに画面を操作するステップの定義を書き、FE と固定した版の BE で E2E を実行して、受け入れ条件ごとの結果を記録し、不合格を fe か be の Issue に振り分ける。E2E の作成・実行・結果の記録を頼まれたときに使う。
argument-hint: "6-4 [補足]"
metadata:
  ccsdd-stage: "6"
  ccsdd-subitems: "6-4"
---

# FE 接続・結合の確認（小項目 6-4）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`6-4`）、残りが補足
- 対応表と書く範囲: `.ccsdd/docs/stages/stage-06.md`。完了条件: `.ccsdd/docs/gates.md` の「段階 3〜6 に共通の検査」と「段階 6 の完了条件」
- インプット: 接続済み FE（作業ブランチ）、段階 6 の入力記録 `docs/06-integration/inputs.md`（be の 5-4 実装済みコードと 4-5 openapi.yaml）、段階 3 の入力記録 `docs/03-ui/inputs.md` の 2-2 ストーリー群（`.feature`。固定し直さない）、`docs/03-ui/screens/`
- MVP の範囲: 段階 3 と同じ（`gates.md` の「MVP の範囲」）。範囲の外の受け入れ条件を試験しない
- 構成規約: ルートの `CLAUDE.md`（ステップの定義の置き場と書き方）
- テンプレート: `.ccsdd/templates/fe/06-integration/e2e-results.md` → 出力: `docs/06-integration/e2e-results.md` と、E2E のステップの定義（置き場は構成規約）
- 守る規約: `.claude/rules/`（特に documents.md、commands.md、ids.md、git-issue-pr.md）。書く範囲の共通の原則は documents.md の「書く範囲」

## 書く範囲

- 書くこと: MVP の受け入れ条件のステップの定義（`.feature` の文のとおりに画面を操作し、Then を確かめる）、実行したコマンド・fe と be のコミット・実行日時・受け入れ条件ごとの結果
- 書かないこと: `.feature` の変更と、受け入れ条件に無いシナリオ・確認、不合格の原因の推測（原因が分からなければ報告する）

## 手順

成果物が既にあっても、現在のインプットから作り直して上書きする（`.claude/rules/documents.md` の「作り直し」）。

1. 作業ブランチを用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜6 の作業ブランチ」）
2. `gh issue list --label stage-6 --state open --json number,title` で開いている Issue を確かめ、あれば報告に書く（接続の済んでいない画面の E2E は不合格になる）
3. MVP の受け入れ条件の `.feature` を、段階 3 の入力記録の固定先から `git show <コミット>:docs/02-ux/stories/US-<n>.feature` で読む。`.feature` を変えず、作業ツリーにコピーしない
4. ステップの定義を、構成規約の置き場と書き方で書く。Given・When・Then の文のとおりに画面を操作し、Then を確かめる。受け入れ条件に無い操作と確認を足さない
5. ステップの定義だけを `git add` し、`test: 6-4 E2E のステップの定義` でコミットする
6. `npm run e2e` を実行する（雛形のコマンドが、入力記録の固定先を `.ccsdd/inputs/` に取り出し、BE と FE を起動して試験を実行する）
7. E2E 結果を書く
   - 「実行」: コマンド、fe の対象コミット（`git rev-parse HEAD`）、be の対象コミット（段階 6 の入力記録の be のコミット）、実行日時（`YYYY-MM-DD HH:MM`。日付は今日、時刻は試験の出力の開始時刻。出力に時刻が無ければ日付だけ。日時を表示するコマンドは allow に無いため使わない）
   - 「結果」: MVP の受け入れ条件ごとに 1 行。`E2E-<n>` を採番し（既存の行の ID を変えない）、受け入れ条件、画面（その受け入れ条件を「出所」に持つ画面仕様の画面）、結果（合格 / 不合格）
8. 不合格の受け入れ条件を振り分ける。原因は、試験の出力と E2E の記録から確かめられた事実だけで決める
   - ステップの定義の誤り: 直して 5 からやり直す
   - FE のコード: その画面の Issue（ラベル `stage-6`、題が `SCR-<n>:` で始まる）を `gh issue reopen <番号> --comment "<不合格の受け入れ条件と、確かめた事実>"` で再び開く
   - BE: be のその操作の Issue を再び開く（新しい Issue を作らない。be は操作ごとに 1 件の Issue を持ち、同じ ID の Issue を作らない）。`gh issue list --repo <be のリポジトリ> --label stage-5 --state all --limit 500 --json number,title,state` で題が `API-<n>:` で始まる Issue を探し、`gh issue reopen --repo <be のリポジトリ> <番号> --comment "<不合格の受け入れ条件と、確かめた事実と、be のコミット>"` を実行する。開いていればコメントは付けずに報告に書く。見つからなければ Issue を作らずに報告する
   - 原因が分からない: Issue を出さずに、確かめた事実を報告する
9. セルフレビューし、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 6 --subitem 6-4` の終了コード 0 を確かめる。不合格なら指摘を直して再実行する
10. `git status --porcelain -- docs/06-integration/e2e-results.md` が空なら、コミットせずに 11 へ進む（「変更なし」）。差分があれば、`docs/06-integration/e2e-results.md` だけを `git add` し、`docs: 6-4 E2E 結果` でコミットして、`git push -u origin stage-6` を実行する
11. 報告する: 受け入れ条件ごとの結果、再び開いた fe と be の Issue、原因が分からなかった不合格、gate-checker の結果、次に行うこと（FE は 6-3 で直す。be は再び開いた Issue で 5-4 を起動して main への PR で直す。BE の修正がマージされたら、6-1 に理由（Issue の URL）を渡して固定先を更新し、6-4 をやり直す）

## セルフレビューの観点

- 人が読める体裁、テンプレートの節と表がそろっている、記入欄が残っていない、「参照元」の「（入力）」の名前が入力記録の「入力」にある
- MVP の全受け入れ条件に結果の行があり、範囲の外の受け入れ条件が無い
- ステップの定義が `.feature` の文のとおりで、`.feature` を変えていない。受け入れ条件に無い確認が無い
- 結果が試験の出力と一致し、不合格の原因に推測が無い
