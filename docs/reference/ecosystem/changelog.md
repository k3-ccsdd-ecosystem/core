# 変更履歴

公開した版（core のコミットと、すべての雛形のコミットの組）ごとに、製品の側が上げるかを決める材料と、上げるときに要ることを示す。

結論: 1 件が 1 つの版で、新しい版を上に置く。どの欄も 1 つ前の版との差を書き、当てはまるものが無い欄は「なし」と書く。この文書は製品のリポジトリに配らないため、製品の側は core の main で読む。

この文書の構成（版を探すときは 1、欄の意味を知るときは 2、1 件を書くときは 2 と 3 を読む）:

1. 公開した版
2. 1 件の欄
3. 1 件の形

版と版の公開の決まりは [機能仕様書](./functions.md) の F5-7（版の公開と変更履歴）、1 件を足す手順と欄ごとの値の決め方は [core の保守](../../how-to/maintain.md) の「版の公開」にある。

## 1. 公開した版

版ごとの 1 件を、新しい版を上にして並べる。

- 製品が版を飛ばして上げるときは、製品の版の記録の core のコミットより後の版の 1 件を、すべて合わせて読む
- 公開した版の 1 件は消さない

### 2027-01-01 521b5ea

- コミット
  - core: 521b5ea820b8596ee4554fc8f15f6d2012d027c1
  - template-spec: 2e109a802ecdded0ebe29513516efdca02bb691b
  - template-fe: c70d2d10f2e00ecc759b8be62116e324327840b1
  - template-be: 24dabf16d1c1edf7c31f71908d447b11fef30a1d
  - template-infra: 33fefb950467857cdfe8e14b7cff6ab6b2199485
  - template-app: c76123060fd288638d4dc204f0c6cea6c23e1c87
- 変えたこと
  - 11-3 のコスト見積は、`RES-<n>` の IaC のリソースが作る課金の項目ごとに行を置き、IaC に大きさの指定が無い課金（例: 大きさの指定が無いルートボリューム）の大きさを「前提」の項目にする。月額が「未決定」の行があれば、金額の上限の「見積の合計」と判定は「未決定」になる（core #309）
  - BE のデータ用のボリュームの AZ を、BE のサブネットの AZ から取り、インスタンスの属性から取らない決まりを、template-infra の構成規約（`CLAUDE.md`）、8-6・9-6 の実装ループ、レビューの観点に足した。インスタンスの入れ替えで、ボリュームが作り直されない（core #312）
  - workflow の部品 `terraform-plan`・`terraform-apply` が、Terraform の出力を実行のログに出さない。ログに出るのは、件数、apply の進み具合（リソースのアドレスと操作）、診断の重さ・要約・アドレス・ファイル名と行だけ。plan の要約（Summary と PR のコメント）に「置き換えの理由」の列を足した。apply を承認する人は、ログでなく要約を読む。この版より前の部品で実行した実行のログは変わらず、Terraform の出力が残る。すべての雛形の workflow が参照する部品の SHA を `224e062` にした（core #313）
  - template-be の `package-lock.json` の推移の依存 `ws` を、8.23.2 から、脆弱性の公表の直った 8.23.4 にした。`package.json` は変えていない（template-be #42）
