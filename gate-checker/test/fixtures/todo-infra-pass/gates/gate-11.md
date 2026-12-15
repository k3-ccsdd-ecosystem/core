# GATE-11: 評価承認

## 対象

| 成果物 | パス | コミット |
|---|---|---|
| 脅威一覧 | `docs/11-security-cost/threats.md` | 0123456789abcdef0123456789abcdef01234567 |
| 対策案 | `docs/11-security-cost/countermeasures.md` | 0123456789abcdef0123456789abcdef01234567 |
| コスト見積 | `docs/11-security-cost/cost.md` | 0123456789abcdef0123456789abcdef01234567 |
| 判断記録 | `docs/11-security-cost/decisions.md` | 0123456789abcdef0123456789abcdef01234567 |
| 依頼の一覧 | `docs/11-security-cost/requests.md` | 0123456789abcdef0123456789abcdef01234567 |
| 再試験結果 | `docs/11-security-cost/retest.md` | 0123456789abcdef0123456789abcdef01234567 |
| 評価レポート | `docs/11-security-cost/evaluation.md` | 0123456789abcdef0123456789abcdef01234567 |

## 機械チェック結果

- 実行日時: 2026-12-15T08:00:00.000Z
- ツール: gate-checker 0.1.0
- 結果: 合格
- 生データ: `gates/gate-11.result.json`

| 検査 | 結果 | 指摘 |
|---|---|---|
| 前の段階 | 合格 | なし |
| 11-1〜11-8 の成果物 | 合格 | なし |
| 全脅威の判断 | 合格 | なし |
| 予算アラートの実装 | 合格 | なし |
| 全再試験の合格 | 合格 | なし |

### AI レビューの所見

指摘なし

## 人の判定

- 判定: Go
- 判定者: example-judge
- 日付: 2026-12-15
- 条件: なし
- 理由: 全脅威に判断があり、選んだ対策と予算アラートが実装され、再試験が合格した

## 引き渡し物

| 引き渡し物 | パス | 受け取る段階 |
|---|---|---|
| 脅威一覧 | `docs/11-security-cost/threats.md` | 段階 12、見直し |
| 判断記録 | `docs/11-security-cost/decisions.md` | 段階 12、見直し |
| コスト見積 | `docs/11-security-cost/cost.md` | 段階 12 |
| 評価レポート（脅威、対策、コスト、見直し周期） | `docs/11-security-cost/evaluation.md` | 段階 12（リリース計画） |
| 脆弱性スキャンの除外 | `.trivyignore.yaml` | 運用（期限で見直しを促す） |
| IaC コード（対策と予算アラート） | `controls/` | 段階 12 |
