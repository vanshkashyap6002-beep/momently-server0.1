import {requireThat as check} from './accounts.mjs'
import {giftPath} from './hosting.mjs'
import {slugPattern} from './gift.mjs'
import {createHash,createHmac,timingSafeEqual} from 'node:crypto'

// One private localhost checkout. Supabase enforces a single live order per draft.
export function lockerTrial(binding,hosted,real,start=Date.now()){
  if(!binding)return ()=>false
  check(!hosted&&real&&/^[a-f0-9]{64}$/.test(binding),'Private checkout requires local live mode.')
  return (owner,draft,now=Date.now())=>Boolean(owner&&draft&&now<start+3600000&&
    createHash('sha256').update(owner+':'+draft).digest('hex')===binding)
}

export function verifyReceipt(order,receipt,secret){
  const {razorpay_payment_id:pid,razorpay_signature:sig}=receipt
  check(receipt.razorpay_order_id===order.gateway&&/^pay_[a-zA-Z0-9]+$/.test(pid)&&
    typeof sig==='string'&&/^[a-f0-9]{64}$/.test(sig),'Payment unverified.',403)
  const digest=createHmac('sha256',secret).update(order.gateway+'|'+pid).digest()
  check(timingSafeEqual(digest,Buffer.from(sig,'hex')),'Invalid signature.',403)
  return pid
}
export function captured(order,p){
  return /^pay_[a-zA-Z0-9]+$/.test(p.id)&&p.order_id===order.gateway&&p.amount===order.amount&&
    p.currency==='INR'&&p.status==='captured'&&p.captured===true
}

export function gatewayConfig(env){
  const real=env.CHERMO_V2_LIVE==='enabled'
  const id=real?env.V2_RAZORPAY_LIVE_ID:env.RAZORPAY_TEST_ID
  const secret=real?env.V2_RAZORPAY_LIVE_SECRET:env.RAZORPAY_TEST_SECRET
  if(real){
    check(env.CHERMO_V2_MODE==='supabase'&&/^rzp_live_[A-Za-z0-9]+$/.test(id)&&secret,'Live mode requires Supabase and matching V2 live credentials.')
  }else check(!!id===!!secret&&(!id||/^rzp_test_[A-Za-z0-9]+$/.test(id))&&
    (env.V2_REQUIRE_RAZORPAY!=='1'||id),'Use the matching V2 test credentials.')
  return {real,id,secret}
}

