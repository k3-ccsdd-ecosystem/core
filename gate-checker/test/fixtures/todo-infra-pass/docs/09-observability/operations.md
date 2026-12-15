# 運用設計書: TODO アプリ

## 参照元

- `docs/07-nfr/requirements.md`
- `docs/08-infra/environments.md`

## 体制

| 役割 | 担当 | 出所 |
|---|---|---|
| 通知を受ける人 | owner-account | NFR-4 |
| 初動をする人 | owner-account | NFR-4 |
| apply とデプロイを承認する人 | owner-account | （入力）8-2 環境とデプロイ方式 |

## 対応時間

| 時間帯 | 対応 | 出所 |
|---|---|---|
| 平日 9 時〜18 時 | 初動する | NFR-4 |
| 上記の外 | 次の対応時間に初動する | NFR-4 |

## 通知の受け方

| 通知先 | 種類 | 値の置き場 | 受ける人 |
|---|---|---|---|
| 所有者のメール | メール | `ALERT_EMAIL` | owner-account |

## エスカレーション

なし（体制が 1 人で、連絡先が無い）
