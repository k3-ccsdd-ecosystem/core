# コスト見積: TODO アプリ

## 参照元

- `docs/08-infra/architecture.md`
- `docs/07-nfr/requirements.md`
- `docs/10-system-test/load-results.md`
- `docs/11-security-cost/countermeasures.md`

## 単価

| サービス | 項目 | 単位 | 単価（USD） | 出所 | 取得日 |
|---|---|---|---|---|---|
| AmazonEC2 | APN1-BoxUsage:t3.micro | Hrs | 0.0136 | https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-northeast-1/index.csv（版 20261214215958） | 2026-12-15 |
| AmazonEC2 | APN1-EBS:VolumeUsage.gp3 | GB-Mo | 0.096 | https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-northeast-1/index.csv（版 20261214215958） | 2026-12-15 |
| AmazonS3 | APN1-TimedStorage-ByteHrs | GB-Mo | 0.025 | https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/ap-northeast-1/index.csv（版 20261214230727） | 2026-12-15 |
| AmazonCloudFront | JP-DataTransfer-Out-Bytes | GB | 0.114 | https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/aws-other/index.csv（版 20261019150500） | 2026-12-15 |

## 前提

| 項目 | 値 | 決めた人 | 日付 |
|---|---|---|---|
| FE の置き場の容量 | 1 GB | example-owner | 2026-12-15 |
| 配信のデータ転送 | 1 GB | example-owner | 2026-12-15 |

## 見積

| リソース | 課金の項目 | 使用量 | 使用量の出所 | 単価 | 月額（USD） | 負荷試験の実測 |
|---|---|---|---|---|---|---|
| RES-1 | ストレージ | 1 GB | 前提 | 0.025 USD/GB-Mo | 0.03 | — |
| RES-2 | データ転送（日本） | 1 GB | 前提 | 0.114 USD/GB | 0.11 | — |
| RES-3 | t3.micro | 730 時間 | 構成（modules/be-host/main.tf） | 0.0136 USD/Hrs | 9.93 | CPU 35%、メモリ 48% |
| RES-4 | gp3 | 8 GB | 構成（modules/be-host/main.tf） | 0.096 USD/GB-Mo | 0.77 | — |

## 予算との比較

| 上限 | 出所 | 見積の合計 | 判定 |
|---|---|---|---|
| 3,000 円（20.00 USD） | NFR-10 | 10.84 | 以内 |

## 予算アラート

| 予算アラート | 根拠 | 対象 | 上限 | 通知の条件 | 置き場 |
|---|---|---|---|---|---|
| アカウントの月額の予算 | NFR-10 | アカウント全体 | 15 USD | 実績の 80% と 100%、予測の 100% | bootstrap/budget.tf |
| 製品の月額の予算 | NFR-10 | 製品のタグのリソース | 20 USD | 実績の 100% | controls/budget/ |
