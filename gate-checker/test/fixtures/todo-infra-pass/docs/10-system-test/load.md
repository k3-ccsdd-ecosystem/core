# 負荷試験シナリオ: TODO アプリ

## 参照元

- `docs/10-system-test/inputs.md`
- `docs/07-nfr/requirements.md`
- `docs/09-observability/sli.md`
- （入力）4-5 openapi.yaml
- （入力）1-6 制約一覧

## 上限

| 項目 | 上限 | 出所 |
|---|---|---|
| 同時数 | 5 VU | NFR-1 |
| 時間 | 1 分 | NFR-1 |
| 総リクエスト数 | 600 件 | CST-5 |

## シナリオ

| ID | 要件 | SLI | 操作 | 負荷 | 計測の NRQL | 件数の NRQL | 合格の条件 |
|---|---|---|---|---|---|---|---|
| TST-4 | NFR-1 | SLI-1 | API-2 | constant-arrival-rate、毎秒 5 回、50 秒（gracefulStop 10 秒）、最大 5 VU | `SELECT percentile(duration, 95) FROM Transaction WHERE appName = 'todo-be' AND name = 'GET /api/tasks'` | `SELECT count(*) FROM Transaction WHERE appName = 'todo-be' AND name = 'GET /api/tasks'` | `<= 1` |

## リソース使用量

| 項目 | 計測の NRQL |
|---|---|
| BE のホストの CPU の使用率 | `SELECT max(cpuPercent) FROM SystemSample` |
| BE のホストのメモリの使用率 | `SELECT max(memoryUsedPercent) FROM SystemSample` |
