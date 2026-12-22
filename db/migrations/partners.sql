BEGIN;
CREATE TABLE IF NOT EXISTS partner_profiles (
 handle text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
 rate integer NOT NULL CHECK(rate BETWEEN 1 AND 100), days integer NOT NULL CHECK(days BETWEEN 1 AND 90),
 coupon text UNIQUE, paused boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS partner_visits (
 id uuid PRIMARY KEY, handle text NOT NULL REFERENCES partner_profiles,
 visitor uuid NOT NULL, expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS partner_visits_handle ON partner_visits(handle,visitor);
CREATE TABLE IF NOT EXISTS private_passes (
 code text PRIMARY KEY, maximum int NOT NULL CHECK(maximum>0),
 per_user int NOT NULL CHECK(per_user BETWEEN 1 AND maximum),
 email text, templates text[] NOT NULL, expires timestamptz, paused boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS partner_ledger (
 token uuid PRIMARY KEY, buyer text NOT NULL, listing text NOT NULL,
 pass text REFERENCES private_passes, handle text REFERENCES partner_profiles,
 amount integer NOT NULL, rate int NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','free','pending','approved','paid')),
 payment text UNIQUE, updated timestamptz NOT NULL DEFAULT now(),
 CHECK((pass IS NOT NULL AND amount=0 AND handle IS NULL AND rate=0) OR
 (pass IS NULL AND amount>0 AND handle IS NOT NULL AND rate BETWEEN 1 AND 100))
);
ALTER TABLE partner_ledger ADD COLUMN IF NOT EXISTS visit uuid REFERENCES partner_visits;
CREATE INDEX IF NOT EXISTS partner_pass_usage ON partner_ledger(pass,buyer);
CREATE TABLE IF NOT EXISTS partner_refunds (id text PRIMARY KEY, payment text NOT NULL, amount integer NOT NULL CHECK(amount>0));
CREATE INDEX IF NOT EXISTS partner_refund_payment ON partner_refunds(payment);
COMMIT;
