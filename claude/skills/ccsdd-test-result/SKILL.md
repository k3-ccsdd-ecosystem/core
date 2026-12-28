---
name: ccsdd-test-result
description: 段階 10 の中項目「実施」と「確認」と、段階 11 の再試験を行う。小項目 10-4 外部結合試験の実施、10-5 負荷試験の実施（SLI で計測）、10-6 不具合の起票と再試験、11-7 対策適用後の再試験（段階 10 の試験の後に稼働環境を変えた apply とデプロイの後の実行の結果と不具合を docs/11-security-cost/retest.md に記録）。所有者が起動して承認した試験の workflow（system-test.yml）の実行の結果の行を gh の読み取りで確かめて結果と実行の履歴に記録し、不合格か未計測のシナリオを不具合の一覧に書き、所有者が渡した原因ごとに fe・be への依頼の Issue を作るか infra の Issue を再び開く。試験の結果の記録、不具合の起票・状態の更新を頼まれたときに使う。
argument-hint: "10-4 | 10-5 | 10-6 | 11-7 [原因（YYYY-MM-DD、決めた人: <GitHub アカウント>）: TST-<n> = <fe | be | infra #<Issue 番号> | シナリオ>、…]"
metadata:
  ccsdd-stage: "10 11"
  ccsdd-subitems: "10-4 10-5 10-6 11-7"
---

# 実環境試験の結果と不具合（小項目 10-4、10-5、10-6、11-7）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`10-4`、`10-5`、`10-6`、`11-7`）。10-6 と 11-7 では残りが原因（`stage-10.md` の「不具合の依頼と再試験」の引数の形。11-7 も同じ形）。日付か決めた人が違う原因は、まとまりを ` / ` でつなぐ
- 対応表と書く範囲: `.ccsdd/docs/reference/process/stages/stage-10.md`（特に「書く範囲」の 10-4〜10-6 と、「試験の実行」「SLI の実測」「不具合の依頼と再試験」）。11-7 は `.ccsdd/docs/reference/process/stages/stage-11.md`（「11-7 再試験結果」と「再試験」）。完了条件: `.ccsdd/docs/reference/process/gates.md` の「段階 10 の完了条件」（11-7 は「段階 11 の完了条件」）
- 同じリポジトリの入力: `docs/10-system-test/inputs.md`（10-1）、`docs/10-system-test/integration.md`（10-2）、`docs/10-system-test/load.md`（10-3）、既にある結果と不具合の一覧
- 結果の行の項目の正: actions の README の「段階 10 の試験の部品」（`k6-run` と `newrelic-nrql` の結果の行）。要点は `stage-10.md` の「試験の実行」の表
- テンプレート → 出力

| 小項目 | テンプレート | 出力 |
|---|---|---|
| 10-4 | `.ccsdd/templates/infra/10-system-test/integration-results.md` | `docs/10-system-test/integration-results.md` |
| 10-5 | `.ccsdd/templates/infra/10-system-test/load-results.md` | `docs/10-system-test/load-results.md` |
| 10-6 | `.ccsdd/templates/infra/10-system-test/defects.md` | `docs/10-system-test/defects.md` と、fe・be への依頼の Issue、再び開いた infra の Issue |
| 11-7 | `.ccsdd/templates/infra/11-security-cost/retest.md` | `docs/11-security-cost/retest.md` と、fe・be への依頼の Issue、再び開いた 11-5 の Issue |

- 守る規約: `.claude/rules/`（特に security.md、commands.md、documents.md、git-issue-pr.md）

## 守ること

- 読み取りのコマンドだけで結果を確かめる（`commands.md` の「段階 10（infra）」の表）。試験の workflow の起動（`gh workflow run`）、job `approve` の承認、再実行（`gh run rerun`）、手元の `k6` は所有者の操作か deny。この skill は行わず、要るときは「所有者が行うこと」として報告する
- 結果は実行の結果の行に書かれた事実だけを書く。結果の解釈と原因の推測をしない（原因は所有者が 10-6 の引数で渡す）
- 稼働環境の URL、New Relic のアカウント ID と画面の URL、NerdGraph の問い合わせの本文、試験のデータの値を、成果物・Issue・報告に書かない（`security.md`）
- 目標の値と上限を変えない（変えるときは 7-3 の要件の変更）

## 実行と結果の行の読み方（10-4・10-5）

