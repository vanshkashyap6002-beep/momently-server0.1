const { test } = require("node:test");
const assert = require("node:assert/strict");
const { lockedPaise, quoteOrder } = require("./couponPricing");
const order = { id: "draft", amount: 159, template_id: "locker" };
const auto = { id: "a", code: "WINTER20", percent: 20, auto_apply: true };
const manual = { id: "m", code: "GIFT30", percent: 30, auto_apply: false };
const clientWith = (...rows) => ({ query: async () => ({ rows }) });

test("automatic and manual prices use integer paise", async () => {
  assert.equal((await quoteOrder(clientWith(auto), order)).payable, 12720);
  const quote = await quoteOrder(clientWith(manual, auto), order, manual.code);
  assert.equal(quote.payable, 11130);
  assert.equal(quote.automatic, false);
});

test("invalid or weaker manual coupon preserves the best offer", async () => {
  const smaller = { ...manual, percent: 10 };
  const weaker = await quoteOrder(clientWith(auto, smaller), order, smaller.code);
  assert.equal(weaker.code, auto.code);
  assert.match(weaker.message, /saves more/);
  const invalid = await quoteOrder(clientWith(auto), order, "EXPIRED");
  assert.equal(invalid.payable, 12720);
  assert.match(invalid.message, /unavailable/);
});

test("locked and legacy gateway orders retain their original charge", async () => {
  assert.equal(lockedPaise(order), 15900);
  const locked = { ...order, razorpay_order_id: "gateway", locked_amount_paise: "11130" };
  const quote = await quoteOrder(clientWith({code: manual.code}), locked);
  assert.equal(quote.payable, 11130);
  assert.equal(quote.locked, true);
});

test("offers below minimum payment fall back to regular price", async () => {
  const quote = await quoteOrder(clientWith(manual), { ...order, amount: 1 }, manual.code);
  assert.equal(quote.payable, 100);
  assert.equal(quote.code, null);
});
