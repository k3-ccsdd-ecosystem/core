# 永続化設計: シンプル ToDo API

## 参照元

- `docs/04-api/data-model.md`
- `docs/05-backend/sequences.md`

## 保存方式

SQLite（Node.js の組み込みの `node:sqlite`）のファイル 1 つに保存する。

## スキーマ

| エンティティ | 保存先 | 項目 | 型 | 制約 |
|---|---|---|---|---|
| ENT-1 | users | id、email、password_hash | INTEGER、TEXT、TEXT | id は主キー、email は一意 |
| ENT-2 | todos | id、user_id、title、done | INTEGER、INTEGER、TEXT、INTEGER | id は主キー、user_id は users.id |

## マイグレーションの方針

起動時に未適用のマイグレーションを番号の順に適用する。
