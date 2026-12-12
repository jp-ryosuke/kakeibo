# 家計簿アプリ

銀行の CSV を取り込み、取引履歴、収支、推移グラフを表示する Web アプリです。

## 構成

- フロントエンド: React、TypeScript、Vite
- API: Rust、Actix Web
- データベース: PostgreSQL 18
- 起動: Docker Compose

## 起動

Docker と Docker Compose を使える状態にして、リポジトリのルートで実行します。

```sh
./start.sh
```

ブラウザで http://localhost:5173 を開きます。API は http://localhost:8080 で利用できます。

`start.sh` は Compose のサービスを起動し、frontend コンテナで `npm install`、backend コンテナで `cargo run`、frontend コンテナで Vite 開発サーバーを実行します。起動後は backend と frontend のログを表示します。`Ctrl+C` はログ表示を終了しますが、コンテナは停止しません。

### ソース変更の反映

backend と frontend のソースはコンテナにマウントされます。frontend の変更は Vite が反映します。backend の変更を反映するときは `./start.sh` を再実行して API を再起動します。Dockerfile を変更した場合は、`docker compose up --build -d` でイメージを再ビルドしてから `./start.sh` を実行します。

### 停止

別のターミナルで次を実行してコンテナを停止します。この操作では DB のデータは削除されません。

```sh
docker compose down
```

PostgreSQL のデータは `postgres_data` volume に保存されます。`docker compose down -v` を実行すると volume と DB のデータも削除されます。初回の backend イメージビルドでは Kache のインストールに時間がかかります。Kache は Rust のコンパイルキャッシュを Docker volume に保存します。

接続設定を変更する場合は `.env.example` を `.env` にコピーし、`POSTGRES_PASSWORD` を設定します。未設定時の開発用パスワードは `kakeibo_dev` です。

## CSV の取り込み

画面上部の CSV アップロードから、1 個以上の CSV ファイルを選択します。次の銀行 CSV 形式を読み込みます。

```csv
年月日,お引出し,お預入れ,お取り扱い内容,残高,メモ,ラベル
2026/11/01,"3,200",,食料品,"150,000",,食費
2026/11/05,,"280,000",給与,"430,000",,給与
```

英語ヘッダーを使う場合は、次の 3 列が必須です。

```csv
date,description,amount
2026-11-01,食料品,-3200
2026-11-05,給与,280000
```

`amount` が負数なら支出、0 以上なら収入です。残高、メモ、ラベルを指定する場合は、日本語ヘッダーを使います。

- 文字コードは UTF-8（BOM 付きも可）または Shift_JIS です。
- 日付は `YYYY/MM/DD`、`YYYY-MM-DD`、`YYYY年MM月DD日` の形式を使います。
- 金額の桁区切りカンマは CSV の引用符で囲みます（例: `"3,200"`）。
- 引出しを支出、預入れを収入として取り込みます。この形式では、両方の金額が空欄または `0` の行を読み飛ばします。英語の `amount` 形式では、金額が空欄の行は `0` 円の収入として登録します。
- 取引内容が空欄の場合は「内容未記載」として登録します。残高、メモ、ラベルも保存します。
- 同じバイト列の CSV を再度アップロードするとファイル単位でスキップします。別の CSV に含まれる既存取引と完全一致する行も登録しません。
- 1 ファイルの上限は 10 MiB です。CSV の内容は保存しません。重複アップロードを判定する SHA-256 ハッシュと、登録した取引データを DB に保存します。

## 画面

- 初回表示では、取引がある最新の年月を選択します。年、月、開始日、終了日、種別で絞り込めます。
- 絞り込み条件に応じて、収入・支出の合計、収支、推移グラフ、取引履歴を表示します。年月または日付範囲を指定するとグラフは日ごと、それ以外は月ごとに集計します。
- 年、月、開始日、終了日の条件に合う支出金額 TOP 10 を表示します。種別フィルターの選択にかかわらず、支出を対象にします。
- 取引履歴は初期状態で日付の昇順です。日付または金額の見出しを選ぶと昇順・降順を切り替えます。

## API

- `GET /health`: ヘルスチェック
- `GET /api/transactions`: 取引一覧を取得します。`year`、`month`、`kind`（`expense` または `income`）を指定できます。開始日と終了日の絞り込みは画面上で行います。応答は日付の降順、同じ日付では ID の降順です。
- `POST /api/transactions/upload`: `multipart/form-data` の `file` フィールドで CSV を送り、登録件数を取得します。`inserted` は新規登録件数、`skipped` は DB にある取引と一致して登録しなかった行数です。同一ファイルの再送時は `duplicate` が `true` になります。

例: `GET /api/transactions?year=2026&month=11&kind=expense`

取引一覧の各要素には `id`、`transaction_date`、`description`、`amount`、`kind`、`balance`、`memo`、`label` が含まれます。アップロード結果には `inserted`、`skipped`、`duplicate` が含まれます。
