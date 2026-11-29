# ローカル実行手順: シンプル ToDo API

## 参照元

- `package.json`

## 前提

- ランタイム: Node.js 24 と npm

## 起動

| 手順 | コマンド |
|---|---|
| 依存の導入 | `npm ci` |
| 起動 | `npm start` |

- 待ち受けるポート: PORT（既定 3000）

## 設定値

| 名前 | 用途 | 既定値 | 秘密情報 |
|---|---|---|---|
| PORT | 待ち受けるポート | 3000 | いいえ |
| CORS_ORIGIN | 許可する送り元 | http://localhost:5173 | いいえ |
| SESSION_SECRET | セッションの署名 | — | はい |

## 依存ミドルウェア

該当なし（保存は Node.js の組み込みの SQLite）
