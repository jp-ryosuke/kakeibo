DO $$
BEGIN
    IF to_regclass('public.smbc_transactions') IS NULL
       AND to_regclass('public.transactions') IS NOT NULL THEN
        ALTER TABLE transactions RENAME TO smbc_transactions;
    END IF;

    IF to_regclass('public.smbc_csv_imports') IS NULL
       AND to_regclass('public.csv_imports') IS NOT NULL THEN
        ALTER TABLE csv_imports RENAME TO smbc_csv_imports;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS smbc_transactions (
    id BIGSERIAL PRIMARY KEY,
    transaction_date DATE NOT NULL,
    description TEXT NOT NULL,
    amount BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
    balance BIGINT,
    memo TEXT,
    label TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_smbc_transactions_date ON smbc_transactions (transaction_date);
CREATE INDEX IF NOT EXISTS idx_smbc_transactions_kind ON smbc_transactions (kind);

CREATE TABLE IF NOT EXISTS smbc_csv_imports (
    content_hash TEXT PRIMARY KEY,
    inserted_count BIGINT NOT NULL DEFAULT 0,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS paypay_transactions (
    id BIGSERIAL PRIMARY KEY,
    transaction_at TIMESTAMP NOT NULL,
    transaction_date DATE NOT NULL,
    description TEXT NOT NULL,
    amount BIGINT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
    transaction_id TEXT,
    withdrawal_amount BIGINT,
    deposit_amount BIGINT,
    overseas_withdrawal_amount TEXT,
    currency TEXT,
    exchange_rate TEXT,
    country TEXT,
    transaction_content TEXT,
    merchant TEXT,
    payment_method TEXT,
    payment_type TEXT,
    user_name TEXT,
    row_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_paypay_transactions_date ON paypay_transactions (transaction_date);
CREATE INDEX IF NOT EXISTS idx_paypay_transactions_kind ON paypay_transactions (kind);
CREATE INDEX IF NOT EXISTS idx_paypay_transactions_id ON paypay_transactions (transaction_id);

CREATE TABLE IF NOT EXISTS paypay_csv_imports (
    content_hash TEXT PRIMARY KEY,
    inserted_count BIGINT NOT NULL DEFAULT 0,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

