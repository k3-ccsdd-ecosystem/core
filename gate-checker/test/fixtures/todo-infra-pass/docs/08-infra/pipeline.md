# 連携の確認記録: TODO アプリ

## 参照元

- `docs/08-infra/environments.md`

## 確認

| 確認 | 対象 | 結果 | 確かめたコマンド |
|---|---|---|---|
| apply 用のロールの値が GitHub にある | secret AWS_APPLY_ROLE | 合格 | `gh secret list --env production` |
| state のバケットの値が GitHub にある | 変数 TF_STATE_BUCKET | 合格 | `gh variable list` |
| environment の承認者 | production | 合格 | `gh api repos/example-org/todo-infra/environments/production` |
| 外部の貢献者の workflow の承認 | all_external_contributors | 合格 | `gh api repos/example-org/todo-infra/actions/permissions/fork-pr-contributor-approval` |
