# run-stage リファレンス

起動スクリプト（`.ccsdd/scripts/run-stage.sh`）の使い方、入力、出力と終了コードを示す。

結論: 起動スクリプトは、段階番号と小項目 ID（か skill 名）を受け取り、小項目の skill をヘッドレスの Claude Code で 1 回起動して、結果 JSON を `.ccsdd/runs/` に保存し、成果物の小項目なら小項目の機械チェックの結果を終了コードで返す。

この文書の構成（呼び出しから結果への順に読む）:

1. 使い方
2. 入力
3. 出力と終了コード

## 1. 使い方

製品リポジトリのルートで、段階の小項目を skill としてヘッドレス起動する（D23）。

```bash
bash .ccsdd/scripts/run-stage.sh <段階番号> <小項目 ID | skill 名> [プロンプト]
bash .ccsdd/scripts/run-stage.sh 1 1-3
bash .ccsdd/scripts/run-stage.sh 3 3-7 "#12"            # 実装ループは 1 回の起動で 1 つの Issue
CCSDD_DRY_RUN=1 bash .ccsdd/scripts/run-stage.sh 1 1-3   # 起動せずにコマンドを表示
```

## 2. 入力

- 実行するコマンド: `claude -p "/<skill> <小項目 ID> <プロンプト>" --model opus --setting-sources project --settings .claude/settings.json --output-format json --max-turns 50 --append-system-prompt "<ヘッドレス実行の通知>"`（`CCSDD_MODEL`、`CCSDD_MAX_TURNS` で変更できる）
  - `--max-turns` の既定は、skill の SKILL.md に `metadata.ccsdd-max-turns` があればその値（実装ループの `ccsdd-implement` は 120）、無ければ 50（L30）
  - ヘッドレス実行であること（人に質問できない、止まるときは理由を報告する）は、skill の引数に混ぜずにシステムプロンプトへの追記で伝える（L109）

## 3. 出力と終了コード

- 結果 JSON を `.ccsdd/runs/<日時>-<段階>-<小項目 ID>.json` に保存し、`permission_denials`（件数と内容）と `total_cost_usd`（参考値）を要約して表示する。`.ccsdd/runs/` はコミットしない（雛形の `.gitignore` に入れる）
- claude が成功し、小項目が成果物の小項目なら、`gate-check --stage <n> --subitem <小項目 ID>` で小項目の機械チェックを行い、結果を表示する

| 終了コード | 意味 |
|---|---|
| 0 | claude が成功し、小項目の機械チェックが合格（判定の小項目と skill 名での起動は、claude の成功だけ） |
| 2 | 引数の誤り、または機械チェックを実行できない |
| 4 | claude は成功したが、小項目の機械チェックが不合格 |
| その他 | claude の終了コード（claude が失敗した） |

- `permission_denials` は終了コードに含めない。拒否があっても成果物ができたかは機械チェックで分かる。Read / Edit の deny で止めた操作は `permission_denials` に載らない
- trust dialog を承認していないディレクトリでは、起動のたびに `Ignoring <件数> permissions.allow entries from .claude/settings.json: this workspace has not been trusted.` で始まる警告が出る。警告が出ても、`--settings .claude/settings.json` で渡した allow は効く（skill の commit、push、PR の作成は拒否されない）