1. `gh run list --workflow system-test.yml --branch main --limit 100 --json databaseId,displayTitle,conclusion,createdAt,url` で実行を探す。`displayTitle`（`run-name`）は `system-test <test> <scenario> <environment>` で、空白で区切った 2 語目が `integration` か `load`、`load` では 3 語目が `TST` の ID。終わっていない実行（`conclusion` が空）は読まない
2. 実行ごとに `gh run view <番号> --json jobs,conclusion,displayTitle,createdAt,url` で job を見る。job `run`（と負荷試験の job `sli`）の ID で `gh run view <番号> --log --job <job の ID>` を読み、接頭辞 `ccsdd-result ` の行の JSON を読む。行が無い job（承認の前に止まった、取り消した）の実行は、結果に使わず、報告に書く
3. `k6-run` の行（`part` が `k6-run`）: `fe`・`be` は試験したコミット、`scenarios[]` は `tst` ごとの `result`・`failedChecks`・`requests`・`failedRate`・`p95Ms`・`maxMs`。`newrelic-nrql` の行（`part` が `newrelic-nrql`）: `result`、`value`、`condition`、`count`、`requests`、`resources[]`（`name`、`value`）
4. 行の `fe`・`be` が 10-1 の入力記録の fe（6-4 E2E 結果）と be（4-5 openapi.yaml）のコミットと違う実行も、事実のまま書き、報告に「10-1 の固定先と違う版の実行」と書く（判定の機械チェックが版の一致を確かめる）

## 手順

成果物が既にあっても、現在のインプットから作り直して上書きする（`.claude/rules/documents.md` の「作り直し」）。ただし「実行の履歴」の既にある行は消さず、読んだ実行の行を足すだけにする。不具合の一覧の既にある行の「原因」「Issue」は、そのシナリオの行が残る限り引き継ぐ。

1. 作業ブランチ `stage-10` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」。段階 10 はリモートの main をマージコミットで取り込み、作業ブランチに `docs/10-system-test/inputs.md` があること）。取り込みが競合したら、直さずに作業をやめ、競合したファイルを報告する
2. 小項目ごとに書く
   - 10-4
     - 「実行と結果の行の読み方」で、`test` が `integration` の最新の実行を読む。実行が無ければ、「実行」の 4 つを「—」、全シナリオを「未実施」にし、所有者が起動する実行を報告する
     - 実行: 最新の実行の URL、行の `fe`・`be`、実行日時（実行の `createdAt` を `YYYY-MM-DD HH:MM`（UTC）にしたもの）
     - 結果: 10-2 のすべての `TST` を 1 行ずつ。`scenarios[]` のその `tst` の `result` が `pass` なら「合格」で不合格の確認は「—」、ほかは「不合格」で不合格の確認に `failedChecks` を「、」で並べる。行の `result` が `error`（k6 の要約が無い）か、`scenarios[]` にその `tst` が無ければ「不合格」で、不合格の確認に「k6 の実行のエラー（終了コード <exitCode>）」と書く
     - 実行の履歴: まだ行の無い、読んだ実行ごとに 1 行（実行の URL、日時、fe、be、結果）。結果は、行の `result` が `pass` なら「合格」、ほかは「不合格」
   - 10-5
     - 10-3 のすべての `TST` ごとに、`test` が `load` で 3 語目がその `TST` の最新の実行を読む。実行が無ければ、実測値・件数・k6 の参考の値・実行の URL を「—」、結果を「未実施」にし、所有者が起動する実行を報告する
     - 結果: 実測値は `newrelic-nrql` の `value`、合格の条件は 10-3 の写し、件数は `count` と `requests`（例: `250 / 250`）、k6 の参考の値は `k6-run` の `scenarios[]` のその `tst` の `requests`・`failedRate`・`p95Ms`・`maxMs`。結果は `newrelic-nrql` の `result` が `pass` なら「合格」、`fail` なら「不合格」、`unmeasured` と `error` なら「未計測」。job `sli` の行が無い実行は「未計測」で、実測値と件数を「—」にする。k6 の計測値を合否に使わない
     - リソース使用量: 最新の実行の `resources[]` を、シナリオ・項目（`name`）・値・実行の URL で 1 行ずつ。値が `null` なら「—」
     - 実行の履歴: まだ行の無い、読んだ実行ごとに 1 行（実行の URL、シナリオ、日時、fe、be、結果）。結果は 10-5 の結果と同じ対応（合格 / 不合格 / 未計測）
   - 10-6
     - 10-4・10-5 の「結果」が「不合格」か「未計測」の `TST` ごとに 1 行。不具合は確かめた事実（不合格の確認か実測値と合格の条件、実行の URL）。行が無ければ、表を消して「なし（<理由>）」と書く
     - 原因: 引数で渡された原因だけを書く。渡されていない行は「未決定」、Issue は「—」、状態は「未決定」にし、報告に事実と、所有者が原因を渡す起動の形を書いて、Issue を作らない
     - 原因ごとの依頼（`stage-10.md` の「不具合の依頼と再試験」の表）
       - fe・be: 10-1 の入力記録のそのリポジトリに、依頼の Issue を作る（`git-issue-pr.md` の「変更を依頼する Issue」）。先に `gh issue list --repo <組織>/<リポジトリ> --state open --search "TST-<n>" --json number,title` で、題が `TST-<n>:` で始まる開いた Issue を探し、あれば作らずその URL を使う。本文は `.ccsdd/runs/issue-body-request-10-6-TST-<n>.md` に、確かめた事実（不合格の check、実測値）、実行の URL、試験した fe と be のコミット、根拠（infra のリポジトリ・パス・コミット）、受けた側がすること（`stage-08.md` の「8-3 の依頼の受け取り」の 1〜5。再び開くときのコメントは `インフラの依頼の取り込み: #<依頼の Issue 番号>`）を書く。題は `TST-<n>: <要約>`、段階のラベルを付けない
       - infra: 渡された番号の Issue を `gh issue reopen <番号> --comment "実環境試験の不具合: TST-<n> <実行の URL>"` で再び開く（既に開いていれば開き直さない）
       - シナリオ: Issue を作らない。報告に、10-2 か 10-3 を作り直すことを書く
     - Issue: fe・be は依頼の Issue の URL、infra は再び開いた Issue の URL、シナリオと未決定は「—」
     - 状態: 原因が未決定なら「未決定」。そのシナリオの最新の結果が「合格」で、Issue が閉じている（`gh issue view <番号> --repo <組織>/<リポジトリ> --json number,title,state,url`。シナリオは Issue なし）ときだけ「解消」。ほかは「依頼中」
     - 前の不具合の行のうち、最新の結果が合格になったシナリオの行は消さず、上の決まりで状態を更新する
   - 11-7: 下の「11-7 再試験結果」
3. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage <段階番号> --subitem <小項目 ID>` の終了コード 0 を確かめる。不合格なら指摘を直して再実行する（全試験の合格、全不具合の解消、試験の版の一致は判定（10-7・11-9）でだけ検査する）
4. `git status --porcelain -- <出力のパス>` が空なら、コミットせずに 5 へ進む（「変更なし」）。差分があれば、出力のパスだけを `git add` し、`docs: <小項目 ID> <成果物名>` でコミットして、`git push -u origin stage-<段階番号>` を実行する
5. 報告する: 作った・直したファイル、シナリオごとの結果、読まなかった実行と理由、10-1 の固定先と違う版の実行、「未実施」のシナリオと所有者が起動する実行（`.ccsdd/docs/how-to/stages/stage-10.md` の「試験の起動と承認」）、作った依頼の Issue と再び開いた Issue、原因が未決定の行と原因を渡す起動の形、gate-checker の結果。次に行うこと（10-4 の後は 10-5（起動済みなら 10-6）。10-5 の後は、不合格と未計測の有無によらず 10-6。10-6 の後は、不具合の行が無いか全行が「解消」なら 10-7、原因が「未決定」の行があれば原因を渡して 10-6 を起動し直す、ほかに「解消」でない行があれば「不具合の取り込み」。11-7 の後も同じ分け方で、10-7 の代わりに 11-8（再試験結果が「なし（理由）」のときも 11-8））

## 11-7 再試験結果

段階 10 の試験の workflow とシナリオ（`TST`）をそのまま使い、対策の適用の後の実行だけを読む（`stage-11.md` の「再試験」）。段階 10 の成果物（`docs/10-system-test/`）は変えない。

1. 作業ブランチ `stage-11` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」。リモートの main をマージコミットで取り込み、`gates/gate-10.md` の判定が Go か条件付き Go）
2. 対策の適用: 段階 10 の試験の後に稼働環境を変えた実行を、対策かどうかを問わずすべて探す（`stage-11.md` の「再試験」）
   - 基準の日時: main の `docs/10-system-test/integration-results.md`（10-4）と `docs/10-system-test/load-results.md`（10-5）の「結果」の各行の実行のうち、最も遅く始まった実行の開始の日時。実行の開始の日時は `gh run view <番号> --json jobs,conclusion,displayTitle,createdAt,url` の `createdAt`
   - 実行: `gh run list --workflow apply.yml --branch main --limit 100 --json databaseId,headSha,conclusion,attempt,startedAt,url` と `gh run list --workflow deploy.yml --branch main --limit 100 --json databaseId,headSha,conclusion,attempt,startedAt,url` のうち、`startedAt` が基準の日時より後の実行。その実行を、`attempt` で分けて読み、apply の workflow は job apply、デプロイの workflow は配る job の成功で残す（plan に変更の無い apply の実行は job apply が動かない）
     - 試行が 1 つの実行（`attempt` が 1）: `gh run view <番号> --json jobs,conclusion,headSha,attempt,startedAt,url` で job を読み、job apply か配る job が成功していれば残す。失敗していれば残さない
     - 再実行した実行（`attempt` が 2 以上。ロールバック、BE のホストを入れ替えた後のデプロイ、ロックが取れずに失敗した apply の job）: 試行 1 から `attempt` までの試行ごとに `gh run view <番号> --attempt <試行> --json jobs,conclusion,headSha,attempt,startedAt,url` で job を読み、job apply か配る job が成功した試行が 1 つでもあれば残す（最新の試行が失敗していても）。どの試行でも成功していなければ残さない（`.ccsdd/docs/reference/process/stages/stage-11.md` の「再試験」）
   - apply とデプロイの実行の日時は `createdAt` でなく `startedAt`（最新の試行の開始の日時）で読む。再実行した実行（`attempt` が 2 以上。ロールバック、BE のホストを入れ替えた後のデプロイ、ロックが取れずに失敗した apply の job）は、`createdAt` が最初の試行の日時のまま変わらない
   - 行ごとに種類（apply / デプロイ）、実行の URL、`headSha`、`startedAt`（`YYYY-MM-DD HH:MM`（UTC））。apply の行が無くてもよい
     - 実行の URL、`headSha`、`startedAt` は、`gh run list` の出力（`--attempt` を付けない）から書く。`--attempt` を付けた出力は job の結果を読むことにだけ使う（その `url` は試行の URL `…/attempts/<試行>` になる）
   - 稼働環境を変えた実行が無ければ、「対策の適用」「結果」「実行の履歴」「不具合」の表を消して、どれも「なし（<理由>）」と書き（理由は基準の日時と、その後に稼働環境を変えた実行が無いこと）、3〜5 を飛ばして 6 へ進む。再試験はしない
3. 結果: 「実行と結果の行の読み方」で、`createdAt` が「対策の適用」の最後の日時より後の実行だけを読む（試験の実行の日時は 10-4・10-5 と同じく `createdAt`。対策の適用の前に作られて後に再実行された試験の実行は読まない）。10-2 と 10-3 のすべての `TST` を 1 行ずつ（シナリオ、試験（外部結合 / 負荷）、結果、実行の URL）。値の対応は 10-4・10-5 と同じ（合格 / 不合格 / 未計測。実行が無ければ「未実施」で実行の URL は「—」）
4. 実行の履歴: まだ行の無い、読んだ実行ごとに 1 行（実行の URL、シナリオ（外部結合の実行はその実行の全 `TST` を「、」で並べる）、日時、fe、be、結果）。既にある行は消さない
5. 不具合: 10-6 と同じ（原因、依頼、Issue、状態の決め方）。原因が infra なら、渡された番号の 11-5 のモジュールの Issue を `gh issue reopen <番号> --comment "対策の適用後の再試験の不具合: TST-<n> <実行の URL>"` で再び開く。依頼の Issue の本文は `.ccsdd/runs/issue-body-request-11-7-TST-<n>.md`。無ければ、表を消して「なし（<理由>）」と書く
6. 手順（共通）の 3〜5 を、段階番号 11 で行う。報告に、未実施のシナリオと、所有者が起動する実行（`.ccsdd/docs/how-to/stages/stage-10.md` の「試験の起動と承認」と同じ。11-7 の再試験も同じ workflow）と、「対策の適用」のうち再実行した実行（`attempt` が 2 以上）の URL と試行の番号を書く

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表がそろっている、記入欄が残っていない、「参照元」のパスが存在する
- 10-4・10-5: 10-2・10-3 の全 `TST` に結果の行がある。実行の URL・コミット・値が `gh run view` の結果の行と同じ。「実行の履歴」の前の行が消えていない。10-5 の各行の実行の URL が実行の履歴にある。k6 の計測値で合否を決めていない
- 10-6: 不合格と未計測の全 `TST` に行がある。原因が渡されたとおりで、推測していない。原因ごとの Issue の形（fe・be・infra は URL、シナリオと未決定は「—」）。「解消」は Issue が閉じ、最新の結果が合格の行だけ
- 11-7: 「対策の適用」の各行が、段階 10 の試験の後に job apply か配る job が成功した試行のある実行で、漏れが無い（最新の試行が失敗した実行を含む）。「対策の適用」の日時が実行の `startedAt`（`createdAt` でない）。表なら、結果の各実行が「対策の適用」の最後の日時より後で、実行の履歴にあり、10-2・10-3 の全 `TST` に行がある。「なし（理由）」なら「結果」「実行の履歴」「不具合」も「なし（理由）」。`docs/10-system-test/` を変えていない
- 成果物・Issue・報告に、稼働環境の URL、New Relic のアカウント ID と画面の URL、問い合わせの本文、試験のデータの値が無い
