# 稼働記録: TODO アプリ

<!-- 試験では、コミットの 6666…（fe の GATE-6）・4444…（be）を試験内で作った固定先のコミットに置き換える -->

## 参照元

- `docs/08-infra/environments.md`
- `docs/08-infra/deploy.md`

## apply

| 実行の URL | コミット | 日時 | 結果 |
|---|---|---|---|
| https://github.com/example-org/todo-infra/actions/runs/101 | 0123456789abcdef0123456789abcdef01234567 | 2026-12-10T01:00:00Z | 合格 |

## デプロイ

| 対象 | 実行の URL | コミット | 日時 | 結果 |
|---|---|---|---|---|
| fe | https://github.com/example-org/todo-infra/actions/runs/102 | 6666666666666666666666666666666666666666 | 2026-12-10T02:00:00Z | 合格 |
| be | https://github.com/example-org/todo-infra/actions/runs/102 | 4444444444444444444444444444444444444444 | 2026-12-10T02:00:00Z | 合格 |

## 疎通

| 確認 | URL | 応答 | 結果 |
|---|---|---|---|
| ヘルスチェック | https://app.example.com/healthz | 200 | 合格 |
| 代表画面 | https://app.example.com/ | 200 と HTML | 合格 |
| 代表 API | https://app.example.com/api/tasks | 401 | 合格 |
