# Runbook: TODO アプリ

## 参照元

- `docs/09-observability/alerts.md`
- `docs/09-observability/sli.md`
- `docs/09-observability/operations.md`

## 初動

### 初動: ALT-1 一覧の応答時間の超過

- 見るもの: SLI-1 の計測方法の値
- 初動: 所有者が BE のホストの負荷を確かめ、要れば BE を再起動する
- 回復の確かめ方: SLI-1 が 1 秒以内に戻る
- 連絡: なし

### 初動: ALT-2 BE の停止

- 見るもの: SLI-2 の計測方法の値
- 初動: 所有者が Systems Manager で BE のユニットを起動する
- 回復の確かめ方: SLI-2 の成功の割合が 100% に戻る
- 連絡: なし

### 初動: ALT-3 BE のホストのメモリの逼迫

- 見るもの: SLI-3 の計測方法の値
- 初動: 所有者が BE を再起動する
- 回復の確かめ方: SLI-3 が 90% を下回る
- 連絡: なし