- 改善提案と変更要求の Issue: core #277、core #278、core #290、core #297、core #309、core #312、core #313、template-be #42
- 互換を壊すか: 壊さない
- 急ぎか: 急ぎでない
- 完了条件が変わった段階: なし
- 雛形から写すファイルの変更
  - template-spec: 写すファイル: `.github/workflows/ci.yml`
  - template-fe: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`
  - template-be: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`、`package-lock.json`
  - template-infra: 写すファイル: `.github/workflows/apply.yml`、`.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/deploy.yml`、`.github/workflows/pr-body.yml`、`.github/workflows/system-test.yml`、`CLAUDE.md`
  - template-app: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`
- 所有者だけができる操作
  - なし
- 消した資材と代わり
  - なし
- 取り込んだ外のものと版
  - なし

### 2026-12-31 82a13f4

- コミット
  - core: 82a13f4c19b44186fe0cf82c96275eea7b54a2ea
  - template-spec: 6b526c0244b1f2d490f955d47aa12fe92df7038a
  - template-fe: 44190e1a4d72cb6b7bd60f0ad47ceefecf947efb
  - template-be: 731beee8070b5082097dc79246c9985d4157c4dc
  - template-infra: 67e0aeaf2a96fc05961b5557aa23410690869216
  - template-app: ab7998595a8049c25439be8352f7310c8aa4088b
- 変えたこと
  - 計測の NRQL が New Relic のブラウザエージェントのイベント（`PageView` など）を読む SLI の負荷試験を、10-3 が、`k6/browser` で FE の画面を開き、タグ `tst` を付けた目印の要求を送るブラウザのシナリオで書き、試験の workflow の部品 `k6-run` が、runner のイメージの Google Chrome でサンドボックスを外さずに動かす。原因が「シナリオ」の不具合で 10-3 を起動し直すと、10-3 が不具合の一覧の、原因がシナリオで解消でない行を読む。すべての雛形の workflow が参照する部品の SHA を `089bea4` にした（core #273）
- 改善提案と変更要求の Issue: core #272、core #273
- 互換を壊すか: 壊さない
- 急ぎか: 急ぎ
- 完了条件が変わった段階: なし
- 雛形から写すファイルの変更
  - template-spec: 写すファイル: `.github/workflows/ci.yml`
  - template-fe: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`
  - template-be: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`
  - template-infra: 写すファイル: `.github/workflows/apply.yml`、`.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/deploy.yml`、`.github/workflows/pr-body.yml`、`.github/workflows/system-test.yml`、`CLAUDE.md`
  - template-app: 写すファイル: `.github/workflows/ci.yml`、`.github/workflows/close-issues.yml`、`.github/workflows/pr-body.yml`
- 所有者だけができる操作
  - なし
- 消した資材と代わり
  - なし
- 取り込んだ外のものと版
  - なし

### 2026-12-30 8b15a46

- コミット
  - core: 8b15a46dc50a1aade9a1b9036e5f83015e3a8e7c
  - template-spec: 4ec7c34b42b64ac8debabd62939e9ae8e23285fd
  - template-fe: 815e8f76254b30230b41031f9dafd021b49358d7
  - template-be: dc99ece2c7cef93a94984ac15146c6a475f768f1
  - template-infra: 01ccd8d9df7c652bafe31f5ee2e44a1300b095a5
  - template-app: 7f151ca084c550870cb2853f3b9f7b0c594fce80
- 変えたこと
  - アプリ用の雛形の開発時の依存 `node-gyp` を、`package.json` の `overrides` で 13.2.0 にした。`tar` が 7.5.24 から 8.2.3 になり、`npm audit` が示していた high の脆弱性の公表が無くなる（template-app #9）
- 改善提案と変更要求の Issue: template-app #9
- 互換を壊すか: 壊さない
- 急ぎか: 急ぎでない
- 完了条件が変わった段階: なし
- 雛形から写すファイルの変更
  - template-spec: なし
  - template-fe: なし
  - template-be: なし
  - template-infra: なし
  - template-app: 写すファイル: `package.json`、`package-lock.json`
- 所有者だけができる操作
  - なし
- 消した資材と代わり
  - なし
- 取り込んだ外のものと版
  - `node-gyp`（template-app の `package.json` の `overrides`）: 12.4.0 → 13.2.0

### 2026-12-29 adb4b0f

- コミット
  - core: adb4b0f4fbc994cc8f967370c91f9ecfa2a0dc50
  - template-spec: 06d30fc07fe56617c1147361c0ef8c9c41710bf4
  - template-fe: 361148f00092f3ed644dd1f2a8aa16e2fd097785
  - template-be: 93b7e6c824d99f5be6502bb935b44b707dfed1c7
  - template-infra: 1aacbf46500d9f177b8ebe06d30a455bd9030fcd
  - template-app: 4778b3184378aa6171dd9fdb048baddd5ecb3bef
- 変えたこと: 最初の版。前の版が無い
- 改善提案と変更要求の Issue: core #146、core #148、core #149、core #150、core #151、core #152、core #153、core #154、core #155、core #156、core #157、core #159、core #160、core #161、core #162、core #163、core #164、core #165、core #166、core #167、core #172、core #175、core #177、core #181、core #186、core #187、core #191、core #192、core #195、core #202、core #211、core #222、core #225、core #226、core #231、core #234、core #237、core #240、core #243、core #246、core #249、core #250、core #253、template-fe #31、template-app #1、template-app #5、actions #10、actions #15
- 互換を壊すか: 壊す（作り直す段階: 段階 1〜12）
- 急ぎか: 急ぎでない
- 完了条件が変わった段階: 段階 1〜12
- 雛形から写すファイルの変更: 最初の版。前の版が無い
- 所有者だけができる操作: 最初の版。前の版が無い
- 消した資材と代わり: 最初の版。前の版が無い
- 取り込んだ外のものと版: 最初の版。前の版が無い

## 2. 1 件の欄

1 件は、見出しと次の欄を持つ。欄を省かない。

| 欄 | 書くこと | 当てはまるものが無いとき |
|---|---|---|
| 見出し | 公開の日付（1 件を足す PR を作った日。YYYY-MM-DD）と、版の core のコミットの先頭 7 桁 | — |
| コミット | 版の、core と template-spec、template-fe、template-be、template-infra、template-app のコミット。どれも 40 桁 | — |
| 変えたこと | 1 つ前の版からの変更。変更要求の Issue ごとに 1 行で、製品の側から見える変わり方を書く | なし |
| 改善提案と変更要求の Issue | 版に入れた改善提案と変更要求の Issue（リポジトリ名と番号） | なし |
| 互換を壊すか | 「壊す」か「壊さない」。壊すときは、上げるときに作り直す段階 | — |
| 急ぎか | 「急ぎ」か「急ぎでない」 | — |
| 完了条件が変わった段階 | 段階の番号。製品が 1 つ前の版から上げたときに、追従の PR の検査が「再判定が要る段階」の警告に出しうる段階をすべて含む | なし |
| 雛形から写すファイルの変更 | 雛形ごとに、変わったファイルのパスを、写すファイルと骨組みのファイルに分けて書く | 雛形ごとに「なし」 |
| 所有者だけができる操作 | 製品のリポジトリの種類ごとに、製品の側で所有者が行う操作と、その手順の置き場 | なし |
| 消した資材と代わり | 消した資材のパスと、代わりの資材のパス | なし |
| 取り込んだ外のものと版 | 取り込んだ外のもの（輸入した skill、依存、外の Actions、ツール）の名前と、前の版と新しい版 | なし |

- 互換を壊す版と急ぎの版の決まりは、機能仕様書の F5-7 の「結果と条件」にある
- 互換を壊すときに作り直す段階は、完了条件が変わった段階と、テンプレートの形が変わった段階
- 写すファイルは、雛形の README の「ディレクトリとファイル」で変更のしかたが「雛形に合わせる」のファイル。骨組みのファイルは、同じ表の変更のしかたに「（骨組み）」とあるファイル
- 代わりの資材が無いときは、消した資材のパスの後に「代わりなし」と書く
- 前の版が無い最初の 1 件の欄の値は、機能仕様書の F5-7 の「結果」にある

## 3. 1 件の形

「公開した版」の先頭に、次の形で足す。`<` と `>` で囲んだところを、欄の値に置き換える。`|` で区切ったところは、どれか 1 つを書く。

```markdown
### <公開の日付（YYYY-MM-DD）> <版の core のコミットの先頭 7 桁>

