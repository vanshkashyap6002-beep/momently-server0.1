import {randomUUID} from 'node:crypto'
import {requireThat as check} from './accounts.mjs'

const norm=s=>String(s||'').trim().toLowerCase()
const validMail=s=>s.length<255&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
const uuid=s=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const cookie=(req,key)=>req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(key+'='))?.slice(key.length+1)
const unavailable='This private code is unavailable for this gift or account.'

export function promotions(db){
 const query=(s,p)=>db.query(s,p)
 async function pass(client,code,slug,buyer,email,lock=false){
  const {rows:[p]}=await client.query('SELECT *,expires<=now() expired FROM private_passes WHERE code=$1'+(lock?' FOR UPDATE':''),[code])
  if(!p)return null
  const {rows:[count]}=await client.query('SELECT count(*) used,count(*) filter(where buyer=$2) mine FROM partner_ledger WHERE pass=$1',[code,buyer])
  return !p.paused&&!p.expired&&(!p.email||p.email===norm(email))&&(!p.templates.length||p.templates.includes(slug))&&count.used<p.maximum&&count.mine<p.per_user
 }
 async function reserve({code,slug,buyer,email,token}){
  const c=await db.pool.connect()
  try{
   await c.query('BEGIN')
   check(await pass(c,code,slug,buyer,email,true),unavailable,409)
   await c.query('INSERT INTO partner_ledger(token,buyer,listing,pass,amount,rate) VALUES($1,$2,$3,$4,0,0)',[token,buyer,slug,code])
   await c.query('COMMIT')
  }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 }
 async function visit(req,res,handle,hosted){
  let visitor=cookie(req,'ch_visitor')
  if(!uuid(visitor))visitor=randomUUID()
  const id=randomUUID()
  const {rows:[row]}=await query(`INSERT INTO partner_visits SELECT $1,handle,$2,now()+days*interval '1 day' FROM partner_profiles
    WHERE handle=$3 AND NOT paused RETURNING expires`,[id,visitor,norm(handle).slice(0,48)])
  if(!row)return
  const suffix='; Path=/; HttpOnly; SameSite=Lax'+(hosted?'; Secure':'')
  res.setHeader('Set-Cookie',['ch_visitor='+visitor+'; Max-Age=7776000'+suffix,'ch_visit='+id+'; Expires='+row.expires.toUTCString()+suffix])
 }
 async function attribute(req,{token,buyer,email,slug,amount,code}){
  const id=cookie(req,'ch_visit'),visitor=cookie(req,'ch_visitor')
  await query(`INSERT INTO partner_ledger(token,buyer,listing,handle,amount,rate,visit)
    SELECT $1,$2,$3,p.handle,$4,p.rate,(SELECT id FROM partner_visits WHERE id=$6 AND visitor=$7 AND handle=p.handle AND expires>now()) FROM partner_profiles p
    WHERE NOT p.paused AND p.handle=coalesce(
     (SELECT handle FROM partner_profiles WHERE coupon=$5 AND NOT paused),
     (SELECT handle FROM partner_visits WHERE id=$6 AND visitor=$7 AND expires>now()))
     AND p.email<>$8 ON CONFLICT DO NOTHING`,[token,buyer,slug,amount,code,uuid(id)?id:null,uuid(visitor)?visitor:null,norm(email)])
 }
 async function settle(o,payment){
  if(o.amount===0){
   const r=await query("UPDATE partner_ledger SET state='free' WHERE token=$1 AND pass=$2 AND amount=0 RETURNING token",[o.token,o.coupon])
   check(r.rowCount,'Free gift needs review. No charge was made.',409)
  }else if(payment){
   await query("UPDATE partner_ledger SET state='pending',payment=$2 WHERE token=$1 AND amount=$3 AND state='reserved'",[o.token,payment,o.amount])
  }
 }
 async function refund(r){
  if(r?.id&&r.payment_id&&Number.isSafeInteger(r.amount)&&r.amount>0)
   await query('INSERT INTO partner_refunds VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[r.id,r.payment_id,r.amount])
 }
 async function summary(){
  const passes=(await query('SELECT * FROM private_passes ORDER BY code')).rows
  const partners=(await query(`SELECT p.*,count(v.id)::int clicks,count(distinct v.visitor)::int visitors,
     count(distinct v.visitor) filter(where exists(select 1 from partner_ledger l where l.visit=v.id and l.state<>'reserved'))::int converted
    FROM partner_profiles p LEFT JOIN partner_visits v USING(handle) GROUP BY p.handle ORDER BY p.name`)).rows
  const entries=(await query(`SELECT token,listing,pass,handle,created,state,amount,rate,updated,
   least(amount,coalesce((SELECT sum(amount) FROM partner_refunds r WHERE r.payment=l.payment),0))::int refunded
   FROM partner_ledger l WHERE pass IS NOT NULL OR state<>'reserved' ORDER BY created DESC`)).rows
  return {passes,partners,entries:entries.map(e=>({...e,commission:Math.round((e.amount-e.refunded)*e.rate/100)}))}
 }
 async function manage(b){
  const handle=norm(b.handle),email=norm(b.email),code=norm(b.code).toUpperCase()
  const integer=(v,max)=>{check(Number.isInteger(v)&&v>0&&v<=max,'Check the limits.');return v}
  if(b.action==='pass'){
   check(/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)&&(!email||validMail(email)),'Check code or email.')
   check(Array.isArray(b.templates)&&b.templates.every(t=>typeof t==='string')&&(await query('SELECT slug FROM templates WHERE slug=ANY($1::text[])',[b.templates])).rowCount===b.templates.length,'Check selected designs.')
   check(!b.expires||Date.parse(b.expires)>Date.now(),'Choose a future expiry.')
   check(!(await query('SELECT 1 FROM coupon_campaigns WHERE code=$1',[code])).rowCount,'Code already used by an existing coupon.')
   await query('INSERT INTO private_passes(code,maximum,per_user,email,templates,expires) VALUES($1,$2,$3,$4,$5,$6)',[code,integer(b.maximum,100000),integer(b.per,b.maximum),email||null,b.templates,b.expires||null])
  }else if(b.action==='partner'){
   check(/^[a-z0-9][a-z0-9_-]{1,39}$/.test(handle)&&validMail(email)&&typeof b.name==='string'&&b.name.trim()&&b.name.length<=80,'Check partner name, email and link.')
   if(code)check((await query('SELECT 1 FROM coupon_campaigns WHERE code=$1 AND NOT archived AND NOT auto_apply',[code])).rowCount,'Choose an existing manual discount code.')
   await query('INSERT INTO partner_profiles(handle,name,email,rate,days,coupon) VALUES($1,$2,$3,$4,$5,$6)',[handle,b.name.trim(),email,integer(b.rate,100),integer(b.days,90),code||null])
  }else if(b.action==='pause'){
   check(typeof b.paused==='boolean','Check status.')
   if(handle)await query('UPDATE partner_profiles SET paused=$2 WHERE handle=$1',[handle,b.paused])
   else await query('UPDATE private_passes SET paused=$2 WHERE code=$1',[code,b.paused])
  }else{
   check(['approved','paid'].includes(b.action)&&uuid(b.token),'Invalid action.')
   const r=await query(`UPDATE partner_ledger SET state=$2,updated=now() WHERE token=$1 AND state=$3 AND
    amount-coalesce((SELECT sum(amount) FROM partner_refunds WHERE payment=partner_ledger.payment),0)=$4::int AND $4::int>0`,[b.token,b.action,b.action==='paid'?'approved':'pending',b.net])
   check(r.rowCount,'Amount or status changed. Refresh before continuing.',409)
  }
 }
 return {pass:(...args)=>pass(db,...args),reserve,visit,attribute,settle,refund,summary,manage}
}

export function mountPartners(app,auth,origin,db){
 const service=promotions(db)
 app.locals.partnerRefund=service.refund
 app.all('/api/admin/partners',auth,async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store')
  try{
   if(req.method!=='GET'){
    check(req.method==='POST'&&req.headers.origin===origin&&req.is('application/json'),'Invalid request.',403)
    await service.manage(req.body)
   }
   res.json(await service.summary())
  }catch(e){res.status(e.status||409).json({error:e.status?e.message:e.code==='23505'?'Already in use.':'Could not load or save changes.'})}
 })
}
