const test=require('node:test')
const assert=require('node:assert/strict')

test('First paid publication notifies the verified owner once, including webhook races',async()=>{
  const {cloudOrders}=await import('../v2/orders.mjs')
  const {ownerNotification}=await import('../v2/owner-email.mjs')
  const user={id:'owner',email:'buyer@example.test',email_confirmed_at:'2026-01-01'}
  const row={mode:'razorpay_live',token:'private',draft:'one',slug:'for-you',rev:1,live:false,
    chermo_v2_payments:{token:'private'}}
  const messages=[]
  const client={
    auth:{admin:{getUserById:async id=>({data:{user}})}},
    from(table){
      const target=table==='chermo_v2_drafts'?{id:'one',owner:user.id}:row
      let match=true,patch
      return {update(fields){patch=fields;return this},select(){return this},
        eq(k,v){match&&=target[k]===v;return this},lte(k,v){match&&=target[k]<=v;return this},
        maybeSingle(){return {data:match?Object.assign(target,patch):null}}}
    }
  }
  const notify=ownerNotification(client,async m=>{messages.push(m);return {status:'accepted_by_brevo'}})
  const orders=cloudOrders(client,null,true,true,notify)
  const order={...row,paid:true,email:'ignored@example.test'}
  await Promise.all([orders.publish(order),orders.publish(order)])
  await orders.publish({...order,live:true,rev:2})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(messages.length,1)
  assert.equal(messages[0].to,user.email)
  assert.match(messages[0].memoryUrl,/^https:\/\/www\.chermo\.in\/m\/for-you\/[\w-]{22}$/)
  user.email_confirmed_at=null
  await assert.rejects(notify(order),/unconfirmed/)
  assert.equal(messages.length,1)
})
