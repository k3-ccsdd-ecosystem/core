# 評価レポート: todo

## 参照元

- `docs/11-security-cost/decisions.md`
- `docs/11-security-cost/countermeasures.md`
- `docs/11-security-cost/cost.md`
- `docs/11-security-cost/requests.md`
- `docs/11-security-cost/retest.md`

## 脅威と判断

| 脅威 | 種類 | 判断 | 対策 | Issue | PR |
|---|---|---|---|---|---|
| THR-1 | D | 対策 | 配信にレートの制限を置く | https://github.com/example-org/todo-infra/issues/40 | https://github.com/example-org/todo-infra/pull/41 |
| THR-2 | I | 受容 | — | — | — |
| THR-3 | S | 対策 | ログインの試行の回数を制限する | https://github.com/example-org/todo-be/issues/30 | https://github.com/example-org/todo-be/pull/31 |
| THR-4 | E | 対策 | ルートユーザーに MFA を設定する | — | — |

## コスト

| 項目 | 金額（USD） | 出所 |
|---|---|---|
| 見積の合計 | 10.84 | `docs/11-security-cost/cost.md` |
| 採った対策の月額 | 5.00 | `docs/11-security-cost/countermeasures.md` |
| 見積の総額 | 15.84 | `docs/11-security-cost/cost.md` |
| 上限 | 20.00 | NFR-10 |
| 実績 | 7.10 | 実績（2026-12-01〜2026-12-14、確かめた人: example-owner） |
| 同じ期間の見積 | 7.15 | 14 日 / 31 日 |
| 差 | -0.05 | 実績 − 同じ期間の見積 |

## 残るリスク

| 脅威 | 判断 | 残存リスク |
|---|---|---|
| THR-1 | 対策 | 制限より少ない要求の集中 |
| THR-2 | 受容 | 複製からの読み出し |
| THR-3 | 対策 | 長い時間をかけた推測 |
| THR-4 | 対策 | MFA の装置の紛失 |

## 見直し

| 項目 | 値 |
|---|---|
| 周期 | 3 か月 |
| 次の見直し | 2027-03-15 |
| 契機 | 次の見直しの日、.trivyignore.yaml の期限切れでの CI の失敗、予算アラートの通知 |
