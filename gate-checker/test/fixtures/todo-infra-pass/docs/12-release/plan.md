# リリース計画: TODO アプリ

<!-- 試験では、コミットの 6666…（fe の GATE-6）・4444…（be）を試験内で作った固定先のコミットに置き換える -->

## 参照元

- `docs/07-nfr/inputs.md`
- `docs/10-system-test/inputs.md`
- `docs/08-infra/architecture.md`
- `docs/08-infra/environments.md`
- `docs/08-infra/deploy.md`
- `docs/08-infra/operation.md`
- `docs/09-observability/sli.md`
- `docs/11-security-cost/evaluation.md`
- （入力）2-4 MVP スライス

## 範囲

| 項目 | 値 | 出所 |
|---|---|---|
| 環境 | prod | 8-2 環境とデプロイ方式 |
| fe | 6666666666666666666666666666666666666666 | （入力）6-3 接続済み FE |
| be | 4444444444444444444444444444444444444444 | （入力）5-7 実行環境要件 |
| ストーリー | US-1、US-2、US-3 | （入力）2-4 MVP スライス |

## 日程

| 項目 | 予定 | 出所 |
|---|---|---|
| リリース日 | 2026-12-20 | 所有者 example-owner（2026-12-15） |
| 次の見直し | 2027-03-15 | 11-8 評価レポート |

## 手順

| 順 | 操作 | 行う人 | workflow | 入力 | job |
|---|---|---|---|---|---|
| 1 | 起動 | 所有者 | `.github/workflows/deploy.yml` | `environment=prod` | — |
| 2 | 承認 | 所有者 | `.github/workflows/deploy.yml` | — | deploy-fe |
| 3 | 承認 | 所有者 | `.github/workflows/deploy.yml` | — | deploy-be |
| 4 | 疎通 | 所有者 | `.github/workflows/deploy.yml` | — | smoke |
| 5 | 記録 | Claude | — | — | — |

## ロールバック

| 手段 | 戻し先 | 実行の URL | fe | be | 使う条件 |
|---|---|---|---|---|---|
| デプロイの再実行 | 8-8 の稼働記録のデプロイ | https://github.com/example-org/todo-infra/actions/runs/102 | 6666666666666666666666666666666666666666 | 4444444444444444444444444444444444444444 | リリースのデプロイか疎通が不合格のとき。2027-01-09まで |
| 前の版に戻す | 7-2 の入力記録の更新履歴 | — | —（初回） | —（初回） | リリースした版の不具合で、前の版に戻すと所有者が決めたとき |

## 告知

| 相手 | 方法 | 時期 | 決めた人 | 日付 |
|---|---|---|---|---|
| 利用者 | リポジトリの README | リリース日 | example-owner | 2026-12-15 |

## 判定基準

| 基準 | 出所 | 確かめる人 |
|---|---|---|
| 段階 1〜11 の判定が承認 | gates.md の段階 12 の完了条件 | gate-checker |
| 計画に未決定が無い | gates.md の段階 12 の完了条件 | gate-checker |
| 範囲が 7-2 の固定先 | gates.md の段階 12 の完了条件 | gate-checker |
| 手順とデプロイの workflow の整合 | gates.md の段階 12 の完了条件 | gate-checker |
| 復旧の手順で確かめる | NFR-4 | 判定者 |
| 代表画面を所有者が開いて確かめる | 所有者 example-owner（2026-12-15） | 判定者 |
| 残るリスクを受け入れてリリースする | 11-8 評価レポート | 判定者 |

## 残るリスク

| 脅威 | 判断 | 残存リスク |
|---|---|---|
| THR-1 | 対策 | 制限より少ない要求の集中 |
| THR-2 | 受容 | 複製からの読み出し |
| THR-3 | 対策 | 長い時間をかけた推測 |
| THR-4 | 対策 | MFA の装置の紛失 |
