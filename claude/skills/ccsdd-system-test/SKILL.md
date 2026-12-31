---
name: ccsdd-system-test
description: 段階 10 の中項目「設計」を行う。小項目 10-2 外部結合試験シナリオ（MVP のストーリーごとの TST-n と k6 のスクリプト integration.js）、10-3 負荷試験シナリオ（負荷の上限、性能目標ごとの TST-n、SLI の NRQL、シナリオごとの k6 のスクリプト load/TST-n.js）。10-1 入力記録の固定先、7-3 非機能要件書、9-2 SLI 定義から書く。試験シナリオとスクリプトの作成・修正を頼まれたときに使う。
argument-hint: "10-2 | 10-3"
metadata:
  ccsdd-stage: "10"
  ccsdd-subitems: "10-2 10-3"
---

# 実環境試験の設計（小項目 10-2、10-3）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`10-2`、`10-3`）。残りは補足（作り直しの理由、所有者が決めた直す点（`補足: <直す点>`）など）
- 対応表と書く範囲: `.ccsdd/docs/reference/process/stages/stage-10.md`（特に「書く範囲」と、「試験のツールとスクリプト」「試験のデータ」「負荷の上限」「SLI の実測」）。完了条件: `.ccsdd/docs/reference/process/gates.md` の「段階 10 の完了条件」。ID: `.ccsdd/docs/reference/process/ids.md`
- 同じリポジトリの入力: `docs/10-system-test/inputs.md`（10-1）、`docs/07-nfr/requirements.md`（7-3）、`docs/09-observability/sli.md`（9-2）、`docs/08-infra/`（8-1 構成図、8-8 稼働記録。名前の欄を埋めるため）、IaC のコード（`envs/`、`modules/`、`observability/`。APM のアプリ名など IaC が付ける名前）。10-3 は、`docs/10-system-test/defects.md`（10-6 不具合の一覧）があれば、負荷試験シナリオの `TST` で、原因が「シナリオ」、状態が「解消」でない行も読む
- 他リポジトリの入力: 10-1 の入力記録の固定先。`git show <コミット>:<パス>` で読み、作業ツリーにコピーしない（`commands.md`）。10-2 は 2-2 ストーリー群（`.feature`）、2-4 MVP スライス、1-6 制約一覧、6-4 E2E 結果、4-5 openapi.yaml。10-3 は 4-5 openapi.yaml と 1-6 制約一覧
- 構成規約: ルートの `CLAUDE.md`（k6 のスクリプトの決まり）
- テンプレート → 出力

| 小項目 | テンプレート | 出力 |
|---|---|---|
| 10-2 | `.ccsdd/templates/infra/10-system-test/integration.md` | `docs/10-system-test/integration.md`、`docs/10-system-test/integration.js` |
| 10-3 | `.ccsdd/templates/infra/10-system-test/load.md` | `docs/10-system-test/load.md`、`docs/10-system-test/load/TST-<n>.js` |

- 守る規約: `.claude/rules/`（特に security.md、commands.md、documents.md、ids.md、git-issue-pr.md）

## 守ること

- 試験を実行しない。手元で `k6` を実行せず（settings の deny）、試験の workflow を起動しない（`gh workflow run` は deny）。スクリプトの検査は試験の workflow の job `check` が行う
- 稼働環境の URL、接続情報の値、New Relic のアカウント ID と画面の URL を、成果物・スクリプト・報告に書かない（`security.md`）

## 書く範囲

正は `stage-10.md` の「書く範囲」。要点:

- 10-2: 連携先（表か「なし（理由と `CST`）」）とシナリオ（ID、ストーリー、連携先、確かめる受け入れ条件、確かめること）。MVP のストーリーごとに、連携先ごとに 1 行
- 10-3: 上限（項目、上限、出所。同時数、時間、総リクエスト数の 3 行）、シナリオ（ID、要件、SLI、操作、負荷、計測の NRQL、件数の NRQL、合格の条件）、リソース使用量（項目、計測の NRQL）
- 書かないこと: 接続情報の値、稼働環境の URL、データの全体の状態を変える操作、上限を超える負荷、目標の値の変更、New Relic のアカウント ID と画面の URL

## 手順

成果物が既にあっても、現在のインプットから作り直して上書きする（`.claude/rules/documents.md` の「作り直し」）。`TST` の番号は 2 つの文書の表を通して採番し、作り直しでは同じ対象（ストーリーと連携先、要件と操作）に同じ ID を使い、既にある番号を変えない。

