use actix_cors::Cors;
use actix_multipart::Multipart;
use actix_web::{error, get, post, web, App, HttpResponse, HttpServer, Result};
use chrono::{NaiveDate, NaiveDateTime};
use encoding_rs::SHIFT_JIS;
use futures_util::TryStreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, PgPool};
use std::{collections::HashSet, env};

#[derive(Serialize, sqlx::FromRow)]
struct Transaction {
    id: i64,
    transaction_date: NaiveDate,
    description: String,
    amount: i64,
    kind: String,
    balance: Option<i64>,
    memo: Option<String>,
    label: Option<String>,
}

#[derive(Serialize)]
struct UploadResult {
    inserted: usize,
    skipped: usize,
    duplicate: bool,
}

#[derive(Serialize)]
struct ImportPreview {
    start_date: NaiveDate,
    end_date: NaiveDate,
    rows: usize,
    file_ranges: Vec<ImportDateRange>,
}

#[derive(Serialize)]
struct ImportDateRange {
    start_date: NaiveDate,
    end_date: NaiveDate,
}

struct SmbcRow {
    date: NaiveDate,
    description: String,
    amount: i64,
    kind: &'static str,
    balance: Option<i64>,
    memo: Option<String>,
    label: Option<String>,
}

struct PaypayRow {
    transaction_at: NaiveDateTime,
    description: String,
    amount: i64,
    kind: &'static str,
    transaction_id: Option<String>,
    withdrawal: Option<i64>,
    deposit: Option<i64>,
    overseas_amount: Option<String>,
    currency: Option<String>,
    exchange_rate: Option<String>,
    country: Option<String>,
    transaction_content: Option<String>,
    merchant: Option<String>,
    payment_method: Option<String>,
    payment_type: Option<String>,
    user_name: Option<String>,
    row_hash: String,
}

#[get("/health")]
async fn health() -> HttpResponse {
    HttpResponse::Ok().body("ok")
}

