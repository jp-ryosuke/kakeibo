# 家計簿アプリ

SMBC と PayPay の CSV を別々に取り込み、サービスごとの収支と取引履歴を表示します。

## 構成

- フロントエンド: React と TypeScript と Vite
- API: Rust、Actix Web
- データベース: PostgreSQL 18
- 起動: Docker Compose

## 起動

Docker と Docker Compose を用意し、リポジトリのルートで実行します。

```sh
./start.sh
```

- 画面: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:8080](http://localhost:8080)
- ログ表示の終了: `Ctrl+C`
- コンテナの停止: `docker compose down`

ソース変更時の操作は次のとおりです。

- フロントエンドの変更は自動反映されます。
- バックエンドの変更後は `./start.sh` を再実行します。
- Dockerfile の変更後は `docker compose up --build -d` を実行してから `./start.sh` を実行します。

PostgreSQL のデータは `postgres_data` ボリュームに保存します。

- `docker compose down -v` はボリュームも削除します。
- 接続設定を変える場合は `.env.example` を `.env` にコピーし、`POSTGRES_PASSWORD` を設定します。
- パスワードを省略した場合の開発用パスワードは `kakeibo_dev` です。

## CSV の取り込み

画面上部で SMBC または PayPay を選び、対応する CSV をアップロードします。

- 複数ファイルを選べます。
- CSV 本体は保存せず、取引データをサービス別のテーブルに保存します。
- 1 ファイル 10 MiB、複数ファイル合計 100 MiB までです。
- UTF-8（BOM 付き可）と Shift_JIS に対応します。

取り込み時の動作は次のとおりです。

- 選択した CSV の最小取引日と最大取引日を確認ダイアログに表示します。
- 確認後、両日を含む期間の取引を、選択した CSV の内容で一括置換します。
- 部分期間の CSV では、その期間内の既存データが置換対象です。
- SMBC と PayPay のデータは別々に扱います。
- CSV の検証または保存に失敗した場合は置換を取り消し、既存データを維持します。

### SMBC

日本語の列名は `年月日,お引出し,お預入れ,お取り扱い内容,残高,メモ,ラベル` です。
英語の列名を使う場合は `date,description,amount` が必要です。

```csv
年月日,お引出し,お預入れ,お取り扱い内容,残高,メモ,ラベル
2026/11/01,"3,200",,食料品,"150,000",,食費
```

- お引出しは支出、お預入れは収入として扱います。
- 英語の `amount` は負数が支出、0 以上が収入です。
- 取り込み時に確認した期間内の SMBC データを、選択した CSV の内容で置き換えます。

### PayPay

次の列を読み込みます。

- 列の順番は問いません。
- 必須列は `取引日`、`出金金額（円）`、`入金金額（円）`、`取引内容`、`取引先`、`取引方法`、`取引番号` です。

```csv
取引日,出金金額（円）,入金金額（円）,海外出金金額,通貨,変換レート（円）,利用国,取引内容,取引先,取引方法,支払い区分,利用者,取引番号
2025/12/31 16:12:02,580,-,-,-,-,-,支払い,ファミリーマート,PayPay残高,-,-,04879250541276807168
```

- 支払いなどの出金は支出として扱います。
- チャージとポイント付与は収入に含めません。
- PayPay の画面上部に支出・チャージ・ポイント付与の合計を個別に表示します。
- 支出は赤、チャージは緑、ポイント付与は別の色で表示します。
- 期間限定ポイントの失効は支出にせず、ポイント付与合計にも含めません。
- 返金は別種別として扱い、支出額から差し引きません。

- 取引日時と取引番号を保存します。
- 同じ取引番号の出金行と入金行は別々に扱います。
- 取り込み時に確認した期間内の PayPay データを、選択した CSV の内容で置き換えます。

## 画面

- 年、月、日付範囲、種別で絞り込めます。
- SMBC は収入と支出を集計して画面上部に表示します。
- PayPay は支出・チャージ・ポイント付与を個別に集計して画面上部に表示します。
- PayPay の支出、チャージ、ポイント付与は色を分けて表示します。
- 推移グラフと取引履歴はサービスごとに切り替わります。
- 支出額の上位 10 件を表示します。

## API

- `GET /health`
- `GET /api/smbc/transactions`
- `POST /api/smbc/transactions/preview`
- `POST /api/smbc/transactions/upload`
- `GET /api/paypay/transactions`
- `POST /api/paypay/transactions/preview`
- `POST /api/paypay/transactions/upload`

- `preview` と `upload` は複数の `file` を `multipart/form-data` で受け取ります。
- `preview` は全体の `start_date`、`end_date`、`rows` と、ファイル別の `file_ranges` を返します。
- 取引一覧は `year`、`month`、`kind` で絞り込めます。
- 開始日と終了日の絞り込みは画面上で行います。

## データベースの変更

起動時にデータベースを更新します。

- 既存の `transactions` と `csv_imports` は `smbc_transactions` と `smbc_csv_imports` に改名し、データを保持します。
- PayPay の取引と取り込み履歴は `paypay_transactions` と `paypay_csv_imports` に保存します。
