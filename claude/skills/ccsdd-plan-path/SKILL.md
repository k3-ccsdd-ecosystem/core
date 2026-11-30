---
name: ccsdd-plan-path
description: 段階 1 の中項目「計画」を行う。小項目 1-7 適用する段階と深さの選択（計画パス）。選択基準（.ccsdd/docs/plan-path-criteria.md）を企画書と制約一覧に当てはめ、12 段階それぞれを実施・縮小・省略のどれにするかを理由付きで決める。計画パスの作成・修正を頼まれたときに使う。
argument-hint: "1-7 [基準から外れる選択の指示]"
metadata:
  ccsdd-stage: "1"
  ccsdd-subitems: "1-7"
---

# 計画（小項目 1-7）

## 入力

- 引数: `$ARGUMENTS`。最初の語は小項目 ID（`1-7`）、残りが基準から外れる選択の指示（人が渡したときだけ）
- インプット: `docs/01-planning/concept.md`、`docs/01-planning/constraints.md`、既存システムの更改なら `docs/01-planning/as-is.md`
- 選択基準: `.ccsdd/docs/plan-path-criteria.md`
- 対応表: `.ccsdd/docs/stages/stage-01.md`
- テンプレート: `.ccsdd/templates/spec/01-planning/plan-path.md` → 出力: `docs/01-planning/plan-path.md`
- 守る規約: `.claude/rules/`（特に documents.md、commands.md、ids.md、git-issue-pr.md）

## 書く範囲

この小項目のアウトプットに必要なことだけを書く。後工程で決めること（構成、方式、技術の選定、設計）は書かない。予告も書かない。入力に無い事項を足さない。簡潔に保つ。

- 書くこと: 開発パターン、12 段階それぞれの適用と理由、基準の出典、基準から外れた選択
- 書かないこと: 企画書と制約一覧に無い事実を根拠にした理由（例: 構成の推定）、各段階で何を作るか
- 正は `.ccsdd/docs/stages/stage-01.md` の「書く範囲」

## 手順

成果物が既にあっても、現在のインプットから作り直して上書きする（`.claude/rules/documents.md` の「作り直し」）。

1. 作業ブランチを用意する: `git branch --show-current` が `stage-1` ならそのまま進む。違えば `git switch stage-1` を実行し、ブランチが無くて失敗したら `git fetch origin main` と `git switch --no-track -c stage-1 origin/main` を順に実行する（リモートの main の最新から作る）
2. 「開発パターン」を書く: `docs/01-planning/as-is.md` があれば「既存」、無ければ「新規」
3. 選択基準を読み、12 段階それぞれの「適用」を選ぶ。「理由」に、当てはめた基準（「常に実施」「既定」、または縮小の条件）と根拠を書く。根拠は、企画書と制約一覧の記述のうち、条件の文言に挙がる事項の記述だけにする（「〜が無い」条件なら、その事項の記述が無いこと）。制約の ID も、その事項の CST だけを挙げる（例: 外部連携の条件には「外部連携先と試験環境の有無」の CST）
4. 「選択の基準」に、基準の出典と、基準から外れた選択（引数で人が指示したものだけ。無ければ「なし」）を書く
5. セルフレビューし、`node .ccsdd/gate-checker/dist/gate-check.mjs --stage 1 --subitem 1-7` の終了コード 0（合格）を確かめる
6. `git status --porcelain -- docs/01-planning/plan-path.md` が空なら、コミットせずに 7 へ進む（「変更なし」）。差分があれば、`docs/01-planning/plan-path.md` だけを `git add` し、`docs: 1-7 計画パス` でコミットする
7. 報告する: 縮小・省略した段階と理由、暫定で決めたことと理由

## セルフレビューの観点

- 共通: 人が読める体裁、テンプレートの節と表がそろっている、記入欄が残っていない、「参照元」のパスが存在する、「書かないこと」が入っていない
- 12 段階すべての行があり、適用が「実施 / 縮小 / 省略」のいずれかで、選択基準どおり
- 理由の根拠が企画書と制約一覧の記述にあり、根拠の ID の内容が条件の文言に挙がる事項である
- 開発パターンが現状調査報告の有無と一致している
