# watch-upstream リファレンス

見張りのスクリプト（`scripts/watch-upstream.ts`）の使い方、入力、結果の形、照合、終了コードと、検知の Issue を作るスクリプト（`scripts/watch-upstream-issues.ts`）の使い方、確かめる形、題と本文、終了コードを示す。

結論: 見張りのスクリプトは、読む場所の表（`docs/reference/ecosystem/watch-upstream.yaml`）のとおりに、core と `--repo` で渡したクローンから外のものの版を読み、上流の最新の版と GitHub Advisory Database の脆弱性の公表と比べ、表とクローンを照らして、結果の JSON を標準出力に書く。上流から取れなかったものは結果の `errors` に、表と実物の不一致は `mismatches` に出し、どちらかがあれば終了コード 1 にする。`--check` は上流へ取りに行かずに、表とクローンを照らすだけを行う。検知の Issue を作るスクリプトは、結果の JSON だけを読み、形を確かめてから、ラベル `検知` の Issue を作り、前の実行のまとめを閉じる。定期の workflow（`.github/workflows/watch-upstream.yml`）が、2 つを順に動かす。

この文書の構成（1〜5 は見張りのスクリプト、6 は検知の Issue を作るスクリプト。呼び出しから結果への順に読む）:

1. 使い方
2. 入力
3. 結果の形
4. 照合（`--check`）
5. 終了コード
6. 検知の Issue を作るスクリプト

見張りが何を保証し、どの種類をどう扱い、どの Issue を作って閉じるかは、[機能仕様書](./functions.md) の F5-8（外の版と脆弱性の見張り）と読む場所の表にある。workflow の手動の起動と、検知の Issue の読み方は、[core の保守](../../how-to/maintain.md) の「外の版と脆弱性の見張り」にある。

## 1. 使い方

```bash
npm run --silent watch-upstream -- --repo skills-vendored=<クローン> --repo actions=<クローン> --repo template-spec=<クローン> --repo template-fe=<クローン> --repo template-be=<クローン> --repo template-infra=<クローン> --repo template-app=<クローン> > result.json
npm run watch-upstream -- --check --repo <リポジトリ名>=<クローン> ...
```

| 引数 | 意味 |
|---|---|
| `--root <パス>` | core のクローン。省略するとスクリプトのある core |
| `--repo <リポジトリ名>=<パス>` | 読むリポジトリのクローン。繰り返して渡す |
| `--kind <種類>` | 読んで上流と比べる種類を表の `id` で絞る。繰り返して渡す。省略するとすべて。照合は絞らない |
| `--check` | 上流へ取りに行かずに、表とクローンを照らすだけを行う |

- 結果の JSON をファイルに書くときは、`npm run` に `--silent` を付ける。付けないと、標準出力の先頭に npm の見出しの行（`> ccsdd-core@… watch-upstream`）が入り、JSON として読めない
- 要約と、認証なしのやり直しと取れなかったものと不一致の 1 件 1 行は、標準エラーに書く（3 章）

## 2. 入力

- 版は、各クローンの追跡中のファイルを、作業ツリーから読む。読んだコミットは、クローンの HEAD
- 表にあるが `--repo` で渡していないリポジトリは読まず、結果の `skippedRepos` に出す
- 部品の入力の既定は、YAML の値にせず、書いてある文字のまま読む（引用符の無い `1.10` は `1.10`。引用符で囲んだ値は、引用符を除く）
- tflint の規則のプラグインは、`source` の無いブロック（tflint に同梱のプラグインか、手で入れたプラグイン）を読まない
- 環境変数 `GITHUB_TOKEN` があれば、GitHub の REST API（`https://api.github.com/`）の要求にだけ付ける。ほかの入口には付けない
- GitHub の REST API の上限は、429 か、次のどれかに当たる 403: `x-ratelimit-remaining` が `0`、`retry-after` のヘッダがある、応答の本文が JSON で `message` に `rate limit` がある（大文字と小文字を区別しない）
- トークンを付けた要求が、上限でない 403 で終わったときは、同じ URL を、トークンを付けずに 1 回だけやり直す。やり直しが 200 なら、その応答を使う。やり直しが上限に当たったら、その実行の残りのやり直しを送らない（トークンを付けた要求は送る）
- 初めの要求が上限に当たったら、やり直さずに、残りの GitHub の REST API の要求を送らない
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
- `errors` の `reason` は、GitHub の REST API の要求が、200 でも上限でもない状態で終わったとき、応答の本文が JSON で `message` が空白だけでない文字列なら `HTTP <状態>（<message>）`、そうでなければ `HTTP <状態>`。`<message>` は、改行と制御文字を空白 1 つにし、`##[` を `## [` にしてから、200 字で切る（行の途中の `##[` も、runner が workflow のコマンドの古い形として読むため）。ほかの入口は `HTTP <状態>`
- 認証なしのやり直しで取れなかったとき（上限に当たって送らなかったときを含む）は、`reason` を `<初めの要求の理由>。認証なしのやり直し: <やり直しの理由>` にする

標準エラーには、次を書く。

