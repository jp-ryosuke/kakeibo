ALTER TABLE paypay_transactions
    DROP CONSTRAINT paypay_transactions_kind_check;

UPDATE paypay_transactions
SET kind = 'points_expired'
WHERE transaction_content LIKE '%ポイント%'
  AND transaction_content LIKE '%失効%';

ALTER TABLE paypay_transactions
    ADD CONSTRAINT paypay_transactions_kind_check
    CHECK (kind IN ('expense', 'income', 'transfer', 'points', 'refund', 'points_expired'));
