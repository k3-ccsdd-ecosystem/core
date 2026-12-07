# 検証結果: シンプル ToDo API

## 参照元

- `docs/04-api/openapi.yaml`
- （入力）3-9 データ要求一覧: `docs/04-api/inputs.md`

## lint

- lint のコマンド: `npm run contract`
- lint の結果: 合格
- 対象コミット: 0123456789abcdef0123456789abcdef01234567
- lint の指摘: なし
- lint の警告: なし

## モックサーバ

- モックサーバのコマンド: `npm run contract`
- モックサーバの結果: 合格
- モックサーバの指摘: なし

## 画面と API の対応

| データ要求 | 画面 | API |
|---|---|---|
| DRQ-1 | SCR-1 | API-1 |
| DRQ-2 | SCR-2 | API-2 |
| DRQ-3 | SCR-2 | API-3 |
| DRQ-4 | SCR-2 | API-4 |
