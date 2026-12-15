# アラート一覧: TODO アプリ

## 参照元

- `docs/09-observability/sli.md`
- `docs/09-observability/operations.md`

## 通知

| 通知 | 種類 | 値の置き場 | 受ける人 |
|---|---|---|---|
| 所有者のメール | メール | `ALERT_EMAIL` | owner-account |

## アラート

| ID | アラート | SLI | 条件 | しきい値 | 評価の窓 | 通知 | モジュール |
|---|---|---|---|---|---|---|---|
| ALT-1 | 一覧の応答時間の超過 | SLI-1 | 95 パーセンタイルがしきい値を超える | 1 秒 | 5 分 | 所有者のメール | `observability/apm/` |
| ALT-2 | BE の停止 | SLI-2 | ping の失敗が続く | 成功の割合が 100% 未満 | 10 分 | 所有者のメール | `observability/synthetics/` |
| ALT-3 | BE のホストのメモリの逼迫 | SLI-3 | 使用率がしきい値を超える | 90% | 15 分 | 所有者のメール | `observability/apm/` |
