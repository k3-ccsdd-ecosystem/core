# コマンドの実行

`.claude/settings.json` の allow は、コマンドの先頭からの一致で判定する。形が合わないコマンドは拒否される。

- Bash はリポジトリのルートで実行し、1 回の呼び出しに 1 コマンドだけを書く。`cd`、`git -C`、`&&`、`||`、`;`、パイプ（`|`）、リダイレクト（`>`）を使わない
- ファイルの読み取りと検索は Read、Grep、Glob で行う。Bash の `cat`、`grep`、`find` を使わない
- 確認には次のコマンドを使う（すべて allow にある）:

| 確かめること | コマンド |
|---|---|
| 現在のブランチ | `git branch --show-current` |
| 未コミットの変更 | `git status --porcelain` |
| リモートの main を取り込む | `git fetch origin main` |
| 前段階の判定記録が main にあるか | `git show origin/main:gates/gate-<n>.md` |
| 追跡中のファイル | `git ls-files <パス>` |
| 履歴 | `git log --oneline -<件数> -- <パス>` |
| 小項目の成果物の機械チェック | `node .ccsdd/gate-checker/dist/gate-check.mjs --stage <n> --subitem <小項目 ID>` |
| 段階全体の機械チェック | `node .ccsdd/gate-checker/dist/gate-check.mjs --stage <n> --no-write` |
| PR と CI | `gh pr view stage-<n>`、`gh pr checks stage-<n>` |

- allow に無い形で拒否されたら、上の表の 1 コマンドの形に直して実行する。deny の操作は別の書き方で回避しない（`security.md`）
