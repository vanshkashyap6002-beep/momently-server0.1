const express = require("express");
const { randomUUID } = require("node:crypto");
const db = require("../lib/db");
const { requireAdmin } = require("../middleware/adminAuth");
const router = express.Router();
router.use(requireAdmin);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function campaign(body) {
  const code = String(body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) fail(400, "Use 3-32 letters, digits, underscores or hyphens for the code.");
  if (!Number.isInteger(body.percent) || body.percent < 1 || body.percent > 99) fail(400, "Choose a discount from 1 to 99 percent.");
  const time = value => typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
  if (!(time(body.endsAt) > time(body.startsAt))) fail(400, "Choose a valid start and a later end time.");
  if (!Array.isArray(body.templates) || !body.templates.length || body.templates.some(id => typeof id !== "string" || !id)) fail(400, "Choose at least one template.");
  return { code, ids: [...new Set(body.templates)] };
}

router.get("/", async (_req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT c.*, ARRAY(SELECT template_id FROM coupon_templates WHERE coupon_id=c.id ORDER BY template_id) AS templates,
             EXISTS(SELECT 1 FROM coupon_redemptions WHERE coupon_id=c.id) AS used
      FROM coupon_campaigns c ORDER BY archived, starts_at DESC, code`);
    res.json({ campaigns: rows });
  } catch (err) { next(err); }
});

async function save(req, res, next) {
  let client;
  try {
    const body = req.body || {};
    const id = req.params.id || randomUUID();
    client = await db.pool.connect();
    await client.query("BEGIN");
    if (req.params.id) {
      const { rows: [old] } = await client.query("SELECT * FROM coupon_campaigns WHERE id=$1 FOR UPDATE", [id]);
      if (!old) fail(404, "Coupon no longer exists.");
      if (old.revision !== body.revision || old.archived) fail(409, "Coupon changed. Reload before editing.");
    }
    if (req.method === "DELETE") {
      await client.query("DELETE FROM coupon_campaigns WHERE id=$1", [id]);
    } else if (req.method === "PATCH") {
      const commands = {
        pause: "paused=true", resume: "paused=false", archive: "archived=true"
      };
      if (!Object.hasOwn(commands, body.action)) fail(400, "Unknown coupon action.");
      await client.query(`UPDATE coupon_campaigns SET ${commands[body.action]}, revision=revision+1 WHERE id=$1`, [id]);
    } else {
      const { code, ids } = campaign(body);
      if (process.env.CHERMO_PARTNERS_ENABLED === '1' && (await client.query('SELECT 1 FROM private_passes WHERE code=$1',[code])).rowCount)
        fail(409, 'This code is already used by a private gift.');
      const args = [id, code, body.percent, body.startsAt, body.endsAt, body.autoApply === true];
      if (req.params.id) {
        await client.query("UPDATE coupon_campaigns SET code=$2,percent=$3,starts_at=$4,ends_at=$5,auto_apply=$6,revision=revision+1 WHERE id=$1", args);
        await client.query("DELETE FROM coupon_templates WHERE coupon_id=$1", [id]);
      } else {
        await client.query("INSERT INTO coupon_campaigns(id,code,percent,starts_at,ends_at,auto_apply) VALUES($1,$2,$3,$4,$5,$6)", args);
      }
      await client.query("INSERT INTO coupon_templates(coupon_id,template_id) SELECT $1,unnest($2::text[])", [id, ids]);
    }
    await client.query("COMMIT");
    res.status(req.method === "POST" ? 201 : 200).json({ id });
  } catch (err) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") return res.status(409).json({error:"This coupon code already exists."});
    if (err.code === "23503" || err.code === "23001") {
      return res.status(409).json({error:req.method === "DELETE" ? "This coupon has order history. Archive it instead." : "A selected template no longer exists."});
    }
    if (err.code === "22P02") return res.status(400).json({error:"Invalid coupon ID."});
    if (err.status) return res.status(err.status).json({error:err.message});
    next(err);
  } finally { if (client) client.release(); }
}
router.post("/", save);
router.put("/:id", save);
router.patch("/:id", save);
router.delete("/:id", save);
router.use((err, _req, res, _next) => {
  console.error("Coupon management failed", err.code || err.name);
  res.status(500).json({ error: "Coupon management is unavailable." });
});
module.exports = router;
