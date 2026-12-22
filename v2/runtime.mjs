import {promotions} from './partners.mjs'
import {imported,design,validate,recipient} from './studio/index.mjs'
import {resolveListing} from './studio/management.mjs'
import {storage} from './studio/index.mjs'
import {giftPath,recipientFor} from './hosting.mjs'
import {accounts,requireThat as check} from './accounts.mjs'
import {draftStore,sampleFiles} from './drafts.mjs'
import {randomUUID} from 'node:crypto'
import {cloudOrders,captured,verifyReceipt,lockerTrial} from './orders.mjs'
import {existsSync,statSync,createReadStream} from 'node:fs'
import {resolve,extname,sep} from 'node:path'
import {cloudSessions,mediaStore} from './supabase.mjs'
import pricing from '../lib/couponPricing.js'
import {shell} from './shell.mjs'
import {fileURLToPath} from 'node:url'
import {validGift,renderGift,slugPattern,templates} from './gift.mjs'

export async function createLocker({cloud,db,env,location,gateway,catalogue=[],neon,studio=false,studioStorage}){
const {real,id,secret}=gateway
const {hosted,host,port,origin}=location
const partners=neon&&env.CHERMO_PARTNERS_ENABLED==='1'?promotions(neon):null
const trial=lockerTrial(env.V2_LOCKER_TRIAL,hosted,real)
const bucket=cloud?.bucket
const sessions=cloud?cloudSessions(cloud.authClient,port,hosted):null
const root=hosted?fileURLToPath(new URL('./public',import.meta.url)):resolve('dist')

const orders=cloud?cloudOrders(cloud.client,bucket,!!id,real,cloud.notifyPublished,partners):null
const purchase=orders?async draft=>{
  const order=await orders.purchase(draft)
  if(order?.live&&order.paid)order.sharePath=giftPath(order,hosted)
  return order
}:(draft=>db.prepare('SELECT * FROM purchases WHERE draft=?').get(draft))
const samples=bucket?sampleFiles(root):null
const drafts=cloud?draftStore(cloud.client,bucket,purchase,samples):null
async function custom(slug,active){
  if(!studio||!imported(slug))return null
  if(active){
    const enabled=neon?(await neon.query('SELECT id FROM templates WHERE slug=$1 AND is_enabled=1',[slug])).rows.length:
      catalogue.some(t=>t.slug===slug&&t.isEnabled)
    check(enabled,'This design is unavailable.',404)
  }
  const t=await design(slug,studioStorage)
  return {t,validate:g=>validate(g,t)}
}
const resolver=studio&&neon?slug=>resolveListing(neon,slug):null
const account=accounts(db,port,bucket?mediaStore(bucket,samples):null,drafts,custom,resolver)
if(drafts&&db){
  await drafts.importLegacy(db.prepare('SELECT * FROM drafts').all())
  await purchase('00000000-0000-0000-0000-000000000000')
  if(id){
    await razor('orders?count=1')
    console.log(real?'Razorpay LIVE verified. Real charges enabled.':'Razorpay test credentials verified.')
  }
}

async function quote(code,buyer,draft,email){
  const saved=draft?JSON.parse((await account.mine(buyer,draft)).body):{}
  const slug=saved.listing??saved.template??'the-locker'
  if(!resolver&&imported(slug))check(await custom(slug,true),'Design unavailable.',409)
  if(neon){
    const q=await catalogueQuote(neon,code,slug,studio)
    if(partners&&code&&draft&&email&&q.message){
      const key=String(code).trim().toUpperCase()
      if(await partners.pass(key,slug,buyer,email))
        return {original:q.original,code:key,payable:0,free:true,coupons:true,real}
    }
    return q
  }
  const locker=catalogue.find(t=>t.slug===slug)
  check(locker,'Template unavailable.',409)
  if(real){
    if(trial(buyer,draft)){
      check(!code,'Coupons cannot be combined with a private test.')
      return {real:true,trial:true,original:100,payable:100}
    }
    const amount=Math.round(locker.price*100)
    check(Number.isSafeInteger(amount)&&amount>0,'Live price unavailable.',503)
    return {real:true,original:amount,payable:amount,trialBlocked:!!env.V2_LOCKER_TRIAL,
      message:code?'Demo coupons are disabled for live payments.':''}
  }
  // Isolated fixtures feed the same best-offer calculation as the original backend.
  const offers=[{id:1,code:'AUTO10',percent:10,auto_apply:true},{id:2,code:'CHERMO20',percent:20,auto_apply:false}]
  return pricing.quoteOrder({query:async()=>({rows:offers.filter(o=>o.auto_apply||o.code===code).sort((a,b)=>b.percent-a.percent)})},
    {amount:locker.price,template_id:locker.slug},code||null)
}
async function razor(path,body){
  const response=await fetch('https://api.razorpay.com/v1/'+path,{method:body?'POST':'GET',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Basic '+Buffer.from(id+':'+secret).toString('base64'),'Content-Type':'application/json'},body:JSON.stringify(body)})
  check(response.ok,'Razorpay request failed (HTTP '+response.status+'). Check credentials or retry.',502)
  return response.json()
}
async function read(req){
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    check(size<=26*1024*1024,'Choose smaller files (19 MB combined).',413)
    chunks.push(chunk)
  }
  try{return JSON.parse(Buffer.concat(chunks).toString())}catch{check(false,'Invalid request')}
}
const creating=new Set()
const attempts=new Map()
function limit(key,max){
  const now=Date.now()
  let entry=attempts.get(key)
  if(!entry||entry.until<=now){
    entry={count:0,until:now+600000}
    attempts.set(key,entry)
  }
  check(++entry.count<=max,'Too many attempts. Please wait a few minutes.',429)
}
setInterval(()=>{for(const [k,v] of attempts)if(v.until<=Date.now())attempts.delete(k)},600000).unref()
async function checkout(buyer,input,req,email){
  check(!real||input.confirmLive===true,'Reload and confirm the live checkout.',409)
  const row=await account.open(buyer,input.id)
  const order=await purchase(row.id)
  if(order){
    if(!order.live)return recover(order)
    if(!input.update||order.rev===input.rev)return {link:giftPath(order,hosted)}
    check(!creating.has(row.id),'Publishing in progress.',409)
  }
  const gift=JSON.parse(row.body)
  const bundle=await custom(gift.template,!order&&!resolver)
  if(bundle)row.body=JSON.stringify({...gift,design:bundle.t})
  check(input.rev===row.rev&&(bundle?validate(gift,bundle.t,true):validGift(gift)),'Preview your latest saved changes first.',409)
  check(slugPattern.test(gift.slug),'Choose a valid link.')
  if(order){
    check(order.slug===gift.slug,'Your published link stays the same.')
    creating.add(row.id)
    try{return await publish({...order,snapshot:row.body,rev:row.rev})}
    finally{creating.delete(row.id)}
  }
  const q=await quote(input.code,buyer,row.id,email)
  if(hosted)check(env.RAZORPAY_WEBHOOK_SECRET?.trim(),'Checkout is temporarily unavailable. Your draft is saved.',503)
  check(!env.V2_LOCKER_TRIAL||q.trial,'Private test expired or wrong account or draft. No new order created.',409)
  check(!q.message&&input.amount===q.payable,'Refresh your offer before continuing.',409)
  check(!db?.prepare('SELECT 1 FROM gifts WHERE slug=?').get(gift.slug),'Link already taken.',409)
  const token=randomUUID()
  const context={token,slug:gift.listing??gift.template??'the-locker',buyer,email,amount:q.payable,code:q.code}
  if(q.free){
    await partners.reserve(context)
    let free
    try{
      if(orders)free=await orders.reserve({draft:row.id,token,slug:gift.slug,snapshot:row.body,rev:row.rev,amount:0,coupon:q.code})
      else{
        db.prepare('INSERT INTO purchases(draft,token,slug,snapshot,rev,amount) VALUES (?,?,?,?,?,0)').run(row.id,token,gift.slug,row.body,row.rev)
        free={...purchase(row.id),coupon:q.code}
      }
    }catch(e){
      // Only release on a definitive rejected insert, never after a network timeout.
      if(!orders||e.status===409||e.status===503&&e.message.startsWith('Gift snapshot'))await neon.query("DELETE FROM partner_ledger WHERE token=$1 AND state='reserved'",[token])
      throw e
    }
    return recover(free)
  }
  if(partners&&(q.code||req.headers.cookie?.includes('ch_visit=')))await partners.attribute(req,context).catch(()=>console.warn('Partner attribution unavailable'))
  if(orders){
    const reserved=await orders.reserve({draft:row.id,token,slug:gift.slug,snapshot:row.body,rev:row.rev,amount:q.payable,coupon:q.code||null})
    return paymentInfo(id?await prepareGateway(reserved):reserved)
  }
  const added=db.prepare('INSERT OR IGNORE INTO purchases(draft,token,slug,snapshot,rev,amount) VALUES (?,?,?,?,?,?)')
    .run(row.id,token,gift.slug,row.body,row.rev,q.payable)
  check(added.changes,'Link reserved. Check My Gifts or choose another.',409)
  if(id){
    try{
      const remote=await razor('orders',{amount:q.payable,currency:'INR',receipt:token})
      check(remote.amount===q.payable&&remote.id,'Invalid payment order.',502)
      db.prepare('UPDATE purchases SET gateway=? WHERE token=?').run(remote.id,token)
    }catch(e){db.prepare('DELETE FROM purchases WHERE token=?').run(token);throw e}
  }
  return paymentInfo(purchase(row.id))
}
async function prepareGateway(order){
  if(env.V2_LOCKER_TRIAL)check(order.amount===100,'This test accepts only a locked INR 1 order.',409)
  if(order.gateway)return order
  check(!creating.has(order.draft),'Preparing checkout. Retry shortly.',409)
  creating.add(order.draft)
  try{
    const latest=await purchase(order.draft)
    if(latest.gateway)return latest
    const remote=await razor('orders',{amount:order.amount,currency:'INR',receipt:order.token,notes:{source:hosted?'chermo_v2':'chermo_v2_local'}})
    check(remote.amount===order.amount&&remote.currency==='INR'&&/^order_[A-Za-z0-9]+$/.test(remote.id),'Invalid payment order.',502)
    return await orders.attach(order,remote.id)
  }finally{creating.delete(order.draft)}
}
function paymentInfo(order){
  if(env.V2_LOCKER_TRIAL)check(order.amount===100,'This test accepts only a locked INR 1 order.',409)
  return {orderId:order.gateway,key:id,amount:order.amount,rev:order.rev}
}
async function publish(order){
  check(order.paid,'Payment pending.',409)
  if(orders){await orders.publish(order);return {link:giftPath(order,hosted)}}
  const object='published/'+order.token+'-'+order.rev+'.json'
  if(bucket){
    const {error}=await bucket.upload(object,Buffer.from(order.snapshot),{contentType:'application/json',upsert:true})
    check(!error,'Payment received. Retry publishing from My Gifts without paying again.',503)
  }
  db.prepare('UPDATE purchases SET live=1,object=?,snapshot=?,rev=? WHERE token=? AND rev<=?')
    .run(object,order.snapshot,order.rev,order.token,order.rev)
  return {link:giftPath(order,hosted)}
}
async function recover(order,receipt){
  if(order.live)return {link:giftPath(order,hosted)}
  if(order.amount===0){
    check(partners,'Free publishing is unavailable. No payment required.',503)
    await partners.settle(order)
    if(db&&!orders)db.prepare('UPDATE purchases SET paid=1 WHERE token=?').run(order.token)
    return publish({...order,paid:true})
  }
  if(!order.paid){
    let paymentId
    if(id){
      if(orders&&!order.gateway&&!receipt)return paymentInfo(await prepareGateway(order))
      check(order.gateway,'Preparing checkout. Retry shortly.',409)
      if(receipt){
        paymentId=verifyReceipt(order,receipt,secret)
        const payment=await razor('payments/'+paymentId)
        check(payment.id===paymentId&&captured(order,payment),'Awaiting confirmation. Check status without paying again.',409)
      }else{
        const result=await razor('orders/'+order.gateway+'/payments')
        check(Array.isArray(result.items),'Could not verify payment.',502)
        paymentId=result.items.find(p=>captured(order,p))?.id
        if(!paymentId){
          check(result.items.every(p=>p.status==='failed'),'Checking payment. Retry status shortly.',409)
          return paymentInfo(order)
        }
      }
    }else if(!receipt)return paymentInfo(order)
    else check(receipt.simulate===true,'Confirm the simulated payment.')
    if(orders)await orders.record(order,paymentId)
    else db.prepare('UPDATE purchases SET paid=1 WHERE token=?').run(order.token)
  }
  if(partners&&!orders)await partners.settle(order,'sim_'+order.token)
  return publish({...order,paid:1})
}
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.mp4':'video/mp4','.woff2':'font/woff2','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'}
async function handle(req,res){
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(hosted)res.setHeader('X-Frame-Options','DENY')
  function json(v){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(v))}
  try{
    if(!hosted)check(req.headers.host===host,'Invalid host',403)
    const u=new URL(req.url,origin)
    const p=u.pathname.replace(/^\/api\/v2\//,'/api/')
    if(cloud?.google&&req.method==='GET'&&p==='/api/google/callback'){
      const target=await sessions.finishGoogle(req,res,u.searchParams.get('code')).catch(()=>'/my-gifts?signin=retry')
      res.writeHead(303,{Location:target})
      return res.end()
    }
    if(hosted)check(p.startsWith('/api/')||p.startsWith('/m/'),'Unknown Locker route.',404)
    if(studio&&req.method==='GET'&&/^\/api\/studio-cover\/[a-f0-9-]{36}\.jpg$/.test(p)){
      const store=await (studioStorage||storage)()
      const image=await store.get('covers/'+p.split('/').pop()).catch(()=>null)
      check(image,'Cover not found.',404)
      res.setHeader('Content-Type','image/jpeg')
      return res.end(image)
    }
    if(resolver&&p==='/api/edition'&&req.method==='GET'){
      return json({key:await resolver(u.searchParams.get('slug'))})
    }
    if(studio&&p==='/api/design'&&req.method==='GET'){
      const listing=u.searchParams.get('slug')
      const key=resolver?await resolver(listing):listing
      const item=await custom(key,!resolver)
      check(item,'Unknown design.',404)
      return json({...item.t,designKey:key})
    }
    const protectedRoute=['/api/link','/api/auth/me','/api/save','/api/draft','/api/drafts','/api/finish','/api/status','/api/order','/api/quote'].includes(p)
    const identity=sessions&&protectedRoute?await sessions.identity(req):null
    const buyer=sessions?identity?.owner:account.user(req)
    if(req.method==='POST'){
      check(req.headers.origin===origin&&req.headers['content-type']==='application/json','Invalid checkout origin',403)
      const login=cloud&&(p==='/api/login'||p==='/api/signup')
      if(login&&!hosted)limit('auth:'+req.socket.remoteAddress,15)
      if(buyer&&p==='/api/order')limit('order:'+buyer,8)
      if(buyer&&p==='/api/status')limit('status:'+buyer,30)
      const input=await read(req)
      check(input&&typeof input==='object'&&!Array.isArray(input),'Invalid request.')
      if(partners&&p==='/api/visit'){
        limit('visit:'+req.socket.remoteAddress,120)
        await partners.visit(req,res,input.ref,hosted)
        return json({ok:true})
      }
      if(cloud?.google&&p==='/api/google')return json(await sessions.beginGoogle(res,origin,input.next))
      if(cloud&&p==='/api/recovery'){
        limit('recover:'+String(input.email||'').trim().toLowerCase().slice(0,254),3)
        return json(await sessions.requestReset(res,origin,input.email))
      }
      if(cloud&&p==='/api/reset')return json(await sessions.reset(req,input))
      if(login)limit('email:'+String(input?.email||'').trim().toLowerCase().slice(0,254),10)
      if(['/api/login','/api/signup','/api/auth/logout'].includes(p))return json(await (sessions||account).auth(req,res,p.split('/').pop(),input))
      check(buyer,'Sign in again to continue.',401)
      if(p==='/api/link'){
        check(orders,'Use cloud storage to customize a link.',409)
        limit('link:'+buyer,20)
        const draft=(await account.mine(buyer,input.id)).id
        return json(await orders.customLink(draft,input,hosted))
      }
      if(p==='/api/save')return json(await account.save(buyer,input))
      if(p==='/api/quote'){
        limit('quote:'+buyer,30)
        return json({...await quote(input.code,buyer,input.id,identity?.email||buyer),cloud:!!bucket,razor:!!id})
      }
      if(p==='/api/order')return json(await checkout(buyer,input,req,identity?.email||buyer))
      if(p==='/api/finish'||p==='/api/status'){
        const order=await purchase((await account.mine(buyer,input.id)).id)
        check(order,'Checkout missing.',404)
        return json(await recover(order,p==='/api/finish'?input:undefined))
      }
    }
    check(req.method==='GET'||req.method==='HEAD','Unsupported method',405)
    if(!hosted&&p==='/api/templates')return json({templates:catalogue})
    if(p==='/api/auth/me')return json({email:identity?.email||buyer||null,cloud:!!cloud,google:!!cloud?.google})
    if(p==='/api/drafts'||p==='/api/draft'){
      check(buyer,'Please sign in.',401)
      if(p==='/api/drafts')return json(await account.list(buyer))
      const row=await account.open(buyer,u.searchParams.get('id')),o=await purchase(row.id)
      const gift=JSON.parse(row.body)
      return json({id:row.id,rev:row.rev,gift,owner:buyer,
        ...(studio&&imported(gift.template)?{design:(await custom(gift.template,false)).t}:{}),
        order:o?{live:o.live,paid:o.paid,slug:o.slug,sharePath:o.sharePath,rev:o.rev,amount:o.amount,razor:!!id,real}:null})
    }
    if(p==='/api/quote'&&neon){check(buyer,'Please sign in.',401);limit('quote:'+buyer,30)}
    if(p==='/api/quote')return json({postQuote:true,...await quote(u.searchParams.get('code'),buyer,u.searchParams.get('id')),cloud:!!bucket,razor:!!id})
    if(p.startsWith('/m/')){
      const row=orders?await recipientFor(p,orders,hosted):db.prepare('SELECT object,snapshot AS body FROM purchases WHERE slug=? AND live=1').get(p.slice(3))
        ||db.prepare('SELECT token,body FROM gifts WHERE slug=? AND published=1').get(p.slice(3))
      check(row,'Gift not found',404)
      if(hosted)res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
      let body=row.body
      if(bucket){
        const {data,error}=await bucket.download(row.object||row.token+'.json')
        check(!error,'Gift temporarily unavailable.',503)
        body=await data.text()
      }
      res.setHeader('Content-Type',types['.html'])
      const gift=JSON.parse(body)
      if(imported(gift.template)&&gift.design)return recipient(res,gift)
      return res.end(renderGift(shell,gift))
    }
    check(!hosted,'Unknown Locker route.',404)
    if(p==='/templates/the-locker'||p==='/create-memory'&&u.searchParams.get('template')==='the-locker'){
      res.writeHead(302,{Location:'/studio'});return res.end()
    }
    check(/^\/[a-zA-Z0-9._/-]*$/.test(p)&&!p.includes('..'),'Invalid URL')
    let file=['/my-gifts','/login','/signup','/profile','/edit','/share'].includes(p)?resolve(root,'studio.html'):resolve(root,'.'+p)
    check(file.startsWith(root+sep)||file===root,'Invalid path')
    if(existsSync(file)&&statSync(file).isDirectory()&&existsSync(resolve(file,'index.html')))file=resolve(file,'index.html')
    else if(!extname(file))file+='.html'
    if(!existsSync(file)){
      res.writeHead(404,{'Content-Type':types['.html']})
      return res.end('<p>This page is outside the V2 demo. <a href="/">Home</a> · <a href="/studio">Try The Locker</a></p>')
    }
    res.setHeader('Content-Type',types[extname(file)]||'text/plain')
    createReadStream(file).on('error',()=>res.destroy()).pipe(res)
  }catch(e){
    res.statusCode=e.status||500
    json({error:e.status?e.message:'Unable to complete that request. Please retry.'})
  }
}
async function studioSales(){
 const totals=Object.create(null)
 for(let start=0;;start+=500){
  const {data,error}=await cloud.client.from('chermo_v2_orders')
   .select('amount,chermo_v2_payments!inner(token),chermo_v2_drafts!inner(listing:body->>listing,template:body->>template)')
   .eq('mode','razorpay_live').order('token').range(start,start+499)
  if(error)throw Error('Sales unavailable')
  for(const order of data){
   const gift=order.chermo_v2_drafts
   const s=totals[gift.listing||gift.template||'the-locker']??={paid:0,gross:0}
   s.paid++;s.gross+=Number(order.amount)
  }
  if(data.length<500)return totals
 }
}
return {handle,studioSales,onCaptured:payment=>completePayment(orders,payment),recentOrders:()=>orders.recent()}
}

export async function catalogueQuote(neon,code,slug='the-locker',studio=false){
  check(Object.hasOwn(templates,slug)||studio&&typeof slug==='string'&&slugPattern.test(slug),'Unknown template.',409)
  const {rows:[template]}=await neon.query("SELECT id,price FROM templates WHERE slug=$1 AND is_enabled=1",[slug])
  check(template&&Number.isSafeInteger(Number(template.price))&&Number(template.price)>=1,'This template is currently unavailable.',409)
  const coupon=String(code||'').trim().toUpperCase()
  check(coupon.length<=64,'Invalid coupon.')
  const q=await pricing.quoteOrder(neon,{amount:template.price,template_id:template.id},coupon||null)
  return {...q,real:true,coupons:true}
}

export async function completePayment(orders,payment){
  const order=await orders.forGateway(payment.order_id)
  if(!order||order.live)return
  check(captured(order,payment),'Payment mismatch.',409)
  if(!order.paid)await orders.record(order,payment.id)
  await orders.publish({...order,paid:true})
}
