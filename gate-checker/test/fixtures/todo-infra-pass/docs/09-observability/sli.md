# SLI 定義: TODO アプリ

## 参照元

- `docs/07-nfr/requirements.md`
- `docs/08-infra/architecture.md`
- `docs/08-infra/environments.md`
- `docs/09-observability/operations.md`

## 目標値

| 非機能要件 | 区分 | 説明 |
|---|---|---|
| NFR-1 | 目標値 | 一覧の応答時間の上限を数値で持つ |
| NFR-2 | 対象外（構成の制約） | 通知の仕組みを置かない要件で、計測する量を持たない |
| NFR-3 | 対象外（画面の表示の要件） | 計測する量を持たない |
| NFR-4 | 段階 12（復旧の手順で確かめる） | 復旧の時間は運用の手順で確かめる |
| NFR-5 | 対象外（構成の制約） | 計測する量を持たない |
| NFR-6 | 対象外（構成の制約） | 計測する量を持たない |
| NFR-7 | 対象外（構成の制約） | 計測する量を持たない |
| NFR-8 | 対象外（認証の方式） | 計測する量を持たない |
| NFR-9 | 対象外（保持の期間の設定） | 計測する量を持たない |
| NFR-10 | 段階 11（AWS の費用は New Relic で計測しない） | コストの評価と予算アラートで確かめる |
| NFR-11 | 対象外（法規） | 計測する量を持たない |

## SLI

| ID | SLI | 根拠 | 計測元 | 計測方法 | 目標 | モジュール |
|---|---|---|---|---|---|---|
| SLI-1 | 一覧の応答時間 | NFR-1 | APM エージェント | `SELECT percentile(duration, 95) FROM Transaction WHERE name = 'GET /api/tasks'` | 95 パーセンタイルで 1 秒以内 | `observability/apm/` |
| SLI-2 | BE の外形監視 | （運用設計）体制 | Synthetics（ping） | `SELECT percentage(count(*), WHERE result = 'SUCCESS') FROM SyntheticCheck` 宛先: ヘルスチェック | なし（検知だけ） | `observability/synthetics/` |
| SLI-3 | BE のホストのメモリの使用率 | （運用設計）体制 | Infrastructure エージェント | `SELECT max(memoryUsedPercent) FROM SystemSample` | なし（検知だけ） | `modules/be-host/` |
