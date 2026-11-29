CREATE TABLE IF NOT EXISTS transactions (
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

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS balance BIGINT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS memo TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS label TEXT;

CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions (transaction_date);
CREATE INDEX IF NOT EXISTS idx_transactions_kind ON transactions (kind);

CREATE TABLE IF NOT EXISTS csv_imports (
    content_hash TEXT PRIMARY KEY,
    inserted_count BIGINT NOT NULL DEFAULT 0,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
