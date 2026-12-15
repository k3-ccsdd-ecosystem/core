# 再試験結果: TODO アプリ

## 参照元

- `docs/10-system-test/integration.md`
- `docs/10-system-test/load.md`
- `docs/10-system-test/inputs.md`

## 対策の適用

| 種類 | 実行の URL | コミット | 日時 |
|---|---|---|---|
| apply | https://github.com/example-org/todo-infra/actions/runs/301 | 0123456789abcdef0123456789abcdef01234567 | 2026-12-15 06:00 |

## 結果

| シナリオ | 試験 | 結果 | 実行の URL |
|---|---|---|---|
| TST-1 | 外部結合 | 合格 | https://github.com/example-org/todo-infra/actions/runs/302 |
| TST-2 | 外部結合 | 合格 | https://github.com/example-org/todo-infra/actions/runs/302 |
| TST-3 | 外部結合 | 合格 | https://github.com/example-org/todo-infra/actions/runs/302 |
| TST-4 | 負荷 | 合格 | https://github.com/example-org/todo-infra/actions/runs/303 |

## 実行の履歴

| 実行の URL | シナリオ | 日時 | fe | be | 結果 |
|---|---|---|---|---|---|
| https://github.com/example-org/todo-infra/actions/runs/302 | TST-1、TST-2、TST-3 | 2026-12-15 07:00 | 6666666666666666666666666666666666666666 | 4444444444444444444444444444444444444444 | 合格 |
| https://github.com/example-org/todo-infra/actions/runs/303 | TST-4 | 2026-12-15 07:30 | 6666666666666666666666666666666666666666 | 4444444444444444444444444444444444444444 | 合格 |

## 不具合

なし（最新の再試験の結果がすべて合格）
