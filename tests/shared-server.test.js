const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { once } = require('node:events');

// Never load local credentials, connect to Neon or send a request to Razorpay.
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, loaded:true, exports };
}
stub('../lib/env', {});
Object.assign(process.env, {
  FRONTEND_BASE_URL:'https://www.chermo.in', V2_ENABLED:'1', RAZORPAY_KEY_ID:'rzp_test_local', RAZORPAY_KEY_SECRET:'fixture',
  RAZORPAY_WEBHOOK_SECRET:'fixture-hook', GOOGLE_CLIENT_ID:'test', GOOGLE_CLIENT_SECRET:'test',
  SESSION_SECRET:'local-fixture', ADMIN_SESSION_SECRET:'local-admin-fixture'
});
const template = {id:'locker',slug:'the-locker',price:159,is_enabled:1};
const neon = {
  async query(sql, params) {
    if (/FROM admin_users/.test(sql)) return {rows:[{id:'admin'}]};
    if (/FROM users/.test(sql)) return {rows:[{id:'buyer',google_id:'google-local',email:'buyer@example.test'}]};
    if (/FROM coupon_campaigns c ORDER/.test(sql)) return {rows:[{id:'manual',code:'TEN',percent:10,templates:['locker']}]};
    if (/FROM templates/.test(sql)) return {rows:[template]};
    if (/coupon_templates/.test(sql)) return {rows:[params[2]==='TEN'
      ? {id:'manual',percent:10,code:'TEN',auto_apply:false}
      : {id:'auto',percent:5,code:'AUTO',auto_apply:true}]};
    throw Error('Unexpected database operation');
  },
  pool:{connect:async()=>({query:async sql=>({rows:sql.includes('FROM coupon_campaigns WHERE id=')?[{revision:1}]:[]}),release(){}})}
};
stub('../lib/db',neon);

