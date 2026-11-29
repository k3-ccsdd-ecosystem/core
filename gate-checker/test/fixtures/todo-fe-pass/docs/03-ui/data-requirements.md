# データ要求一覧: シンプル ToDo

## 参照元

- `docs/03-ui/screens/SCR-1.md`、`docs/03-ui/screens/SCR-2.md`
- `docs/03-ui/evaluation.md`

## データ要求一覧

| ID | 画面 | 種別 | データ | 項目 | 出所 |
|---|---|---|---|---|---|
| DRQ-1 | SCR-1 | 作成 | ログインのセッション | メールアドレス、パスワード | US-1-AC1 |
| DRQ-2 | SCR-2 | 取得 | ToDo の一覧 | `todos[].title` | US-2-AC1 |
| DRQ-3 | SCR-2 | 作成 | ToDo | `title` | US-2-AC1 |
| DRQ-4 | SCR-2 | 更新 | ToDo の完了 | `todos[].title` | US-3-AC1 |
