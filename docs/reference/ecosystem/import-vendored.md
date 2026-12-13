# import-vendored リファレンス

輸入物の取り込みスクリプト（`scripts/import-vendored.ts`）の使い方、入力、取り込まない skill、輸入の記録、照合、終了コードを示す。

結論: 取り込みスクリプトは、skills-vendored のクローンの指定したコミットから、skill を無改変で `vendored/<種類>/skills/<skill 名>/` に写し、輸入の記録 `vendored/vendored.lock` を書く。`--check` は書き込まずに、輸入物と輸入の記録を照合する。

この文書の構成（呼び出しから結果への順に読む）:

1. 使い方
2. 入力
3. 取り込まない skill
4. 輸入の記録
5. 照合（`--check`）
6. 終了コード

取り込みを行う手順は、[core の保守](../../how-to/maintain.md) の「輸入物の取り込み」にある。

## 1. 使い方

```bash
node scripts/import-vendored.ts --from <skills-vendored のクローン> --ref <skills-vendored のコミット> --skill <skill 名> --type <common|spec|fe|be> --license <SPDX の識別子>
node scripts/import-vendored.ts --check   # npm run check-vendored と同じ
```

- 輸入物を手で変えない。改変が要るときは、上流を fork し、fork から skills-vendored に取り込む（L178）

## 2. 入力

- `--ref` のコミットの git の内容（作業ツリーではない）から、skills-vendored の `.agents/skills/<skill 名>/` を `vendored/<種類>/skills/<skill 名>/` に写す。そのコミットに無いファイルは消し、種類を変えたときは古い置き場を消す
- `--type` は配る雛形の種類（`common` は全種類、`spec`・`fe`・`be` はその種類）。`--license` は SPDX の識別子

## 3. 取り込まない skill

- 取り込まない skill（終了コード 2）: フォルダの直下にライセンスの写し（`LICENSE`、`LICENCE`、`COPYING`。拡張子付きを含む）が無い、`claude/skills/` の skill 名と重なる、skills-vendored の `skills-lock.json` に無いか上流が GitHub でない

## 4. 輸入の記録

- 輸入の記録には、skill ごとに、skill 名、種類、skills-vendored の URL（認証情報を除く）とコミット、上流（リポジトリ、ref、パス、コミット、URL、skills の CLI のフォルダの hash）、ライセンス、ファイルごとの hash（改行を LF に揃えた SHA-256）を書く

## 5. 照合（`--check`）

- `--check` は `vendored/` の下のファイルを輸入の記録と照合する。hash の違い、記録のファイルが無い、記録に無いファイル、ライセンスの写しの無い記録があれば終了コード 1

## 6. 終了コード

| 終了コード | 意味 |
|---|---|
| 0 | 取り込んだ。`--check` では不一致が 0 件 |
| 1 | `--check` で不一致がある |
| 2 | 引数の誤り、または取り込まない skill |