test('shared server preserves original routes, verifies webhook signatures and protects the Locker',async t=>{
  const {createLocker,completePayment,catalogueQuote}=await import('../v2/runtime.mjs');
  const {giftPath}=await import('../v2/hosting.mjs');
  assert.equal((await catalogueQuote(neon)).payable,15105);
  assert.equal((await catalogueQuote(neon,'ten')).payable,14310);
  await assert.rejects(catalogueQuote({query:async()=>({rows:[]})}),/unavailable/);
  const order={token:'fixture',slug:'birthday',amount:100,gateway:'order_local',live:false};
  let saved=0,published=0;
  const orders={
    forGateway:async id=>id===order.gateway?order:null,
    record:async()=>{saved++;order.paid=true},
    publish:async()=>{published++;order.live=true}
  };
  const user={id:'user-test',email:'buyer@example.test',email_confirmed_at:'2026-01-01'};
  const cloud={
    google:true,authClient:()=>({
      signInWithOAuth:async({provider,options})=>{
        assert.equal(provider,'google');
        assert.equal(options.redirectTo,'https://www.chermo.in/api/v2/google/callback');
        return {data:{url:'https://example.test/auth'}};
      },
      exchangeCodeForSession:async code=>{
        assert.equal(code,'fixture');
        return {data:{user,session:{expires_at:Date.now()/1000+3600,access_token:'private-token'}}};
      },
      getUser:async()=>({data:{user}})
    }),
    client:{from:()=>({
      select(){return this},eq(){return this},
      order(){return this},
      limit(n){
        assert.equal(n,50);
        return {data:[{gateway:order.gateway,amount:100,live:order.live,coupon:'TEN',chermo_v2_payments:order.paid?[{}]:[]}]};
      },
      maybeSingle:async()=>({data:{...order,chermo_v2_payments:order.paid?[{}]:[]}})
    })},
    bucket:{download:async()=>({data:new Blob([JSON.stringify({
      name:'Demo',date:'2000-12-25',photos:[],captions:[],message:'hello'
    })])})}
  };
  const locker=await createLocker({neon,cloud,env:{},gateway:{real:true,id:'fixture'},
    location:{hosted:true,port:443,origin:'https://www.chermo.in'}});
  const mount=require('../v2/mount');
  stub('../v2/mount',app=>mount(app,async()=>({...locker,
    onCaptured:p=>completePayment(orders,p)})));
  const app=require('../server');
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const get=(path,opts)=>fetch('http://127.0.0.1:'+server.address().port+path,opts);
  assert.equal((await get('/api/health')).status,200);
  assert.equal((await (await get('/api/auth/google/available')).json()).available,true);
  assert.equal((await get('/api/templates')).status,200);
  for(const path of ['/api/auth/me','/api/admin/coupons','/api/admin/locker-orders','/api/v2/drafts','/api/v2/quote']){
    assert.equal((await get(path)).status,401,path);
  }
  const {signAdminToken}=require('../lib/jwt');
  const headers={cookie:'momently_admin_session='+signAdminToken({id:'admin'})};
  assert.equal((await get('/api/admin/locker-orders',{headers})).status,200);
  const coupons=await (await get('/api/admin/coupons',{headers})).json();
  assert.equal(coupons.campaigns[0].code,'TEN');
  const adminPost=data=>get('/api/admin/coupons',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await adminPost({code:'TEN',percent:101})).status,400);
  assert.equal((await adminPost({code:'TEN',percent:10,templates:['locker'],startsAt:'2026-01-01T00:00Z',endsAt:'2027-01-01T00:00Z'})).status,201);
  const change=(action,revision=1)=>get('/api/admin/coupons/manual',{method:'PATCH',
    headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({action,revision})});
  assert.equal((await change('pause',0)).status,409);
  for(const action of ['pause','resume','archive'])assert.equal((await change(action)).status,200);
  const latest=async()=> (await (await get('/api/admin/locker-orders',{headers})).json()).orders[0];
  assert.equal((await latest()).paid,false);
  const start=next=>get('/api/v2/google',{method:'POST',headers:{origin:'https://www.chermo.in','Content-Type':'application/json'},body:JSON.stringify({next})});
  const finish=cookie=>get('/api/v2/google/callback?code=fixture',{redirect:'manual',headers:{cookie}});
  const cookie=r=>r.headers.get('set-cookie').split(';')[0];
  const flow=cookie(await start('/edit'));
  const login=await finish(flow);
  assert.equal(login.headers.get('location'),'/edit');
  assert.equal((await finish(flow)).headers.get('location'),'/my-gifts?signin=retry');
  assert.equal((await finish(cookie(await start('https://example.test')))).headers.get('location'),'/my-gifts');
  assert.ok(!cookie(login).includes('private-token'));
  const buyer={cookie:cookie(login)};
  assert.equal((await get('/api/admin/locker-orders',{headers:buyer})).status,401);
  assert.equal((await (await get('/api/v2/quote?code=TEN',{headers:buyer})).json()).payable,14310);
  assert.equal((await (await get('/api/v2/quote',{headers:buyer})).json()).payable,15105);
  t.mock.method(require('../lib/googleOAuth'),'exchangeCodeForProfile',async()=>({googleId:'google-local',email:user.email}));
  const original=await get('/api/auth/google?next=/templates',{redirect:'manual'});
  const state=new URL(original.headers.get('location')).searchParams.get('state');
  const callback=await get('/api/auth/google/callback?code=fixture&state='+state,{redirect:'manual',headers:{cookie:cookie(original)}});
  assert.equal(callback.headers.get('location'),'https://www.chermo.in/templates');
  const path=giftPath(order,true);
  assert.equal((await get(path)).status,404);
  const payment={id:'pay_abc',order_id:order.gateway,status:'captured',captured:true,currency:'INR',amount:100};
  await assert.rejects(completePayment(orders,{...payment,amount:99}),/mismatch/);
  const body=JSON.stringify({event:'payment.captured',payload:{payment:{entity:payment}}});
  const hook=signature=>get('/api/payment/webhook',{method:'POST',body,
    headers:{'Content-Type':'application/json','x-razorpay-signature':signature}});
  assert.equal((await hook('invalid')).status,400);
  assert.equal(saved,0);
  const signed=createHmac('sha256','fixture-hook').update(body).digest('hex');
  for(let i=0;i<2;i++)assert.equal((await hook(signed)).status,200);
  assert.deepEqual([saved,published],[1,1]);
  assert.deepEqual(await latest(),{gateway:'order_local',amount:100,live:true,paid:true,coupon:'TEN'});
  const gift=await get(path);
  assert.equal(gift.status,200);
  assert.match(gift.headers.get('cache-control'),/no-store/);
  assert.match(await gift.text(),/id="keypanel"/);
  assert.equal((await get('/m/birthday')).status,404);
});
