# 対策一覧: TODO アプリ

## 参照元

- `docs/11-security-cost/threats.md`
- `docs/11-security-cost/cost.md`

## 単価

| サービス | 項目 | 単位 | 単価（USD） | 出所 | 取得日 |
|---|---|---|---|---|---|
| awswaf | Web ACL | 月 | 5.00 | https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/awswaf/current/ap-northeast-1/index.csv（版 20261201000000） | 2026-12-15 |

## 対策

| 脅威 | 案 | 対策 | 置き場 | 月額（USD） | 残存リスク |
|---|---|---|---|---|---|
| THR-1 | 案 1 | 追加しない | なし | 0.00 | 大量の要求で BE が止まる |
| THR-1 | 案 2 | 配信にレートの制限を置く | controls/waf/ | 5.00 | 制限より少ない要求の集中 |
| THR-2 | 案 1 | 追加しない | なし | 0.00 | 複製からの読み出し |
| THR-3 | 案 1 | ログインの試行の回数を制限する | be | 0.00 | 長い時間をかけた推測 |
| THR-3 | 案 2 | 追加しない | なし | 0.00 | パスワードの推測 |
| THR-4 | 案 1 | ルートユーザーに MFA を設定する | 運用 | 0.00 | MFA の装置の紛失 |
