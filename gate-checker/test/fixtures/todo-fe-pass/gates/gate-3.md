# GATE-3: モック承認

## 対象

| 成果物 | パス | コミット |
|---|---|---|
| 入力記録 | `docs/03-ui/inputs.md` | 0123456789abcdef0123456789abcdef01234567 |
| デザイン指示書 | `docs/03-ui/design-brief.md` | 0123456789abcdef0123456789abcdef01234567 |
| 画面仕様 | `docs/03-ui/screens/` | 0123456789abcdef0123456789abcdef01234567 |
| デザイン方針 | `docs/03-ui/design.md` | 0123456789abcdef0123456789abcdef01234567 |
| デザイントークン | `docs/03-ui/design.dtcg.json` | 0123456789abcdef0123456789abcdef01234567 |
| コンポーネント一覧 | `docs/03-ui/components.md` | 0123456789abcdef0123456789abcdef01234567 |
| モックデータ | `docs/03-ui/mock-data/` | 0123456789abcdef0123456789abcdef01234567 |
| 評価結果 | `docs/03-ui/evaluation.md` | 0123456789abcdef0123456789abcdef01234567 |
| データ要求一覧 | `docs/03-ui/data-requirements.md` | 0123456789abcdef0123456789abcdef01234567 |

## 機械チェック結果

- 実行日時: 2026-11-30T00:00:00.000Z
- ツール: gate-checker 0.1.0
- 結果: 合格
- 生データ: `gates/gate-3.result.json`

| 検査 | 結果 | 指摘 |
|---|---|---|
| 3-2〜3-9 の成果物 | 合格 | なし |
| ID の形式・重複・参照の解決 | 合格 | なし |
| MVP の画面・受け入れ条件の対応 | 合格 | なし |

### AI レビューの所見

なし

## 人の判定

- 判定: Go
- 判定者: example-judge
- 日付: 2026-11-30
- 条件: なし
- 理由: MVP の全受け入れ条件がモックで再現できた

## 引き渡し物

| 引き渡し物 | パス | 受け取る段階 |
|---|---|---|
| 画面仕様 | `docs/03-ui/screens/` | 4-2 入力の固定 |
| データ要求一覧 | `docs/03-ui/data-requirements.md` | 4-2 入力の固定 |
| 入力記録（段階 3） | `docs/03-ui/inputs.md` | 4-2 入力の固定、6-4 E2E 試験 |
| 動くモック | `.` | 6-2 接続タスクの分解 |
