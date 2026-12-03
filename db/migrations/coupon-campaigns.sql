BEGIN;
CREATE TABLE IF NOT EXISTS coupon_campaigns (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
  percent integer NOT NULL CHECK (percent BETWEEN 1 AND 99),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  paused boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS coupon_templates (
  coupon_id uuid REFERENCES coupon_campaigns(id) ON DELETE CASCADE,
  template_id text REFERENCES templates(id) ON DELETE RESTRICT,
  PRIMARY KEY (coupon_id, template_id)
);
-- Checkout will insert the immutable price snapshot when it locks an offer.
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  order_id text PRIMARY KEY REFERENCES orders(id) ON DELETE RESTRICT,
  coupon_id uuid NOT NULL REFERENCES coupon_campaigns(id) ON DELETE RESTRICT,
  code text NOT NULL,
  original_paise bigint NOT NULL CHECK (original_paise > 0),
  payable_paise bigint NOT NULL CHECK (payable_paise BETWEEN 1 AND original_paise)
);
CREATE INDEX IF NOT EXISTS coupon_redemptions_campaign ON coupon_redemptions(coupon_id);
COMMIT;
