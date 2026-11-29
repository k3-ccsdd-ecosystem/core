# シーケンス図・データフロー: シンプル ToDo API

## 参照元

- `docs/04-api/openapi.yaml`
- `docs/04-api/data-model.md`

## シーケンス

### SEQ-1: ログインする

- API: API-1

```mermaid
sequenceDiagram
  participant C as クライアント
  participant H as ハンドラ
  participant R as リポジトリ
  C->>H: POST /session
  H->>R: 利用者を読む
  H-->>C: 204
```

データフロー:

| エンティティ | 操作 |
|---|---|
| ENT-1 | 読み取り |

### SEQ-2: ToDo の一覧を取得する

- API: API-2

```mermaid
sequenceDiagram
  C->>H: GET /todos
  H->>R: ToDo を読む
  H-->>C: 200
```

データフロー:

| エンティティ | 操作 |
|---|---|
| ENT-2 | 読み取り |

### SEQ-3: ToDo を追加する

- API: API-3

```mermaid
sequenceDiagram
  C->>H: POST /todos
  H->>R: ToDo を作る
  H-->>C: 201
```

データフロー:

| エンティティ | 操作 |
|---|---|
| ENT-2 | 作成 |

### SEQ-4: ToDo を完了にする

- API: API-4

```mermaid
sequenceDiagram
  C->>H: PATCH /todos/{id}
  H->>R: ToDo を更新する
  H-->>C: 200
```

データフロー:

| エンティティ | 操作 |
|---|---|
| ENT-2 | 更新 |
