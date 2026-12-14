# 環境とデプロイ方式: TODO アプリ

## 参照元

- `docs/07-nfr/requirements.md`
- `docs/08-infra/architecture.md`
- （入力）5-7 実行環境要件

## 環境

| 環境 | 用途 | リージョン | GitHub の environment | 承認者 |
|---|---|---|---|---|
| prod | 利用者が使う本番 | ap-northeast-1 | production | owner-account |

## 設定値の配置

| 名前 | 用途 | 置き場 | 秘密情報 | 使う所 |
|---|---|---|---|---|
| SESSION_SECRET | セッションの署名 | AWS のパラメータ | はい | be |
| CORS_ORIGIN | 受け付ける FE の URL | Terraform のコード | いいえ | be |
| AWS_APPLY_ROLE | apply 用のロール | GitHub の secret | はい | workflow |
| TF_STATE_BUCKET | state のバケット | GitHub の変数 | いいえ | workflow |

## デプロイ方式

| 対象 | 元のコミット | ビルド | 置き先 | 方式 | ロールバック |
|---|---|---|---|---|---|
| fe | 7-2 の固定先 | `npm run build` | RES-1 | 静的ファイルを置き換える | 前の実行を再実行する |
| be | 7-2 の固定先 | `npm run build` | RES-3 | SSM でファイルを置いて再起動する | 前の実行を再実行する |

## 疎通の確認

| 確認 | URL の出力 | パス | 期待する応答 |
|---|---|---|---|
| ヘルスチェック | app_url | `/healthz` | 200 |
| 代表画面 | app_url | `/` | 200 と HTML |
| 代表 API | app_url | `/api/tasks`（API-2） | 401（ログイン前） |
