# エコシステムの設計文書

CCSDD エコシステム自体の設計文書の索引と、エコシステムを変更するときの進め方を示す。

結論: エコシステムの設計は「文書の一覧」の文書で表す。振る舞いを変える変更は、設計文書の差分を先にレビューしてマージし、その後で資材を直す（D28）。

この文書の構成:

1. 文書の一覧
2. 変更の進め方
3. 対応表の検査

## 1. 文書の一覧

設計文書ごとに、答える問いと置き場所を示す。

| # | 文書 | 答える問い | 置き場所 |
|---|---|---|---|
| 1 | 全体構成書 | どのリポジトリが何を担い、どう配布されるか。用語の定義 | [overview.md](./explanation/overview.md) |
| 2 | 工程定義書 | 12 段階で何を作り、どこで人が判定するか | [stages/](./reference/process/stages/)（[段階に共通の進め方](./reference/process/common.md) と段階ごとの文書）、[gates.md](./reference/process/gates.md)、[ids.md](./reference/process/ids.md)、[plan-path-criteria.md](./reference/process/plan-path-criteria.md) |
| 3 | 機能仕様書 | エコシステムが何を保証し、どの手段で実現するか | [functions.md](./reference/ecosystem/functions.md) |
| 4 | 決定記録 | なぜそうしたか | D: 管理リポジトリの `decisions.md`、L: [decisions-local.md](./explanation/decisions-local.md)、T: [template-spec の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-spec/blob/main/docs/decisions-local.md)、TF: [template-fe の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-fe/blob/main/docs/decisions-local.md)、TB: [template-be の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-be/blob/main/docs/decisions-local.md) |
| 5 | 機能と資材の対応表 | どの資材がどの機能に属するか | [assets.yaml](./reference/ecosystem/assets.yaml) |

リファレンス（設計文書ではない）:

- [gate-checker リファレンス](./reference/tools/gate-checker.md): gate-checker の使い方、結果の形式、完了条件の規則の書き方。完了条件の設計は文書 2 の gates.md が正で、リファレンスはその実装を説明する

文書の扱い:

- 文書 3 は、資材のパスとコード上の識別子を書かない。資材のパスは文書 5 だけに書く
- 文書 2 と gate-checker リファレンスは、製品リポジトリへ配る（`.ccsdd/docs/`）。文書 1・3・5（`docs/explanation/overview.md`、`docs/reference/ecosystem/`）とこの索引は配らない
- 書き方は core の `claude/rules/documents.md` と `claude/rules/language.md` に従う。工程の中身は文書 2 を参照し、他の文書で繰り返さない
- 他の文書の節を指すときは、節の番号ではなく節の名前で指す（L114）

## 2. 変更の進め方

振る舞いを変える変更は、変更要求、設計 PR、実装 PR の順に進める（D28）。

| 手順 | 置き場所 | 差分 | マージの条件 |
|---|---|---|---|
| 1. 変更要求 | 変える資材のリポジトリの Issue（設計文書を変えるものは core） | — | — |
| 2. 設計 PR | core（文書 4 の D は管理リポジトリ、T・TF・TB は雛形） | 文書 1〜4 | 人が承認してマージする |
| 3. 実装 PR | 資材のあるリポジトリ | 資材と文書 5 | CI が対応表を検査する（「対応表の検査」） |

- 改善提案の受け口は、管理リポジトリの Issue（ラベル `backlog`。D17）。人が選んだ提案を、手順 1 の変更要求の Issue にする
- 設計 PR と実装 PR は、本文で変更要求の Issue を参照する
- 振る舞いを変えない修正（文書 1〜4 の記述が変わらない修正）は、手順 3 だけを行う
- 機能を足す・消すとき
  - 設計 PR: 機能仕様書の節を足す・消す
  - 実装 PR: 機能一覧の行を、対応表と一緒に足す・消す。機能一覧と対応表の機能 ID の一致を CI が検査するため（L71）
- 完了条件を変えるときは、設計 PR で gates.md を直し、実装 PR で gate-checker の規則とテンプレートを直す
- 資材が core 以外のリポジトリ（例: template-spec）にあるときは、そのリポジトリに実装 PR を出し、マージの後で文書 5 の変更を core に PR で出す。core の CI が雛形の main と文書 5 を照らすため（L144）

## 3. 対応表の検査

core の CI が、PR ごとと main への push ごとに、core と 3 つの雛形の main を対応表と照らす。検査の内容は、機能仕様書の F8-2（機能と資材の対応の検査）にある。

手元でも、core のクローンで同じ検査を行う。雛形も照らすときは、雛形のクローンを `--repo <リポジトリ名>=<クローンのパス>` で渡す。渡さない雛形は検査しない。

```bash
npm run check-spec-assets
npm run check-spec-assets -- --repo template-spec=../template-spec --repo template-fe=../template-fe --repo template-be=../template-be
```

- 雛形で照らすのは、渡したクローンの追跡中のファイル。CI と同じ結果にするには、クローンを雛形の main の最新にしてから渡す
