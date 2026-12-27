# watch-upstream リファレンス

見張りのスクリプト（`scripts/watch-upstream.ts`）の使い方、入力、結果の形、照合、終了コードを示す。

結論: 見張りのスクリプトは、読む場所の表（`docs/reference/ecosystem/watch-upstream.yaml`）のとおりに、core と `--repo` で渡したクローンから外のものの版を読み、上流の最新の版と GitHub Advisory Database の脆弱性の公表と比べ、表とクローンを照らして、結果の JSON を標準出力に書く。上流から取れなかったものは結果の `errors` に、表と実物の不一致は `mismatches` に出し、どちらかがあれば終了コード 1 にする。`--check` は上流へ取りに行かずに、表とクローンを照らすだけを行う。

この文書の構成（呼び出しから結果への順に読む）:

1. 使い方
2. 入力
3. 結果の形
4. 照合（`--check`）
5. 終了コード

見張りが何を保証し、どの種類をどう扱うかは、[機能仕様書](./functions.md) の F5-8（外の版と脆弱性の見張り）と読む場所の表にある。

## 1. 使い方

```bash
npm run --silent watch-upstream -- --repo skills-vendored=<クローン> --repo actions=<クローン> --repo template-spec=<クローン> --repo template-fe=<クローン> --repo template-be=<クローン> --repo template-infra=<クローン> > result.json
npm run watch-upstream -- --check --repo <リポジトリ名>=<クローン> ...
```

| 引数 | 意味 |
|---|---|
| `--root <パス>` | core のクローン。省略するとスクリプトのある core |
| `--repo <リポジトリ名>=<パス>` | 読むリポジトリのクローン。繰り返して渡す |
| `--kind <種類>` | 読んで上流と比べる種類を表の `id` で絞る。繰り返して渡す。省略するとすべて。照合は絞らない |
| `--check` | 上流へ取りに行かずに、表とクローンを照らすだけを行う |

- 結果の JSON をファイルに書くときは、`npm run` に `--silent` を付ける。付けないと、標準出力の先頭に npm の見出しの行（`> ccsdd-core@… watch-upstream`）が入り、JSON として読めない
- 要約と、取れなかったものと不一致の 1 件 1 行は、標準エラーに書く（3 章）

## 2. 入力

- 版は、各クローンの追跡中のファイルを、作業ツリーから読む。読んだコミットは、クローンの HEAD
- 表にあるが `--repo` で渡していないリポジトリは読まず、結果の `skippedRepos` に出す
- 部品の入力の既定は、YAML の値にせず、書いてある文字のまま読む（引用符の無い `1.10` は `1.10`。引用符で囲んだ値は、引用符を除く）
- tflint の規則のプラグインは、`source` の無いブロック（tflint に同梱のプラグインか、手で入れたプラグイン）を読まない
- 環境変数 `GITHUB_TOKEN` があれば、GitHub の REST API（`https://api.github.com/`）の要求にだけ付ける。ほかの入口には付けない
- 上流の入口は、npm のレジストリ、GitHub の REST API、Terraform のレジストリ、HashiCorp の releases、Node.js の配布の一覧。どの種類がどの入口を使うかは、読む場所の表の `latest` にある
- 脆弱性の公表は、GitHub の REST API の `/advisories` を、区分（`npm`、`actions`、`go`）ごとに、`affects` に名前と版を並べて引く。取り下げられた公表と、`vulnerable_version_range` に当たらない版は除く
- 公表の名前は、`go` と `actions` の区分では大文字と小文字を区別せずに照らし、`npm` の区分では区別して照らす。1 回の要求に同じ名前を 2 つ並べない決まりも、同じ照らし方で数える

## 3. 結果の形

| 欄 | 中身 |
|---|---|
| `schemaVersion` | 結果の形の版（`1`） |
| `repos` | 読んだリポジトリの `name` と `commit` |
| `skippedRepos` | 表にあるが読まなかったリポジトリの名前 |
| `updates` | 新しい版の差。1 件ごとに `kind`、`name`、`current`、`latest`、`url`、`locations` |
| `advisories` | 脆弱性の公表。公表と名前と版の組ごとに `kind`、`ecosystem`、`id`、`name`、`version`、`url`、`locations` |
| `errors` | 取れなかったもの。1 件ごとに `kind`、`name`、`reason`、`locations` |
| `mismatches` | 表と実物の不一致（4 章の照合と同じ）。1 件ごとに `code`、`repo`、`path`、`line`（行の分かるときだけ）、`message` |

- `locations` は、版を書いた場所の `repo`、`path`、`line`（行の分かるときだけ）の配列
- `kind` は読む場所の表の `id`
- `latest` は、`current` の書き方（先頭の `v` の有無）にそろえる。`url` は、上流のタグのまま組み立てる
- 外の Action の固定した SHA が、同じ行の版のタグの指すコミットと違うときは、`current` と `latest` に SHA を書く
- `advisories` の `name` は、引いた名前（版を書いた場所から読んだ名前）のまま書く
- `id` は `GHSA-xxxx-xxxx-xxxx` の形、`url` は `https://github.com/advisories/<id>`。`latest` と `url` は、上流から取った値を形で確かめてから書く。形に合わない値は `errors` に出す
- 上流の文（リリースノート、公表の説明）は書かない

標準エラーには、次を書く。

| 行 | 中身 |
|---|---|
| 要約（1 行） | 新しい版、脆弱性の公表、取れなかったものの種類ごとの件数、表と実物の不一致の件数、要求の回数 |
| 読まなかったリポジトリ | `--repo` で渡していないリポジトリの名前（あるときだけ） |
| 取れなかったもの（1 件 1 行） | `取れなかったもの`、`kind`、`name`、`reason`、版を書いた場所（`<リポジトリ名>:<パス>[:<行>]` を空白で区切る）をタブで区切る |
| 不一致（1 件 1 行） | `不一致`、`code`、`<リポジトリ名>:<パス>[:<行>]`、`message` をタブで区切る |

## 4. 照合（`--check`）

照合は、読む場所の表と、渡したクローンを照らす。上流へ取りに行く実行は、照合の結果を `mismatches` に入れる。`--check` は照合だけを行い、不一致を 1 行に 1 件、`<コード>`、`<リポジトリ名>:<パス>[:<行>]`、説明をタブで区切って標準出力に書く。

| コード | 不一致 |
|---|---|
| `path.missing` | 表の `files` か `ignore` のパスに当たるファイルが、クローンに無い |
| `file.unlisted` | lock の形のファイルが、表のどの種類にも `ignore` にも無い |
| `line.unlisted` | 外の Action の `uses` か `node-version` の行が、`actions-uses` か `node-major` のパスの外にある |
| `tool.unlisted` | 部品の入力のうち名前が `-version` で終わるものが、`tool-defaults` の `tools` に無い |

- `--repo` で渡していないリポジトリは照らさず、標準エラーに出す
- 照合が見つけない書き方: workflow の `with:` での、部品のツールの版の上書き。Terraform のレジストリのモジュールと git のモジュールの版。workflow のコンテナのイメージのタグ。skills-vendored の README のほかの文書の `skills@<版>`。これらを入れるときは、同じ変更で、表と読み方を足す（機能仕様書の F5-8 の手順 1）

## 5. 終了コード

| 終了コード | 意味 |
|---|---|
| 0 | すべて取れて、不一致が 0 件。`--check` では不一致が 0 件 |
| 1 | 取れなかったもの（結果の `errors`）か、不一致（結果の `mismatches`）が 1 件以上。`--check` では不一致がある |
| 2 | 引数の誤り、表の誤り、クローンを読めない |