- コミット
  - core: <40 桁>
  - template-spec: <40 桁>
  - template-fe: <40 桁>
  - template-be: <40 桁>
  - template-infra: <40 桁>
  - template-app: <40 桁>
- 変えたこと
  - <なし | <変えたこと>（<リポジトリ名> #<変更要求の Issue の番号>）>
- 改善提案と変更要求の Issue: <なし | <リポジトリ名> #<番号>、<リポジトリ名> #<番号>>
- 互換を壊すか: <壊さない | 壊す（作り直す段階: 段階 <n>、段階 <n>）>
- 急ぎか: <急ぎでない | 急ぎ>
- 完了条件が変わった段階: <なし | 段階 <n>、段階 <n>>
- 雛形から写すファイルの変更
  - template-spec: <なし | 写すファイル: <パス>、<パス>。骨組み: <パス>>
  - template-fe: <なし | 写すファイル: <パス>。骨組み: <パス>>
  - template-be: <なし | 写すファイル: <パス>。骨組み: <パス>>
  - template-infra: <なし | 写すファイル: <パス>。骨組み: <パス>>
  - template-app: <なし | 写すファイル: <パス>。骨組み: <パス>>
- 所有者だけができる操作
  - <なし | <リポジトリの種類>: <操作>（<手順の置き場>）>
- 消した資材と代わり
  - <なし | <消した資材のパス> → <代わりの資材のパス | 代わりなし>>
- 取り込んだ外のものと版
  - <なし | <名前>: <前の版> → <新しい版>>
```

- 変えたこと、所有者だけができる操作、消した資材と代わり、取り込んだ外のものと版は、1 つにつき 1 行の箇条にする
- 写すファイルか骨組みのファイルの一方だけが変わった雛形は、変わったほうだけを書く
- 前の版が無い最初の 1 件では、変えたこと、雛形から写すファイルの変更、所有者だけができる操作、消した資材と代わり、取り込んだ外のものと版のそれぞれを、下の箇条を持たない 1 行（例: `- 変えたこと: 最初の版。前の版が無い`）にする。互換を壊すかは `壊す（作り直す段階: 段階 1〜12）`、完了条件が変わった段階は `段階 1〜12` と書く
