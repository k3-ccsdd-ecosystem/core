# デザイン方針: ToDo アプリ

## 参照元

- `docs/03-ui/design-brief.md`

## 案

| 案 | 方向 | トークン |
|---|---|---|
| 案 1 | 落ち着いた印象を青の主な操作の色で表す | `docs/03-ui/design-options/option-1.dtcg.json` |
| 案 2 | 落ち着いた印象を緑の主な操作の色で表す | `docs/03-ui/design-options/option-2.dtcg.json` |
| 案 3 | 落ち着いた印象を彩度を抑えた青で表す | `docs/03-ui/design-options/option-3.dtcg.json` |

## 案の見方と選び方

前提: このリポジトリのクローンがあり、段階を進める環境（git、Node.js、Claude Code）が用意してあること。コマンドは bash（Git Bash など。`run-stage.sh` を実行する端末と同じ）で実行する。

リポジトリのクローンのルートで、上から順に実行する。

| 手順 | コマンド |
|---|---|
| 作業ブランチを取得する | `git fetch origin` |
| 作業ブランチに切り替える | `git switch stage-3` |
| 作業ブランチを最新にする | `git pull --ff-only origin stage-3` |
| 依存を導入する | `npm ci` |
| 見本を起動する | `npm run dev` |

- 開く URL: http://localhost:5173/?view=samples
- 案を切り替える欄: デザインの案
- カラーモードを切り替える欄: 該当なし（ダークモード不要）

見比べたら、このリポジトリのクローンのルートで Claude Code を対話で始め、選ぶ案と調整の要望を伝える。

```bash
claude
```

1. 行頭に `/ccsdd-ui-mock 3-3 デザインを選ぶ` と入力する

## 採用した案

- 選んだ人: octocat
- 日付: 2026-11-30
- 選んだ案: 案 1

## 要望と調整

| 日付 | 要望 | 調整 |
|---|---|---|
| 2026-11-30 | 主な操作の色をもう少し暗く | `color.primary` を #1d4ed8 から #1e40af に変えた |
