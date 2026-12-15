# GATE-10: 試験完了

## 対象

| 成果物 | パス | コミット |
|---|---|---|
| 入力記録 | `docs/10-system-test/inputs.md` | 0123456789abcdef0123456789abcdef01234567 |
| 外部結合試験シナリオ | `docs/10-system-test/integration.md` | 0123456789abcdef0123456789abcdef01234567 |
| 負荷試験シナリオ | `docs/10-system-test/load.md` | 0123456789abcdef0123456789abcdef01234567 |
| 外部結合試験結果 | `docs/10-system-test/integration-results.md` | 0123456789abcdef0123456789abcdef01234567 |
| 負荷試験結果 | `docs/10-system-test/load-results.md` | 0123456789abcdef0123456789abcdef01234567 |
| 不具合の一覧 | `docs/10-system-test/defects.md` | 0123456789abcdef0123456789abcdef01234567 |

## 機械チェック結果

- 実行日時: 2026-12-15T05:00:00.000Z
- ツール: gate-checker 0.1.0
- 結果: 合格
- 生データ: `gates/gate-10.result.json`

| 検査 | 結果 | 指摘 |
|---|---|---|
| 前の段階 | 合格 | なし |
| 10-1〜10-6 の成果物 | 合格 | なし |
| 全 MVP ストーリーに外部結合試験 | 合格 | なし |
| 全性能目標に負荷試験 | 合格 | なし |

### AI レビューの所見

指摘なし

## 人の判定

- 判定: Go
- 判定者: example-judge
- 日付: 2026-12-15
- 条件: なし
- 理由: MVP の全ストーリーの外部結合試験と全性能目標の負荷試験が合格し、不具合が解消した

## 引き渡し物

| 引き渡し物 | パス | 受け取る段階 |
|---|---|---|
| 入力記録（段階 10） | `docs/10-system-test/inputs.md` | 段階 11 |
| 外部結合試験シナリオ | `docs/10-system-test/integration.md` | 段階 11（対策の後の再試験） |
| 外部結合試験のスクリプト | `docs/10-system-test/integration.js` | 段階 11（対策の後の再試験） |
| 負荷試験シナリオ | `docs/10-system-test/load.md` | 段階 11（対策の後の再試験） |
| 負荷試験のスクリプト | `docs/10-system-test/load/` | 段階 11（対策の後の再試験） |
| 外部結合試験結果 | `docs/10-system-test/integration-results.md` | 段階 11 |
| 負荷試験結果（SLI の実測値、リソース使用量） | `docs/10-system-test/load-results.md` | 段階 11（コストの見積の実測使用量） |
| 不具合の一覧 | `docs/10-system-test/defects.md` | 段階 12 |