#[get("/api/smbc/transactions")]
async fn list_smbc_transactions(
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse> {
    list_transactions_from("smbc_transactions", pool, query).await
}

#[get("/api/paypay/transactions")]
async fn list_paypay_transactions(
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse> {
    let year = query.get("year").and_then(|v| v.parse::<i32>().ok());
    let month = query.get("month").and_then(|v| v.parse::<u32>().ok());
    let kind = query.get("kind").filter(|v| {
        matches!(v.as_str(), "income" | "expense" | "transfer" | "points" | "refund" | "points_expired")
    });
    let rows = sqlx::query_as::<_, Transaction>(
        "SELECT id, transaction_date, description, amount, kind, NULL::BIGINT AS balance, \
         payment_method AS memo, transaction_content AS label FROM paypay_transactions \
         WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM transaction_date)::int = $1) \
         AND ($2::int IS NULL OR EXTRACT(MONTH FROM transaction_date)::int = $2) \
         AND ($3::text IS NULL OR kind = $3) ORDER BY transaction_at DESC, id DESC",
    )
    .bind(year)
    .bind(month.map(|m| m as i32))
    .bind(kind)
    .fetch_all(pool.get_ref())
    .await
    .map_err(error::ErrorInternalServerError)?;
    Ok(HttpResponse::Ok().json(rows))
}

async fn list_transactions_from(
    table: &'static str,
    pool: web::Data<PgPool>,
    query: web::Query<std::collections::HashMap<String, String>>,
) -> Result<HttpResponse> {
    let year = query.get("year").and_then(|v| v.parse::<i32>().ok());
    let month = query.get("month").and_then(|v| v.parse::<u32>().ok());
    let kind = query.get("kind").filter(|v| v.as_str() == "income" || v.as_str() == "expense");
    let sql = format!(
        "SELECT id, transaction_date, description, amount, kind, balance, memo, label FROM {table} \
         WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM transaction_date)::int = $1) \
         AND ($2::int IS NULL OR EXTRACT(MONTH FROM transaction_date)::int = $2) \
         AND ($3::text IS NULL OR kind = $3) ORDER BY transaction_date DESC, id DESC"
    );
    let rows = sqlx::query_as::<_, Transaction>(&sql)
        .bind(year)
        .bind(month.map(|m| m as i32))
        .bind(kind)
        .fetch_all(pool.get_ref())
        .await
        .map_err(error::ErrorInternalServerError)?;
    Ok(HttpResponse::Ok().json(rows))
}

#[post("/api/smbc/transactions/upload")]
async fn upload_smbc_csv(pool: web::Data<PgPool>, payload: Multipart) -> Result<HttpResponse> {
    let files = read_uploads(payload).await?;
    let result = import_smbc_csv(pool.get_ref(), &files).await?;
    Ok(HttpResponse::Ok().json(result))
}

#[post("/api/paypay/transactions/upload")]
async fn upload_paypay_csv(pool: web::Data<PgPool>, payload: Multipart) -> Result<HttpResponse> {
    let files = read_uploads(payload).await?;
    let result = import_paypay_csv(pool.get_ref(), &files).await?;
    Ok(HttpResponse::Ok().json(result))
}

#[post("/api/smbc/transactions/preview")]
async fn preview_smbc_csv(payload: Multipart) -> Result<HttpResponse> {
    let files = read_uploads(payload).await?;
    let mut ranges = Vec::new();
    let mut count = 0;
    for file in &files {
        let rows = parse_smbc_files(std::slice::from_ref(file))?;
        count += rows.len();
        ranges.push(date_range(rows.iter().map(|row| row.date))?);
    }
    Ok(HttpResponse::Ok().json(preview_from_ranges(ranges, count)?))
}

#[post("/api/paypay/transactions/preview")]
async fn preview_paypay_csv(payload: Multipart) -> Result<HttpResponse> {
    let files = read_uploads(payload).await?;
    let mut ranges = Vec::new();
    let mut count = 0;
    for file in &files {
        let rows = parse_paypay_files(std::slice::from_ref(file))?;
        count += rows.len();
        ranges.push(date_range(rows.iter().map(|row| row.transaction_at.date()))?);
    }
    Ok(HttpResponse::Ok().json(preview_from_ranges(ranges, count)?))
}

async fn read_uploads(mut payload: Multipart) -> Result<Vec<Vec<u8>>> {
    let mut files = Vec::new();
    let mut total_bytes = 0;
    while let Some(mut field) = payload.try_next().await.map_err(error::ErrorBadRequest)? {
        let mut bytes = Vec::new();
        while let Some(chunk) = field.try_next().await.map_err(error::ErrorBadRequest)? {
            if bytes.len() + chunk.len() > 10 * 1024 * 1024 {
                return Err(error::ErrorPayloadTooLarge("CSV must be 10 MB or smaller"));
            }
            total_bytes += chunk.len();
            if total_bytes > 100 * 1024 * 1024 {
                return Err(error::ErrorPayloadTooLarge("all CSV files must total 100 MB or less"));
            }
            bytes.extend_from_slice(&chunk);
        }
        if bytes.is_empty() { return Err(error::ErrorBadRequest("CSV file is empty")); }
        files.push(bytes);
    }
    if files.is_empty() {
        return Err(error::ErrorBadRequest("select at least one CSV file"));
    }
    Ok(files)
}

fn date_range(dates: impl Iterator<Item = NaiveDate>) -> Result<ImportDateRange> {
    let mut dates = dates;
    let first = dates.next().ok_or_else(|| error::ErrorBadRequest("CSV contains no transaction rows"))?;
    let (start_date, end_date) = dates.fold((first, first), |(start, end), date| (start.min(date), end.max(date)));
    Ok(ImportDateRange { start_date, end_date })
}

fn preview_from_ranges(file_ranges: Vec<ImportDateRange>, rows: usize) -> Result<ImportPreview> {
    let start_date = file_ranges.iter().map(|range| range.start_date).min().ok_or_else(|| error::ErrorBadRequest("CSV contains no transaction rows"))?;
    let end_date = file_ranges.iter().map(|range| range.end_date).max().ok_or_else(|| error::ErrorBadRequest("CSV contains no transaction rows"))?;
    Ok(ImportPreview { start_date, end_date, rows, file_ranges })
}

fn upload_hash(files: &[Vec<u8>]) -> String {
    let mut hashes = files.iter().map(|bytes| format!("{:x}", Sha256::digest(bytes))).collect::<Vec<_>>();
    hashes.sort();
    format!("{:x}", Sha256::digest(hashes.join("\n").as_bytes()))
}

fn decode_csv(bytes: &[u8]) -> Result<Vec<u8>> {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    if std::str::from_utf8(bytes).is_ok() {
        return Ok(bytes.to_vec());
    }
    let (text, _, had_errors) = SHIFT_JIS.decode(bytes);
    if had_errors {
        return Err(error::ErrorBadRequest("CSV text encoding could not be decoded"));
    }
    Ok(text.into_owned().into_bytes())
}

fn parse_smbc_files(files: &[Vec<u8>]) -> Result<Vec<SmbcRow>> {
    let mut rows = Vec::new();
    for bytes in files {
        let rows_before_file = rows.len();
        let csv_bytes = decode_csv(bytes)?;
        let mut reader = csv::Reader::from_reader(csv_bytes.as_slice());
        let headers = reader.headers().map_err(error::ErrorBadRequest)?.clone();
        let find = |jp: &str, en: &str| headers.iter().position(|h| h == jp).or_else(|| headers.iter().position(|h| h == en));
        let date_idx = find("年月日", "date").ok_or_else(|| error::ErrorBadRequest("missing 年月日 column"))?;
        let withdrawal_idx = headers.iter().position(|h| h == "お引出し");
        let deposit_idx = headers.iter().position(|h| h == "お預入れ");
        let description_idx = find("お取り扱い内容", "description").ok_or_else(|| error::ErrorBadRequest("missing お取り扱い内容 column"))?;
        let amount_idx = headers.iter().position(|h| h == "amount");
        if (withdrawal_idx.is_none() || deposit_idx.is_none()) && amount_idx.is_none() {
            return Err(error::ErrorBadRequest("missing お引出し / お預入れ columns"));
        }
        let balance_idx = headers.iter().position(|h| h == "残高");
        let memo_idx = headers.iter().position(|h| h == "メモ");
        let label_idx = headers.iter().position(|h| h == "ラベル");
        for record in reader.records() {
            let record = record.map_err(error::ErrorBadRequest)?;
            let date = parse_date(record.get(date_idx).unwrap_or(""))?;
            let (amount, kind) = if let (Some(out_idx), Some(in_idx)) = (withdrawal_idx, deposit_idx) {
                let withdrawal = parse_movement_amount(record.get(out_idx).unwrap_or(""))?;
                let deposit = parse_movement_amount(record.get(in_idx).unwrap_or(""))?;
                match (withdrawal, deposit) {
                    (Some(out), None) => (out, "expense"),
                    (None, Some(input)) => (input, "income"),
                    (None, None) => continue,
                    _ => return Err(error::ErrorBadRequest("each row must have either a withdrawal or a deposit")),
                }
            } else {
                let signed = parse_optional_amount(record.get(amount_idx.unwrap()).unwrap_or(""))?.unwrap_or(0);
                (signed.checked_abs().ok_or_else(|| error::ErrorBadRequest("amount is out of range"))?, if signed < 0 { "expense" } else { "income" })
            };
            rows.push(SmbcRow {
                date,
                description: nonempty(record.get(description_idx).unwrap_or("")).unwrap_or("内容未記載").to_string(),
                amount,
                kind,
                balance: balance_idx.map(|i| parse_optional_amount(record.get(i).unwrap_or(""))).transpose()?.flatten(),
                memo: memo_idx.and_then(|i| nonempty(record.get(i).unwrap_or("")).map(ToOwned::to_owned)),
                label: label_idx.and_then(|i| nonempty(record.get(i).unwrap_or("")).map(ToOwned::to_owned)),
            });
        }
        if rows.len() == rows_before_file {
            return Err(error::ErrorBadRequest("CSV contains no transaction rows"));
        }
    }
    if rows.is_empty() { return Err(error::ErrorBadRequest("CSV contains no transaction rows")); }
    Ok(rows)
}

async fn import_smbc_csv(pool: &PgPool, files: &[Vec<u8>]) -> Result<UploadResult> {
    let rows = parse_smbc_files(files)?;
    let range = date_range(rows.iter().map(|row| row.date))?;
    let mut tx = pool.begin().await.map_err(error::ErrorInternalServerError)?;
    sqlx::query("SELECT pg_advisory_xact_lock(746291085)").execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    sqlx::query("DELETE FROM smbc_transactions WHERE transaction_date BETWEEN $1 AND $2")
        .bind(range.start_date).bind(range.end_date).execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    let mut inserted = 0;
    let mut skipped = 0;
    let mut seen = HashSet::new();
    for row in &rows {
        let key = format!("{}\u{1f}{}\u{1f}{}\u{1f}{}\u{1f}{:?}\u{1f}{:?}\u{1f}{:?}", row.date, row.description, row.amount, row.kind, row.balance, row.memo, row.label);
        if !seen.insert(key) { skipped += 1; continue; }
        sqlx::query("INSERT INTO smbc_transactions (transaction_date, description, amount, kind, balance, memo, label) VALUES ($1, $2, $3, $4, $5, $6, $7)")
            .bind(row.date).bind(&row.description).bind(row.amount).bind(row.kind).bind(row.balance).bind(&row.memo).bind(&row.label)
            .execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
        inserted += 1;
    }
    let content_hash = upload_hash(files);
    sqlx::query("INSERT INTO smbc_csv_imports (content_hash, inserted_count) VALUES ($1, $2) ON CONFLICT (content_hash) DO UPDATE SET inserted_count = EXCLUDED.inserted_count, imported_at = NOW()")
        .bind(content_hash).bind(inserted as i64).execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    tx.commit().await.map_err(error::ErrorInternalServerError)?;
    Ok(UploadResult { inserted, skipped, duplicate: false })
}

fn parse_paypay_files(files: &[Vec<u8>]) -> Result<Vec<PaypayRow>> {
    let mut rows = Vec::new();
    for bytes in files {
        let rows_before_file = rows.len();
        let csv_bytes = decode_csv(bytes)?;
        let mut reader = csv::Reader::from_reader(csv_bytes.as_slice());
        let headers = reader.headers().map_err(error::ErrorBadRequest)?.clone();
        let index = |name: &str| headers.iter().position(|header| header.trim_start_matches('\u{feff}') == name).ok_or_else(|| error::ErrorBadRequest(format!("missing {name} column")));
        let date_idx = index("取引日")?;
        let withdrawal_idx = index("出金金額（円）")?;
        let deposit_idx = index("入金金額（円）")?;
        let content_idx = index("取引内容")?;
        let merchant_idx = index("取引先")?;
        let method_idx = index("取引方法")?;
        let overseas_idx = headers.iter().position(|h| h == "海外出金金額");
        let currency_idx = headers.iter().position(|h| h == "通貨");
        let rate_idx = headers.iter().position(|h| h == "変換レート（円）");
        let country_idx = headers.iter().position(|h| h == "利用国");
        let payment_type_idx = headers.iter().position(|h| h == "支払い区分");
        let user_idx = headers.iter().position(|h| h == "利用者");
        let transaction_id_idx = index("取引番号")?;
        for record in reader.records() {
            let record = record.map_err(error::ErrorBadRequest)?;
            let transaction_at = parse_datetime(record.get(date_idx).unwrap_or(""))?;
            let withdrawal = parse_movement_amount(record.get(withdrawal_idx).unwrap_or(""))?;
            let deposit = parse_movement_amount(record.get(deposit_idx).unwrap_or(""))?;
            let transaction_content = nonempty(record.get(content_idx).unwrap_or("")).map(ToOwned::to_owned);
            let (amount, kind) = match (withdrawal, deposit) {
                (Some(value), None) => (value, paypay_kind(transaction_content.as_deref(), true)),
                (None, Some(value)) => (value, paypay_kind(transaction_content.as_deref(), false)),
                (None, None) => continue,
                _ => return Err(error::ErrorBadRequest("each row must have either a withdrawal or a deposit")),
            };
            let merchant = nonempty(record.get(merchant_idx).unwrap_or("")).map(ToOwned::to_owned);
            let payment_method = nonempty(record.get(method_idx).unwrap_or("")).map(ToOwned::to_owned);
            let description = match (transaction_content.as_deref(), merchant.as_deref()) {
                (Some(content), Some(merchant)) => format!("{content} - {merchant}"),
                (Some(content), None) => content.to_string(),
                (None, Some(merchant)) => merchant.to_string(),
                (None, None) => "内容未記載".to_string(),
            };
            let row_data = record.iter().collect::<Vec<_>>().join("\u{1f}");
            rows.push(PaypayRow {
                transaction_at, description, amount, kind,
                transaction_id: nonempty(record.get(transaction_id_idx).unwrap_or("")).map(ToOwned::to_owned),
                withdrawal, deposit,
                overseas_amount: optional_text(&record, overseas_idx), currency: optional_text(&record, currency_idx),
                exchange_rate: optional_text(&record, rate_idx), country: optional_text(&record, country_idx),
                transaction_content, merchant, payment_method,
                payment_type: optional_text(&record, payment_type_idx), user_name: optional_text(&record, user_idx),
                row_hash: format!("{:x}", Sha256::digest(row_data.as_bytes())),
            });
        }
        if rows.len() == rows_before_file {
            return Err(error::ErrorBadRequest("CSV contains no transaction rows"));
        }
    }
    if rows.is_empty() { return Err(error::ErrorBadRequest("CSV contains no transaction rows")); }
    Ok(rows)
}

fn paypay_kind(content: Option<&str>, is_withdrawal: bool) -> &'static str {
    match content {
        Some(value) if value.contains("ポイント") && value.contains("失効") => "points_expired",
        Some("チャージ") => "transfer",
        Some("ポイント、残高の獲得") => "points",
        Some(value) if value.contains("返金") => "refund",
        _ if is_withdrawal => "expense",
        _ => "income",
    }
}

async fn import_paypay_csv(pool: &PgPool, files: &[Vec<u8>]) -> Result<UploadResult> {
    let rows = parse_paypay_files(files)?;
    let range = date_range(rows.iter().map(|row| row.transaction_at.date()))?;
    let mut tx = pool.begin().await.map_err(error::ErrorInternalServerError)?;
    sqlx::query("SELECT pg_advisory_xact_lock(746291085)").execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    sqlx::query("DELETE FROM paypay_transactions WHERE transaction_date BETWEEN $1 AND $2")
        .bind(range.start_date).bind(range.end_date).execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    let mut inserted = 0;
    let mut skipped = 0;
    let mut seen = HashSet::new();
    for row in &rows {
        if !seen.insert(row.row_hash.as_str()) { skipped += 1; continue; }
        let result = sqlx::query("INSERT INTO paypay_transactions (transaction_at, transaction_date, description, amount, kind, transaction_id, withdrawal_amount, deposit_amount, overseas_withdrawal_amount, currency, exchange_rate, country, transaction_content, merchant, payment_method, payment_type, user_name, row_hash) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) ON CONFLICT (row_hash) DO NOTHING")
            .bind(row.transaction_at).bind(row.transaction_at.date()).bind(&row.description).bind(row.amount).bind(row.kind)
            .bind(&row.transaction_id).bind(row.withdrawal).bind(row.deposit).bind(&row.overseas_amount).bind(&row.currency)
            .bind(&row.exchange_rate).bind(&row.country).bind(&row.transaction_content).bind(&row.merchant).bind(&row.payment_method)
            .bind(&row.payment_type).bind(&row.user_name).bind(&row.row_hash).execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
        if result.rows_affected() == 0 { skipped += 1; } else { inserted += 1; }
    }
    let content_hash = upload_hash(files);
    sqlx::query("INSERT INTO paypay_csv_imports (content_hash, inserted_count) VALUES ($1, $2) ON CONFLICT (content_hash) DO UPDATE SET inserted_count = EXCLUDED.inserted_count, imported_at = NOW()")
        .bind(content_hash).bind(inserted as i64).execute(&mut *tx).await.map_err(error::ErrorInternalServerError)?;
    tx.commit().await.map_err(error::ErrorInternalServerError)?;
    Ok(UploadResult { inserted, skipped, duplicate: false })
}

fn nonempty(value: &str) -> Option<&str> {
    let value = value.trim();
    if value.is_empty() || value == "-" { None } else { Some(value) }
}

fn optional_text(record: &csv::StringRecord, index: Option<usize>) -> Option<String> {
    index.and_then(|i| nonempty(record.get(i).unwrap_or("")).map(ToOwned::to_owned))
}

fn parse_date(value: &str) -> Result<NaiveDate> {
    let value = value.trim();
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .or_else(|_| NaiveDate::parse_from_str(value, "%Y/%m/%d"))
        .or_else(|_| NaiveDate::parse_from_str(value, "%Y年%m月%d日"))
        .map_err(error::ErrorBadRequest)
}

fn parse_datetime(value: &str) -> Result<NaiveDateTime> {
    let value = value.trim();
    NaiveDateTime::parse_from_str(value, "%Y/%m/%d %H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y/%m/%d %H:%M"))
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M"))
        .map_err(error::ErrorBadRequest)
}

