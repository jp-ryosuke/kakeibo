ALTER TABLE paypay_transactions
    DROP CONSTRAINT paypay_transactions_kind_check;

UPDATE paypay_transactions
SET kind = 'transfer'
WHERE transaction_content = 'チャージ';

UPDATE paypay_transactions
SET kind = 'points'
WHERE transaction_content = 'ポイント、残高の獲得';

UPDATE paypay_transactions
SET kind = 'refund'
WHERE transaction_content LIKE '%返金%';

ALTER TABLE paypay_transactions
    ADD CONSTRAINT paypay_transactions_kind_check
    CHECK (kind IN ('expense', 'income', 'transfer', 'points', 'refund'));
