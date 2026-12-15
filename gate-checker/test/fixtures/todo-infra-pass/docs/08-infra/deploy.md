# デプロイ手順: TODO アプリ

<!-- 試験では、コミットの 6666…（fe の GATE-6）・4444…（be）を試験内で作った固定先のコミットに置き換える -->

## 参照元

- `docs/07-nfr/inputs.md`
- `docs/08-infra/environments.md`

## デプロイ

| 対象 | 元のコミット | workflow | 読む出力 | 確かめ方 |
|---|---|---|---|---|
| fe | 6666666666666666666666666666666666666666 | `.github/workflows/deploy.yml` の build-fe と deploy-fe | fe_bucket_name | 代表画面の疎通 |
| be | 4444444444444444444444444444444444444444 | `.github/workflows/deploy.yml` の build-be と deploy-be | be_instance_id | ヘルスチェックの疎通 |

## ロールバック

所有者が、前に成功したデプロイの実行を再実行する。30 日を過ぎたら 7-2 の固定先を戻す。