| 行 | 中身 |
|---|---|
| 要約（1 行） | 新しい版、脆弱性の公表、取れなかったものの種類ごとの件数、表と実物の不一致の件数、要求の回数（認証なしのやり直しを含む） |
| 読まなかったリポジトリ | `--repo` で渡していないリポジトリの名前（あるときだけ） |
| 認証なしのやり直し（1 件 1 行） | `認証なしでやり直した`、URL、初めの要求の理由をタブで区切る。やり直しで取れたときも出す |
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

## 6. 検知の Issue を作るスクリプト

```bash
node scripts/watch-upstream-issues.ts --result result.json --repo k3-ccsdd-ecosystem/core --run-url https://github.com/k3-ccsdd-ecosystem/core/actions/runs/<番号> --date <YYYY-MM-DD> --dry-run
```

| 引数 | 意味 |
|---|---|
| `--result <パス>` | 見張りのスクリプトの結果の JSON（3 章） |
| `--repo <owner>/<repo>` | Issue を作るリポジトリ |
| `--run-url <URL>` | workflow の実行の URL。`https://github.com/<owner>/<repo>/actions/runs/<番号>` の形で、`<owner>/<repo>` は `--repo` と同じ |
| `--date <YYYY-MM-DD>` | 実行の日付（UTC）。まとめの Issue の題に入る |
| `--dry-run` | 書き込まずに、作る Issue の題と本文と、閉じる Issue の番号を標準出力に書く。既にある Issue の一覧は読む |

- Node.js の標準の機能だけで動く（npm の依存を入れずに `node` で実行できる）
- GitHub の REST API のトークンは、環境変数 `GITHUB_TOKEN` で渡す。`--dry-run` では無くてよい（一覧を認証なしで読む）
- 既にある Issue は、ラベル `検知` の、開いているものと閉じたものを、すべての頁まで読む（pull request を除く）
- 書き込む前に、結果の JSON と引数の形を確かめる。合わなければ、何も書き込まずに終了コード 2

| 確かめる形 | 決まり |
|---|---|
| 結果の欄 | `schemaVersion` が `1`。3 章の欄がすべてあり、型が合う |
| 本文に入る値 | `kind`、`name`、`current`、`latest`、`version`、`path` が、改行などの制御文字、`` ` ``、`\|`、`<`、`>`、`\` を含まない 300 文字までの文字列 |
| URL | `url` が `https://<ホスト>[/<パス>]` の形で、英数字と `.`、`_`、`~`、`%`、`/`、`@`、`+`、`:`、`=`、`?`、`&`、`,`、`-` だけを含む（ホストは、英数字と `.`、`-` だけ）。`advisories` の `url` は `https://github.com/advisories/<id>` |
| 公表の ID | `GHSA-xxxx-xxxx-xxxx` の形 |
| 実行の URL、日付 | 上の引数の表のとおり |

題と本文:

| Issue | 題 | 本文 |
|---|---|---|
| まとめ | `外の版の見張りのまとめ <YYYY-MM-DD>` | workflow の実行の URL、見張れなかったものの件数（取れなかったもの、表と実物の不一致、workflow が渡さなかったリポジトリ）、新しい版の表（種類、名前、今の版、新しい版、上流の URL、版を書いた場所） |
| 脆弱性 | `脆弱性の公表 <公表の ID> <名前>@<版>` | workflow の実行の URL、公表の ID、上流の URL、その名前と版の表（種類、名前、今の版、版を書いた場所。種類ごとに 1 行） |

- 版を書いた場所は、`<リポジトリ名>:<パス>[:<行>]` を空白で区切る
- 脆弱性の Issue は、結果の `advisories` の要素を、`id`・`name`・`version` の組ごとに 1 件にまとめ、公表の ID、名前、版の順に作る
- ラベル `検知` の Issue（開いているもの、閉じたもの）に、題の全体が同じものがあれば、その脆弱性の Issue を作らない
- 本文の長さの上限は 65,536 文字。超える Issue は作らず、ほかの書き込みを行ってから終了コード 1 にする。まとめを作れなかったときは、前の実行のまとめを閉じない
- 脆弱性の Issue を、まとめの Issue より先に作る。1 つの書き込みが失敗しても、ほかの書き込みを行ってから終了コード 1 にする
- 作った Issue にラベル `検知` が付かなかったときは、失敗にする
- 見張れなかったもの（結果の `errors`、`mismatches`、`skippedRepos`）が 1 件以上なら、まとめを作り、ほかの書き込みもすべて行ってから終了コード 1 にする。`--dry-run` も同じ終了コードにする
- 標準エラーには、作った Issue と閉じた Issue の番号、既に Issue がある公表・名前・版の件数、失敗の 1 件 1 行、見張れなかったものの件数の 1 行、読まなかったリポジトリを書く

| 終了コード | 意味 |
|---|---|
| 0 | 書き込みがすべて成功し、結果の `errors`、`mismatches`、`skippedRepos` が空 |
| 1 | GitHub の API の失敗、本文が長さの上限を超える、結果の `errors`、`mismatches`、`skippedRepos` のどれかが空でない |
| 2 | 引数の誤り、結果の JSON を読めないか形が違う、`--dry-run` でないのにトークンが無い |
