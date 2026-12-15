# 負荷試験結果: TODO アプリ

<!-- 試験では、コミットの 6666…（fe の GATE-6）・4444…（be）を試験内で作った固定先のコミットに置き換える -->

## 参照元

- `docs/10-system-test/load.md`
- `docs/10-system-test/inputs.md`

## 結果

| シナリオ | SLI | 実測値 | 合格の条件 | 件数 | k6 の参考の値 | 実行の URL | 結果 |
|---|---|---|---|---|---|---|---|
| TST-4 | SLI-1 | 0.12 | `<= 1` | 250 / 250 | 250 件、失敗 0%、p95 180 ms、最大 420 ms | https://github.com/example-org/todo-infra/actions/runs/203 | 合格 |

## リソース使用量

| シナリオ | 項目 | 値 | 実行の URL |
|---|---|---|---|
| TST-4 | BE のホストの CPU の使用率 | 35 | https://github.com/example-org/todo-infra/actions/runs/203 |
| TST-4 | BE のホストのメモリの使用率 | 48 | https://github.com/example-org/todo-infra/actions/runs/203 |

## 実行の履歴

| 実行の URL | シナリオ | 日時 | fe | be | 結果 |
|---|---|---|---|---|---|
| https://github.com/example-org/todo-infra/actions/runs/203 | TST-4 | 2026-12-15 04:00 | 6666666666666666666666666666666666666666 | 4444444444444444444444444444444444444444 | 合格 |
