# 実行環境要件: シンプル ToDo API

## 参照元

- `package.json`
- `docs/05-backend/persistence.md`、`docs/05-backend/local-run.md`

## 実行環境要件

| 項目 | 要件 | 根拠 |
|---|---|---|
| ランタイム | Node.js 24 | `package.json` |
| ミドルウェア | なし | `docs/05-backend/persistence.md` |
| 設定値・秘密情報 | PORT、CORS_ORIGIN、SESSION_SECRET（秘密情報） | `docs/05-backend/local-run.md` |
| データ管理 | SQLite のファイル 1 つ | `docs/05-backend/persistence.md` |
