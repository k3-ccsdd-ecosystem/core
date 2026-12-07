# ローカル実行手順: シンプル ToDo API

## 参照元

- `package.json`
- `docs/04-api/openapi.yaml`

## 前提

- ランタイム: Node.js 24 と npm
- 実行する場所: このリポジトリのクローンのルート。コマンドは bash（Git Bash など。`run-stage.sh` を実行する端末と同じ）で実行する

## 起動

| 手順 | コマンド |
|---|---|
| 依存を導入する | `npm ci` |
| 起動する | `npm start` |
| 止める | 起動した端末で Ctrl+C |

- 待ち受けるポート: PORT（既定 3000）
- 基底の URL: `http://localhost:3000`

## API の呼び出し

BE を起動した端末とは別の端末で、クローンのルートから実行する。

- ヘルスチェック: `curl -s http://localhost:3000/health`（`{"status":"ok"}` が返る）

| API | 操作 | コマンド |
|---|---|---|
| API-1 | POST /session | `curl -s -X POST http://localhost:3000/session -H 'Content-Type: application/json' -d '{"name":"alice"}'` |
| API-2 | GET /todos | `curl -s http://localhost:3000/todos` |
| API-3 | POST /todos | `curl -s -X POST http://localhost:3000/todos -H 'Content-Type: application/json' -d '{"title":"牛乳を買う"}'` |
| API-4 | PATCH /todos/{id} | `curl -s -X PATCH http://localhost:3000/todos/1 -H 'Content-Type: application/json' -d '{"done":true}'` |

## 設定値

| 名前 | 用途 | 既定値 | 秘密情報 |
|---|---|---|---|
| PORT | 待ち受けるポート | 3000 | いいえ |
| CORS_ORIGIN | 許可する送り元 | http://localhost:5173 | いいえ |
| SESSION_SECRET | セッションの署名 | — | はい |

- 変え方: 起動のコマンドの前に `<名前>=<値>` を付ける（例: `PORT=3001 npm start`）

## 依存ミドルウェア

該当なし（保存は Node.js の組み込みの SQLite）
