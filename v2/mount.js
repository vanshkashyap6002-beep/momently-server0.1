// The existing Express app owns the port. Only these routes bypass its 2 MB JSON parser.
const site = 'https://www.chermo.in';

async function initialize() {
  const {config, connect} = await import('./supabase.mjs');
  const {gatewayConfig} = await import('./orders.mjs');
  const {createLocker} = await import('./runtime.mjs');
  const env = {
    CHERMO_PARTNERS_ENABLED:process.env.CHERMO_PARTNERS_ENABLED,
    V2_SUPABASE_URL: process.env.V2_SUPABASE_URL,
    V2_SUPABASE_PUBLISHABLE_KEY: process.env.V2_SUPABASE_PUBLISHABLE_KEY,
    V2_SUPABASE_SECRET_KEY: process.env.V2_SUPABASE_SECRET_KEY,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    CHERMO_V2_MODE: 'supabase',
    CHERMO_V2_LIVE: 'enabled',
    V2_RAZORPAY_LIVE_ID: process.env.RAZORPAY_KEY_ID,
    V2_RAZORPAY_LIVE_SECRET: process.env.RAZORPAY_KEY_SECRET
  };
  const gateway = gatewayConfig(env);
  const cloud = await connect(config(env));
  const {ownerNotification} = await import('./owner-email.mjs');
  cloud.notifyPublished = ownerNotification(cloud.client, require('../lib/mailer').sendMemoryPublishedEmail);
  return createLocker({
    env, gateway, cloud, studio:process.env.CHERMO_STUDIO_ENABLED==='1', neon: require('../lib/db'),
    location: {hosted:true, origin:site, port:443}
  });
}

module.exports = function mount(app, load = initialize) {
  if (process.env.V2_ENABLED !== '1') return;
  let ready;
  function locker() {
    if (!ready) ready = load().catch(error => { ready = null; throw error; });
    return ready;
  }
  app.locals.studioSales = async () => (await locker()).studioSales();
  app.locals.lockerCaptured = async payment => (await locker()).onCaptured(payment);
  app.get('/api/admin/locker-orders', require('../middleware/adminAuth').requireAdmin, async (req,res) => {
    res.setHeader('Cache-Control','private, no-store');
    try {
      res.json({orders:await (await locker()).recentOrders()});
    } catch {
      res.status(503).json({error:'Cannot load Locker orders right now.'});
    }
  });
  app.use(async (req, res, next) => {
    if (!/^\/(api\/v2|m)\//.test(req.path)) return next();
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      await (await locker()).handle(req, res);
    } catch {
      if (res.headersSent) return res.destroy();
      res.status(503).json({error:'The Locker is temporarily unavailable. Please retry shortly.'});
    }
  });
};
