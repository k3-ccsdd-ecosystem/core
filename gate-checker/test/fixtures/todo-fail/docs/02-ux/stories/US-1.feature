@US-1 @PER-1
Feature: ログインする
  佐藤さんとして、自分のアカウントでログインしたい。なぜなら、どの端末からでも自分の ToDo を見たいから。

  参照元: `docs/02-ux/personas.md`、`docs/01-planning/concept.md`
  関係する制約: CST-1

  @US-1-AC1
  Scenario: 正しい認証情報でログインできる
    Given 登録済みのアカウントがある
    When メールアドレスとパスワードを入力してログインする
    Then ToDo の一覧画面が表示される

  @US-1-AC2
  Scenario: 誤ったパスワードではログインできない
    Given 登録済みのアカウントがある
    When 誤ったパスワードでログインする
    Then エラーが表示され、ログイン画面に留まる
