# 家計簿アプリ
## アプリケーション構成/技術スタック

- フロントエンド
  - React + TypeScript
- バックエンド
  - Rust (Actix)
- データベース
  - PostgreSQL 18

## アプリの起動
- リポジトリのルートで次を実行します

```sh
./start.sh
```

- スクリプトが Docker イメージをビルドして各コンテナを起動
  - Docker イメージのビルドログを表示し、backend 内で `cargo run`、frontend 内で `npm install` と `npm run dev` を実行します
  - 起動後は backend/frontend のログをまとめて追跡します。`Ctrl+C` でログ追跡を終了し、コンテナは `docker compose down` で停止できます
  - backend と frontend のソースは Compose でコンテナにバインドマウントされるのでホスト側での変更がコンテナから見えます
  - 実行ごとにアプリ用コンテナを再起動し、ソース変更を反映します
  - backend は Kache を Rust コンパイラキャッシュに使い、キャッシュを Docker volume に保持します
- 画面は http://localhost:5173 API は http://localhost:8080 で利用できます
- 停止は `docker compose down` です
- DB のデータは Docker volume に保存されます
- 必要に応じて `.env.example` を `.env` にコピーし `POSTGRES_PASSWORD` を変更してください

## CSV 形式
- 次の CSV ヘッダを読み込みます
- Shift_JIS と UTF-8（BOM 付きも含む）に対応しています

```csv
年月日,お引出し,お預入れ,お取り扱い内容,残高,メモ,ラベル
2026/11/01,"3,200",,食料品,"150,000",,食費
2026/11/05,,"280,000",給与,"430,000",,給与
```

- 金額欄の桁区切りカンマは CSV の引用符で囲まれている必要があります（例: `"3,200"`）
- 引出しを支出、預入れを収入として判定し、残高・メモ・ラベルも保存します
- 金額欄が両方空または `0` の行は読み飛ばします
- 取引内容が空欄の場合は「内容未記載」として取り込みます
- 以前に保存した CSV の再アップロードや、DB にある完全一致の取引行は重複登録しません
- アップロードした CSV ファイル自体はディスクや Docker volume に保存しません
- 受信データはメモリ上でパースし DB への登録後にリクエスト処理が終わると破棄されます
- 取引は `transactions` テーブルに保存され、`GET /api/transactions?year=2026&month=11&kind=expense` で絞り込めます
- `kind` は `expense` または `income` です。CSV の上限は 10 MiB です

絞り込みと CSV アップロードは概要の上に配置しています。取引一覧は初期表示で最新月を日付昇順に表示します。日付・金額の見出しから昇順・降順に並べ替えられます。年・月・開始日・終了日・種別のフィルターに連動し、合計と収入／支出の推移グラフが更新されます。
選択した期間の支出金額 TOP 10 も明細で表示します。

初回の backend イメージビルドでは Kache 自体をインストールするため時間がかかります。以降の Rust コンパイルではキャッシュを再利用します。状態は `docker compose exec backend kache stats` で確認できます。
