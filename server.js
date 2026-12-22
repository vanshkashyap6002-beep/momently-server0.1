require("./lib/env");
// Run npm run seed explicitly to preserve the admin catalogue.

const express = require("express");
const cookieParser = require("cookie-parser");

const authRoutes = require("./routes/auth.routes");
const templatesRoutes = require("./routes/templates.routes");
const ordersRoutes = require("./routes/orders.routes");
const mediaRoutes = require("./routes/media.routes");
const paymentRoutes = require("./routes/payment.routes");
const memoryRoutes = require("./routes/memory.routes");
const adminRoutes = require("./routes/admin.routes");
const profileRoutes = require("./routes/profile.routes");

const app = express();

const PORT = process.env.PORT || 3000;

// ---------------------------------------------------------------------------
// Basic app setup
// ---------------------------------------------------------------------------

app.disable("x-powered-by");
app.disable("etag");
app.use(cookieParser());

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

// Allow the deployed Vercel frontend to communicate with the Render backend.
//
// We also allow localhost so development continues to work.
const allowedOrigins = [
  "https://chermo.in",
"https://www.chermo.in",
  "https://momently-frontend-stage-1.vercel.app",
  "https://momently-frontend-stage-1-618x2ngxt.vercel.app",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
];

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization"
    );
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS"
    );
  }

  // Browser sends this before some cross-origin requests.
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

// ---------------------------------------------------------------------------
// Request parsing
// ---------------------------------------------------------------------------

// Razorpay webhook needs the raw request body to verify its signature.
// It must be parsed before the normal JSON parser.
app.use(
  "/api/payment/webhook",
  express.raw({ type: "application/json" })
);

if (process.env.CHERMO_STUDIO_ENABLED === "1" && process.env.V2_ENABLED === "1") {
  const { requireAdmin } = require("./middleware/adminAuth");
  const router = express.Router();
  const ready = import("./v2/studio/index.mjs").then(({ mountStudio }) =>
    mountStudio(router, requireAdmin, "https://www.chermo.in", undefined, {
      db: require("./lib/db"), publisher: require("./lib/triggerDeployment").publisher,
      sales: () => app.locals.studioSales()
    })
  );
  app.post("/api/admin/studio", async (req, res, next) => {
    try { await ready; router(req, res, next); }
    catch { res.sendStatus(503); }
  });
}
require("./v2/mount")(app);
app.use(express.json({ limit: "2mb" }));

// ---------------------------------------------------------------------------
// API routes
// ---------------------------------------------------------------------------

app.use("/api/auth", authRoutes);
app.use("/api/templates", templatesRoutes);
app.use("/api/orders", ordersRoutes);
app.use("/api/media", mediaRoutes);
app.use("/api/payment", paymentRoutes);
app.use("/api/memory", memoryRoutes);
if(process.env.CHERMO_PARTNERS_ENABLED==='1' && process.env.CHERMO_STUDIO_ENABLED==='1' && process.env.V2_ENABLED==='1'){
  const routes=express.Router()
  const ready=import('./v2/partners.mjs').then(({mountPartners})=>{
    mountPartners(routes,require('./middleware/adminAuth').requireAdmin,'https://www.chermo.in',require('./lib/db'))
    app.locals.partnerRefund=routes.locals.partnerRefund
  })
  routes.locals={}
  app.all('/api/admin/partners',async(req,res,next)=>{
    try{await ready;routes(req,res,next)}catch{res.sendStatus(503)}
  })
}
app.use("/api/admin/coupons", require("./routes/coupons.routes"));
app.use("/api/admin", adminRoutes);
app.use("/api/profile", profileRoutes);

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    time: new Date().toISOString()
  });
});

// ---------------------------------------------------------------------------
// Memory page
// ---------------------------------------------------------------------------

// /memory/:slug is dynamic, so serve the same memory shell.
// The frontend JavaScript then loads the actual memory data.


// ---------------------------------------------------------------------------
// 404
// ---------------------------------------------------------------------------

app.use((_req, res) => {
  res.status(404).send("Not found.");
});

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------

module.exports = app;
if (require.main === module) app.listen(PORT, () => {
  console.log(
    `Momently Stage 1 running on port ${PORT}`
  );
});