BEGIN;
ALTER TABLE coupon_campaigns ADD COLUMN IF NOT EXISTS auto_apply boolean NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS manual_coupon_code text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS locked_amount_paise bigint CHECK (locked_amount_paise > 0);
COMMIT;
