@US-3 @PER-1
Feature: ToDo を完了にする
  佐藤さんとして、終わったやることを完了にしたい。なぜなら、残りのやることだけを見たいから。

  参照元: `docs/02-ux/personas.md`、`docs/01-planning/concept.md`
  関係する制約: なし

  @US-3-AC1
  Scenario: 完了にした ToDo が一覧から消える
    Given 一覧に「牛乳を買う」がある
    When 「牛乳を買う」の完了ボタンを押す
    Then 一覧から「牛乳を買う」が消える