1. 作業ブランチ `stage-10` を用意し、段階の開始を確かめる（`git-issue-pr.md` の「段階 3〜12 の作業ブランチ」。段階 10 はリモートの main をマージコミットで取り込み、作業ブランチに `docs/10-system-test/inputs.md` があること）。取り込みが競合したら、直さずに作業をやめ、競合したファイルを報告する
2. 10-1 の入力記録の固定先のコミットが手元に無ければ、`git fetch https://github.com/<リポジトリ>.git <コミット>` で取得する
3. 小項目ごとに書く
   - 10-2
     - 連携先: 1-6 の「外部連携先と試験環境の有無」の行から書き、出所にその `CST` を書く。連携先が無ければ、表を消して「なし（<理由と CST-n>）」と書く。接続情報は所在（例: BE の設定値の名前）だけを書く
     - シナリオ: 2-4 の「スライス」で MVP が「含む」の `US` ごとに、連携先ごとに 1 行。「確かめる受け入れ条件」は、そのストーリーの `.feature` の `US-<n>-AC<m>` のうち、試験が作ったデータに対して相対で確かめられるもの（1 件も無いときの表示など、データの全体の状態を前提にするものは入れない）。1 つも無いストーリーは、報告に書く
     - 「確かめること」: 送る操作（4-5 の `API`）と、応答と結果で確かめることを短句で。作ったデータを消す操作が 4-5 に無ければ、作ったデータを残すことを書く
     - `integration.js`: executor は `shared-iterations` か `per-vu-iterations`、1 VU・1 反復で、シナリオを表の順に行う。各シナリオで `stage-10.md` の「試験のツールとスクリプト」の 1〜3 を確かめ、要求と check にタグ `tst`（値は `TST` の ID）を付け、`options.thresholds` に各 `TST` の `checks{tst:<ID>}` の `rate==1` を置く。check の名前は `<ID> <確かめること>` で始める（10-4 が不合格の check の名前を書くため）
   - 10-3
     - 不具合の行: 入力の不具合の一覧の行（原因が「シナリオ」、状態が「解消」でない行）ごとに、「不具合」の事実（不合格の check、実測値、「未計測」）が再び起きない形に、そのシナリオの行とスクリプトを作り直す。補足に直す点があれば、それに従う。行も補足も無いシナリオは、今の入力から作る（`stage-10.md` の「不具合の依頼と再試験」）
     - 上限: 同時数、時間、総リクエスト数の値を 7-3 の `NFR`（性能、コスト上限など）か 1-6 の `CST` から決め、出所に書く。値は数と単位（例: `5 VU`、`60 秒`、`5m`、`1,000 回`）。入力に無い値は暫定で決めず、「未決定（<無い値>）」と書き、出所を「—」にする（判定でだけ不合格）。報告に、無い値を 7-3 の要件として伝える入口（`/ccsdd-nfr 7-3 要件を伝える`）と、段階 7・8・9 を再判定してから 10-3 を作り直すことを書く（`stage-10.md` の「負荷の上限」）
     - シナリオ: 7-3 の「性能」の節の `NFR` のうち、9-2 の「目標値」の区分が「目標値」の要件ごとに 1 行以上。「SLI」はその `NFR` を「根拠」に持つ 9-2 の `SLI`、「操作」は負荷を掛ける 4-5 の `API`
     - ブラウザのシナリオ: 計測の NRQL の `FROM` が New Relic のブラウザエージェントのイベント（`PageView`、`PageViewTiming`、`PageAction`、`BrowserInteraction`、`AjaxRequest`、`JavaScriptError`、`UserAction`）の SLI のシナリオは、ブラウザのシナリオにする。「操作」は、目印の要求に使う 4-5 の `API`（この列の ID の種類は `API` だけ。開く画面の ID を書かない）（`stage-10.md` の「試験のツールとスクリプト」）
     - 計測の NRQL: 9-2 の計測方法の名前の欄（例: アプリ名）を IaC が付けた名前で埋め、インラインコードで書く。`SINCE` と `UNTIL` を書かない。FACET と TIMESERIES を使わない（結果が 1 つの数値になる形）
     - 件数の NRQL: `count(*)` で、スクリプトがタグ `tst` を付けて送る要求をすべて数える条件にする（条件が狭いと件数が届かず「未計測」になる）。`setup`・`teardown` の後片付けの要求に `tst` を付けると、それも要求の数に入る。付けないなら、件数の条件からも外れることを確かめる。ブラウザのシナリオは、画面を開くたびに 1 件以上できるブラウザのイベント（例: `PageView`）を、計測の NRQL と同じ条件で数える（部品は、件数を目印の要求の数と比べる）
     - 合格の条件: `<`、`<=`、`>`、`>=` と数値をインラインコードで（例: `` `<= 1` ``）。値は要件の値を、計測の NRQL の結果の単位にして写す
     - 負荷: executor、到着率か反復の数、時間、同時数。どれも上限を超えない
     - リソース使用量: BE のホストの CPU とメモリなど、段階 11 のコストの評価が読む量を、9-2 と同じ計測元の NRQL で書く
     - `load/TST-<n>.js`: 1 つのシナリオだけを持つ。executor は `constant-arrival-rate` か `shared-iterations`。`maxVUs`（か VU の数）を同時数の上限以下にする。`duration`（`shared-iterations` では `maxDuration`）と `gracefulStop` を明示し、その和を時間の上限以下にする（`k6 inspect --execution-requirements` の `totalDuration` は `gracefulStop`（既定 30 秒）を含み、`shared-iterations` では `maxDuration`（既定 10 分）も含むため）。`options.thresholds` に `checks{tst:<ID>}` の `rate==1` と、`http_reqs` の `{ threshold: "count<=<総リクエスト数の上限>", abortOnFail: true }` を置く
     - ブラウザのシナリオの `load/TST-<n>.js`: 上の決まりに加えて、scenario の options に `browser: { type: 'chromium' }` を置き、反復ごとに、`k6/browser` で `__ENV.FE_URL` の画面を開き（ページは反復の終わりに閉じる）、その後に、タグ `tst` を付けた目印の `k6/http` の要求を 1 回送る。画面の表示と目印の要求の応答を、タグ `tst` を付けた check で確かめる。ブラウザの要求は `http_reqs` に入らないので、反復の数と目印の要求の数の和を総リクエスト数の上限以下にする（`stage-10.md` の「負荷の上限」）
   - 両方: スクリプトは k6 の組み込みのモジュールだけを import し（URL、ファイル、`k6/x/` の拡張を使わない）、`handleSummary` を書かない。稼働環境の URL と実行の ID は `__ENV.FE_URL`、`__ENV.BE_URL`、`__ENV.RUN_ID` で受け取る。「試験のデータ」を守る（作るデータの名前に `ccsdd-test <RUN_ID>` を含め、終わりに作ったデータだけを消す。消す操作が 4-5 に無ければ残し、文書に書く）
