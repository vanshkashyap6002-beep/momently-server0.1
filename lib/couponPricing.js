function lockedPaise(order) {
  return order.locked_amount_paise == null ? Number(order.amount) * 100 : Number(order.locked_amount_paise);
}

async function quoteOrder(client, order, requestedCode = null) {
  const original = Number(order.amount) * 100;
  if (order.razorpay_order_id) {
    const {rows} = await client.query("SELECT code FROM coupon_redemptions WHERE order_id=$1", [order.id]);
    return { original, payable: lockedPaise(order), code: rows[0]?.code || null, locked: true };
  }
  const {rows} = await client.query(`
    SELECT c.id, c.code, c.percent, c.auto_apply
    FROM coupon_templates t JOIN coupon_campaigns c ON c.id=t.coupon_id
    WHERE t.template_id=$1 AND NOT c.paused AND NOT c.archived
      AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
      AND (c.auto_apply OR c.code=$2 OR c.code=$3)
    ORDER BY c.percent DESC, c.code FOR SHARE OF c`, [order.template_id, order.manual_coupon_code, requestedCode]);
  // Razorpay INR orders must total at least one rupee.
  const eligible = rows.filter(c => Number(order.amount) * (100-c.percent) >= 100);
  const best = eligible[0];
  const requested = requestedCode && eligible.find(c => c.code === requestedCode);
  const applied = requested && requested.percent === best.percent ? requested : best;
  return {
    original, payable: applied ? Number(order.amount) * (100-applied.percent) : original,
    code: applied?.code || null, campaignId: applied?.id || null,
    automatic: Boolean(applied?.auto_apply), locked: false,
    message: requestedCode && !requested ? "That code is unavailable for this order."
      : requested && requested.percent < best.percent ? "Your current offer saves more." : ""
  };
}
module.exports = { lockedPaise, quoteOrder };
