-- Supabase only. Existing paid orders and payment constraints stay in place.
BEGIN;
ALTER TABLE public.chermo_v2_orders DROP CONSTRAINT chermo_v2_orders_amount_check,
 ADD CONSTRAINT chermo_v2_orders_amount_check CHECK (
 amount>0 OR (amount=0 AND mode='razorpay_live' AND coupon IS NOT NULL AND gateway IS NULL));
COMMIT;