4. 「セルフレビューの観点」で見直し、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 10 --subitem <小項目 ID>` の終了コード 0 を確かめる。不合格なら指摘を直して再実行する（全 MVP ストーリー・全性能目標の対応は判定（10-7）でだけ検査する。「未決定」の上限は小項目では合格）
5. `git status --porcelain -- <出力のパス>` が空なら、コミットせずに 6 へ進む（「変更なし」）。差分があれば、出力のパスだけを `git add` し、`docs: <小項目 ID> <成果物名>` でコミットして、`git push -u origin stage-10` を実行する
6. 報告する: 作った・直したファイルと `TST`、gate-checker の結果、入れなかった受け入れ条件と理由（10-2）、残す試験のデータ、「未決定」の上限と伝える入口（10-3）、読んだ不具合の行と直した点（10-3）、入力に無く暫定で決めたこと、所有者が行うこと（試験の workflow の起動と承認。`.ccsdd/docs/how-to/stages/stage-10.md` の「試験の起動と承認」）

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表と列の名前がそろっている（試験の部品が節と列の名前で読む）、記入欄が残っていない、「参照元」のパスが存在する、「書かないこと」が入っていない
- 10-2: MVP の全ストーリーに行があり、「ストーリー」がちょうど 1 つの `US`、「確かめる受け入れ条件」がそのストーリーのもの。スクリプトが表の各行の「確かめること」を確かめ、各 `TST` に `checks{tst:<ID>}` のしきい値がある
- 10-3: 上限の 3 行の値と出所が入力にある。全性能目標に行があり、SLI の根拠が行の要件。件数の NRQL が、スクリプトが `tst` を付けて送る要求をすべて数える。スクリプトの VU の数、`duration`（か `maxDuration`）と `gracefulStop` の和、`http_reqs` のしきい値が上限以下。ブラウザの SLI のシナリオがブラウザのシナリオの形で、反復の数と目印の要求の数の和が総リクエスト数の上限以下。入力の不具合の行ごとに、その事実が再び起きない直しがある
- スクリプト: 組み込みのモジュールだけ、`handleSummary` が無い、URL と実行の ID が環境変数、試験が作っていないデータを変えない
