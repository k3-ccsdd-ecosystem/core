# core の文書の索引

core の文書を、読み手と問いから選ぶための索引と、文書の種類と書き方の決まり。

結論: 問いに当たる文書は「読み手と問いから文書へ」の表で選ぶ。文書は種類（how-to、reference、explanation）ごとのフォルダに置き、種類ごとの書くことと書かないことは「文書の種類」の表で決まる。

この文書の構成（文書を探すときは 1 だけ、文書を書くときは 2 と 3 を読む）:

1. 読み手と問いから文書へ
2. 文書の種類
3. 書き方の決まり

## 1. 読み手と問いから文書へ

| 読み手 | 問い | 文書 |
|---|---|---|
| 製品の開発者 | いま何をするか。どのコマンドをいつ実行するか | [how-to/stages/](./how-to/stages/)（段階ごとの手順の表）、[how-to/common.md](./how-to/common.md)（段階に共通の操作） |
| 製品の開発者、製品で動く AI | 12 段階で何を作り、どこで人が判定するか | 工程定義書: [stages/](./reference/process/stages/)（[段階に共通の進め方](./reference/process/common.md) と段階ごとの文書）、[gates.md](./reference/process/gates.md)、[ids.md](./reference/process/ids.md)、[plan-path-criteria.md](./reference/process/plan-path-criteria.md) |
| 製品の開発者 | 段階の skill をどう起動し、結果をどう読むか | [run-stage リファレンス](./reference/tools/run-stage.md) |
| 製品の開発者、所有者の操作を代わりに行うセッション | 所有者が事前に承認した操作を、どのセッションが代わりに行い、何を行わず、承認をどう残すか | [how-to/common.md](./how-to/common.md) の「人の判定の受け渡し」の「代行」 |
| 製品の開発者 | エコシステムの新しい版に上げるか。上げるときに何を作り直し、所有者が何をするか | [変更履歴](./reference/ecosystem/changelog.md)（core の main で読む）、上げる手順は [how-to/common.md](./how-to/common.md) の「core への追従」 |
| 製品の開発者 | 判定の後に製品の成果物かコードを変えるとき、どの段階をやり直し、変更の Issue をいつ閉じるか | [how-to/common.md](./how-to/common.md) の「製品の変更」 |
| 製品で動く AI、core の保守者 | gate-checker の使い方、結果の形式、完了条件の規則の書き方 | [gate-checker リファレンス](./reference/tools/gate-checker.md) |
| core の保守者 | 改善提案をどこで受け、外の変化と改善提案を評価して取り込むか見送るかをどう決め、core をどう変更し、検査し、配り、輸入物を取り込み、CI の部品を更新し、設定し、版を公開し、改善提案と変更要求の Issue をいつ閉じるか | [core の保守](./how-to/maintain.md) |
| core の保守者 | 公開した版の変更履歴の 1 件に、どの欄に何を書くか | [変更履歴](./reference/ecosystem/changelog.md) の「1 件の欄」「1 件の形」 |
| core の保守者 | 配布スクリプトが何をどこへ配り、何を記録するか | [sync-core リファレンス](./reference/ecosystem/sync-core.md) |
| core の保守者 | 取り込みスクリプトが何を写し、何を記録するか | [import-vendored リファレンス](./reference/ecosystem/import-vendored.md) |
| core の保守者 | 見張りのスクリプトがどの外のものの版をどこから読み、何を結果に書くか。検知の Issue を作るスクリプトが、どの題と本文の Issue を作るか | [watch-upstream リファレンス](./reference/ecosystem/watch-upstream.md)、読む場所の表: [watch-upstream.yaml](./reference/ecosystem/watch-upstream.yaml) |
| core の保守者 | 見張りの workflow をどう手動で起動し、検知の Issue をどう読み、失敗したときに何をするか | [core の保守](./how-to/maintain.md) の「外の版と脆弱性の見張り」 |
| core の保守者、エコシステムを改善する人 | エコシステムが何を保証し、どの手段で実現するか | 機能仕様書: [functions.md](./reference/ecosystem/functions.md) |
| core の保守者、エコシステムを改善する人 | どの資材がどの機能に属するか | 機能と資材の対応表: [assets.yaml](./reference/ecosystem/assets.yaml) |
| core の保守者、エコシステムを改善する人 | どのリポジトリが何を担い、どう配布されるか | 全体構成書: [overview.md](./explanation/overview.md) |
| 全員 | 文書で使う語の意味 | [用語](./reference/ecosystem/glossary.md) |
| core の保守者、エコシステムを改善する人 | なぜそうしたか | 決定記録: D: 管理リポジトリの `decisions.md`、L: [decisions-local.md](./explanation/decisions-local.md)、T: [template-spec の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-spec/blob/main/docs/decisions-local.md)、TF: [template-fe の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-fe/blob/main/docs/decisions-local.md)、TB: [template-be の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-be/blob/main/docs/decisions-local.md)、TI: [template-infra の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-infra/blob/main/docs/decisions-local.md)、TA: [template-app の decisions-local.md](https://github.com/k3-ccsdd-ecosystem/template-app/blob/main/docs/decisions-local.md) |

## 2. 文書の種類

文書は種類ごとのフォルダに置き、フォルダと種類を 1 対 1 にする。

| 種類 | 置き場 | 答える問い | 書くこと | 書かないこと |
|---|---|---|---|---|
| 索引 | `docs/README.md` | どこに何があるか | 読み手、問い、文書へのリンク | 中身の要約 |
| how-to | `how-to/` | いま何をするか | 順、行う人、コマンド、終わりの目印、次の操作 | 理由、経緯、決定の番号、skill の中の動き |
| reference | `reference/` | 決まりと仕様は何か | 規約、入力と出力、条件、結果、終了コード | 手順、理由、経緯、実測の日付と版 |
| explanation | `explanation/` | 全体はどうなっていて、なぜそうか | 全体像、部品の関係、決定、理由、代わりの案、経緯、実測の記録 | 手順と規約の本文の写し |

- 製品の `.ccsdd/docs/` には、`how-to/stages/`、`how-to/common.md`、`reference/process/`、`reference/tools/` を、core の `docs/` と同じ相対パスで配る。索引、`how-to/maintain.md`、`reference/ecosystem/`、`explanation/` は配らない
- 種類の表のどれにも当たらない文書が要るときは、文書を足さずにこの表を先に直す（[core の保守](./how-to/maintain.md) の「文書に指摘と変更を反映する」）

## 3. 書き方の決まり

- 機能仕様書は、資材のパスとコード上の識別子を書かない。資材のパスは機能と資材の対応表だけに書く
- 書き方は core の `claude/rules/documents.md` と `claude/rules/language.md` に従う。工程の中身は工程定義書を参照し、他の文書で繰り返さない
- 配る文書から配らない文書へは相対リンクを張らず、文書の名前と節の名前で指す
- 他の文書の節を指すときは、節の番号ではなく節の名前で指す（L114）