export function cloudOrders(client,bucket,test,real=false,notifyPublished,partners){
  const mode=real?'razorpay_live':test?'razorpay_test':'simulation'
  const table=()=>client.from('chermo_v2_orders')
  const payments=()=>client.from('chermo_v2_payments')
  function read({data,error}){
    check(error?.code!=='23505','Checkout already reserved. Open My Gifts to resume.',409)
    check(!error,'Order storage unavailable. Check payment status before retrying.',503)
    return data
  }
  async function find(column,value){
    const row=read(await table().select('*,chermo_v2_payments(token)').eq('mode',mode).eq(column,value).maybeSingle())
    if(!row)return null
    const {chermo_v2_payments:payment,...order}=row
    return {...order,paid:order.amount===0&&order.live?true:Array.isArray(payment)?payment.length>0:!!payment}
  }
  async function snapshot(token,rev,body){
    const object='published/'+token+'-'+rev+'.json'
    const {error}=await bucket.upload(object,Buffer.from(body),{contentType:'application/json',upsert:false})
    if(error){
      // An interrupted publish may already have uploaded this exact revision.
      const prior=await bucket.download(object)
      check(!prior.error&&await prior.data.text()===body,'Gift snapshot unavailable. Retry from My Gifts.',503)
    }
    return object
  }
  async function reserve({draft,token,slug,snapshot:body,rev,amount,coupon}){
    const object=await snapshot(token,rev,body)
    const {error}=await table().insert({draft,token,slug,rev,amount,coupon,mode,object,gateway:test?null:'sim_'+token})
    if(error?.code==='23505')await bucket.remove([object])
    read({error})
    return find('draft',draft)
  }
  async function attach(order,gateway){
    read(await table().update({gateway}).eq('mode',mode).eq('token',order.token).is('gateway',null))
    const current=await find('draft',order.draft)
    check(current?.gateway,'Order setup pending. Retry from My Gifts.',503)
    return current
  }
  async function record(order,paymentId){
    const payment_id=mode==='simulation'?'sim_'+order.token:paymentId
    const {token,gateway,amount}=order
    const {error}=await payments().insert({token,gateway,amount,mode,payment_id})
    if(error?.code==='23505'){
      const prior=read(await payments().select('payment_id').eq('token',token).maybeSingle())
      check(prior?.payment_id===payment_id,'Payment needs review. Do not pay again.',409)
    }else read({error})
    if(partners)await partners.settle(order,payment_id).catch(()=>console.warn('Referral needs reconciliation'))
  }
  async function publish(order){
    check(order.paid,'Payment pending.',409)
    const object=order.snapshot?await snapshot(order.token,order.rev,order.snapshot):order.object
    // Only one of the webhook and browser can change live from false to true.
    const first=real&&notifyPublished&&!order.live
    const update=table().update({object,live:true,rev:order.rev}).eq('mode',mode)
      .eq('token',order.token).lte('rev',order.rev)
    if(first)update.eq('live',false)
    const saved=read(await update.select('slug').maybeSingle())
    if(first&&!saved){
      const current=await find('token',order.token)
      check(current?.live&&current.paid,'Publication pending. Refresh My Gifts.',409)
      return {link:'/m/'+current.slug}
    }
    check(saved,'A newer version is already live.',409)
    if(first)Promise.resolve().then(()=>notifyPublished(order))
      .catch(()=>console.warn('Gift published. Owner email delivery could not be confirmed.'))
    return {link:'/m/'+saved.slug}
  }
  async function recent(){
    const rows=read(await table().select('created_at,gateway,amount,coupon,live,chermo_v2_payments(verified_at)')
      .eq('mode',mode).order('created_at',{ascending:false}).limit(50))
    return rows.map(({chermo_v2_payments:payment,...order})=>({
      ...order,paid:Array.isArray(payment)?payment.length>0:!!payment
    }))
  }
  async function customLink(draft,{alias,checkOnly=false},hosted){
    check(hosted,'Custom links are available on the published site.',409)
    check(typeof alias==='string'&&alias.length<=52&&slugPattern.test(alias)&&typeof checkOnly==='boolean',
      'Use lowercase letters, numbers and single hyphens.')
    const order=await find('draft',draft)
    if(!checkOnly)check(order?.live&&order.paid,'Publish your gift first.',409)
    if(order)check('share_alias' in order,'Custom links are temporarily unavailable.',503)
    const used=await find('share_alias',alias)
    const original=await find('slug',alias)
    const available=[used,original].every(row=>!row||row.token===order?.token)
    if(checkOnly)return {available}
    check(available,'That name is taken. Try another.',409)
    const {error,data}=await table().update({share_alias:alias===order.slug?null:alias})
      .eq('mode',mode).eq('token',order.token).eq('live',true)
      .select('slug,share_alias,token').maybeSingle()
    check(error?.code!=='23505','That name is taken. Try another.',409)
    check(!error&&data,'Could not update your link. Please retry.',503)
    return {link:giftPath(data,true)}
  }
  async function published(column,name){
    const row=await find(column,name)
    return row?.live&&row.paid?row:null
  }
  return {recent,customLink,purchase:draft=>find('draft',draft),forGateway:id=>find('gateway',id),
    recipient:slug=>published('slug',slug),recipientAlias:alias=>published('share_alias',alias),
    reserve,attach,record,publish}
}