fn parse_optional_amount(value: &str) -> Result<Option<i64>> {
    let value = value.trim().replace(',', "").replace('¥', "").replace('￥', "");
    if value.is_empty() || value == "-" { return Ok(None); }
    value.parse::<i64>().map(Some).map_err(error::ErrorBadRequest)
}

fn parse_movement_amount(value: &str) -> Result<Option<i64>> {
    parse_optional_amount(value)?
        .map(|amount| amount.checked_abs().ok_or_else(|| error::ErrorBadRequest("amount is out of range")))
        .transpose()
        .map(|amount| amount.filter(|value| *value != 0))
}

async fn run_migration(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    version: i32,
    sql: &str,
) -> Result<(), sqlx::Error> {
    let applied = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)",
    )
    .bind(version)
    .fetch_one(&mut **tx)
    .await?;
    if !applied {
        sqlx::raw_sql(sql).execute(&mut **tx).await?;
        sqlx::query("INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING")
            .bind(version)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

async fn migrate(pool: &PgPool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(746291084)")
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    )
    .execute(&mut *tx)
    .await?;
    run_migration(
        &mut tx,
        1,
        include_str!("../migrations/0001_create_transactions.sql"),
    )
    .await?;
    run_migration(
        &mut tx,
        2,
        include_str!("../migrations/0002_split_providers.sql"),
    )
    .await?;
    run_migration(
        &mut tx,
        3,
        include_str!("../migrations/0003_paypay_transaction_kinds.sql"),
    )
    .await?;
    run_migration(
        &mut tx,
        4,
        include_str!("../migrations/0004_paypay_transaction_identity.sql"),
    )
    .await?;
    run_migration(
        &mut tx,
        5,
        include_str!("../migrations/0005_drop_paypay_identity_index.sql"),
    )
    .await?;
    run_migration(
        &mut tx,
        6,
        include_str!("../migrations/0006_paypay_points_expiration.sql"),
    )
    .await?;
    tx.commit().await
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    let database_url = env::var("DATABASE_URL").expect("DATABASE_URL is required");
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&database_url)
        .await
        .expect("database connection failed");
    migrate(&pool).await.expect("database migration failed");
    let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port = env::var("PORT").unwrap_or_else(|_| "8080".into());
    HttpServer::new(move || {
        App::new()
            .wrap(Cors::permissive())
            .app_data(web::Data::new(pool.clone()))
            .service(health)
            .service(list_smbc_transactions)
            .service(list_paypay_transactions)
            .service(upload_smbc_csv)
            .service(upload_paypay_csv)
        .service(preview_smbc_csv)
        .service(preview_paypay_csv)
    })
    .bind(format!("{host}:{port}"))?
    .run()
    .await
}
