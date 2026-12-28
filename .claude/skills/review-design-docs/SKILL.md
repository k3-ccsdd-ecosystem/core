---
name: review-design-docs
description: エコシステムの設計文書（docs/README.md、docs/explanation/overview.md、docs/reference/ecosystem/、docs/reference/process/stages/、docs/reference/process/gates.md、docs/reference/process/ids.md、docs/reference/process/plan-path-criteria.md）と設計 PR の差分を、決まった観点でレビューする。設計 PR のレビュー、設計文書の見直しを頼まれたときに使う
---

# 設計文書のレビュー

目的: 設計の変更を、コードではなく設計文書の差分で人がレビューできる状態を保つ（D28）。

この skill の構成: 入力、手順、観点ごとの確かめ方、報告の形。観点と重さの定義は、機能仕様書（`docs/reference/ecosystem/functions.md`）の F8-3 が正。

## 入力

- 引数: `$ARGUMENTS`。設計 PR の番号、コミットの範囲（`<base>..<head>`）、文書のパスのどれか。無ければ `origin/main` の設計文書の全体を対象にする
- 観点と重さ: `docs/reference/ecosystem/functions.md` の F8-3 を最初に読む
- 書き方の正: `docs/README.md`（文書の種類と書き方の決まり）、`claude/rules/language.md`、`docs/explanation/decisions-local.md` の「設計文書」の節

## 手順

1. 対象を宣言する
   - コミット（base と head）と、変わった文書の一覧（`git diff --stat <base>..<head> -- docs/`）
   - 全文を読む文書と、一部だけ読む文書を分けて書く。一部だけ読む文書は、読む節を書く
2. 観点 V1〜V8 で読む。観点ごとの確かめ方は下の表
3. 所見ごとに、根拠を検索で確かめる。箇所（ファイルと行）と件数を控える
4. 所見を重さ（重、中、軽）の順に報告する

- 所見にするのは、読んだファイルと検索で確かめた事実だけ。確かめていないことは「未確認」と書く
- 文書を直さない。直し方は所見に書く

## 観点ごとの確かめ方

| 観点 | 確かめ方 |
|---|---|
| V1 設計の言葉 | 機能仕様書で、資材のパス（`claude/`、`templates/`、`scripts/`、`gate-checker/`、`.github/`）、CLI のオプション（`--`）、コード上の識別子を検索する。gates.md で、規則の JSON のキー名、CLI のオプション、結果 JSON のフィールド名を検索する |
| V2 1 つの規則が 1 か所 | 規則の文言の特徴的な部分（10〜20 文字）で `docs/` を検索し、2 か所以上にあれば重複の候補にする |
| V3 範囲の外 | 製品固有の語、管理側の語（PoC、WBS、版の呼び名）、PR 番号、経緯の語（実測、当初）を検索する |
| V4 構成 | 各文書の冒頭の「結論:」と「この文書の構成:」、各章の先頭の役割の 1 行、手順の行の矢印（→）、表のセルの文の数を見る |
| V5 食い違い | 用語の定義の重複、節の名前での参照と見出しの一致、リンクの解決、機能一覧の機能 ID と機能の節の見出しの一致を見る |
| V6 1 つの変更が 1 か所の差分 | 1 行に複数の手順や条件が並ぶ行、200 文字を超える行を探す |
| V7 項目がそれだけで読める | 表の行と箇条書きの項目が「同上」「上記」「これ」で始まらないか、小項目の番号に名称が添えてあるかを見る |
| V8 資材の実態 | 下の「資材との照合」を行う |

### 資材との照合（V8）

1. skills-vendored、actions、すべての雛形（template-spec、template-fe、template-be、template-infra、template-app）の手元のクローンごとに、`git -C <クローン> log -1 --format=%H` が、そのリポジトリの main の最新（`gh api repos/k3-ccsdd-ecosystem/<リポジトリ>/commits/main --jq .sha`）と同じかを確かめる
2. core のクローンで、1 のクローンを渡して対応表を検査する（core の保守の「core の変更」のコマンドと同じリポジトリ）: `npm run check-spec-assets -- --repo skills-vendored=<パス> --repo actions=<パス> --repo template-spec=<パス> --repo template-fe=<パス> --repo template-be=<パス> --repo template-infra=<パス> --repo template-app=<パス>`
3. 不一致の `asset.orphan` を「対応表に無い資材」、`path.missing` を「対応表のパスが無い」として所見にする
4. 文書に書いたコマンド、オプション、終了コード、ファイル名を、資材で検索して確かめる。違えば「文書と資材の不一致」として所見にする

- クローンが無い、または main の最新と違うリポジトリは、`--repo` で渡さずに検査し、そのリポジトリを「未確認」と書く。クローンを pull やブランチの切り替えで変えない

## 報告の形

1. 読んだ範囲: 全文を読んだ文書、一部だけ読んだ文書と節、読んでいない文書
2. 所見の表: 番号、重さ、観点、所見、根拠（ファイル、行、件数）、直し方
   - 行ごとに、対象の文書が何を書く文書か、現状の例、直した後の例を添える
3. 未確認の事項: 確かめられなかったことと、その理由
