# 発報試験結果: TODO アプリ

## 参照元

- `docs/09-observability/alerts.md`
- `docs/09-observability/runbook.md`

## 試験

| アラート | 方法 | 発報の操作 | 通知の受信 | 戻した確認 | 結果 |
|---|---|---|---|---|---|
| ALT-1 | しきい値の一時変更 | https://github.com/example-org/todo-infra/actions/runs/201 | 2026-12-12T01:10:00Z、owner-account | https://github.com/example-org/todo-infra/actions/runs/202（試験のしきい値の変数なし） | 合格 |
| ALT-2 | BE の停止 | 2026-12-12T02:00:00Z | 2026-12-12T02:12:00Z、owner-account | 2026-12-12T02:20:00Z に再開し、SLI-2 が回復 | 合格 |
| ALT-3 | しきい値の一時変更 | https://github.com/example-org/todo-infra/actions/runs/201 | 2026-12-12T01:20:00Z、owner-account | https://github.com/example-org/todo-infra/actions/runs/202（試験のしきい値の変数なし） | 合格 |
