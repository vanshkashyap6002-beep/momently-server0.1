const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { createPublisher } = require('../lib/triggerDeployment');
const hook = 'https://api.vercel.com/v1/integrations/deploy/prj_example/dummy';
const accepted = { ok:true, status:201, json:async()=>({job:{id:'example'}}) };
async function settle(pub) {
  for (let i=0; i<100; i++) {
    if (!['sending','queued','retrying'].includes(pub.status().state)) return pub.status().state;
    await wait(5);
  }
  throw Error('Publisher did not settle');
}

test('no requests with missing or invalid hook', () => {
  for (const value of ['', 'https://example.com/invalid']) {
    const pub = createPublisher({hook:value, request:assert.fail});
    assert.equal(pub.enqueue().state, value ? 'invalid' : 'unconfigured');
  }
});

test('burst saves are grouped and transient errors retried', async () => {
  let calls=0;
  const pub=createPublisher({hook,delay:5,retry:2,request:async(url,opts)=>{
    calls++;
    assert.equal(url,hook);
    assert.equal(opts.method,'POST');
    assert.equal(opts.redirect,'error');
    return calls === 1 ? {ok:false,status:503} : accepted;
  }});
  pub.enqueue();pub.enqueue();pub.enqueue();
  assert.equal(await settle(pub),'requested');
  assert.equal(calls,2);
  assert.deepEqual(pub.status(),{state:'requested'});
});

test('an edit during a hook call causes a subsequent rebuild', async () => {
  let calls=0;
  const pub=createPublisher({hook,delay:2,request:async()=>{
    if (++calls === 1) pub.enqueue();
    return accepted;
  }});
  pub.enqueue();
  assert.equal(await settle(pub),'requested');
  assert.equal(calls,2);
});

test('rejected hook is retryable without saving a template again', async () => {
  let calls=0;
  const pub=createPublisher({hook,delay:2,request:async()=>++calls===1 ? {ok:false,status:401} : accepted});
  pub.enqueue();
  assert.equal(await settle(pub),'failed');
  pub.enqueue();
  assert.equal(await settle(pub),'requested');
});

test('admin writes enqueue only after SQL succeeds and public reads do not enqueue', async () => {
  const routes = {};
  const router = {};
  for (const verb of ['get','post','put','delete']) router[verb] = (path,...handlers)=>{ routes[verb+path]=handlers; };
  let saves=0, queued=0, fail=false;
  const row={ id:'id',slug:'example',name:'Gift',is_enabled:1 };
  const dependencies = {
    express:{Router:()=>router}, crypto:require('node:crypto'),
    '../lib/db':{query:async sql=>{
      if (fail) throw Error('Simulated database failure');
      if (/INSERT|UPDATE/.test(sql)) saves++;
      return {rows:[row],rowCount:1};
    }},
    '../lib/triggerDeployment':{publisher:{enqueue:()=>{queued++; return {state:'queued'};},status:()=>({state:'idle'})}},
    '../middleware/adminAuth':{requireAdmin:()=>{}}
  };
  const src=require('node:fs').readFileSync(require.resolve('../routes/templates.routes'),'utf8');
  require('node:vm').runInNewContext(src,{module:{},require:key=>dependencies[key],URL,console:{error:()=>{}}});
  for(const [key,handlers] of Object.entries(routes)) {
    if(key.includes('/admin')) assert.equal(handlers[0],dependencies['../middleware/adminAuth'].requireAdmin);
  }
  const res={status(n){this.code=n;return this;},json(x){return x;}};
  const body={name:'Gift',slug:'test-gift',price:199,occasion:'Birthday',accent:'red',previewSeed:'https://example.com/'};
  for (const [key,payload] of [['post/admin',body],['put/admin/:id',body],['put/admin/:id',{isEnabled:false}],['delete/admin/:id',{}]]) {
    const data=await routes[key].at(-1)({params:{id:'id'},body:payload},res);
    assert.equal(data.deployment.state,'queued');
    assert.equal(saves,queued);
  }
  assert.equal(queued,4);
  await routes['get/'][0]({},res);
  await routes['post/admin'].at(-1)({body:{...body,slug:'../bad'}},res);
  assert.equal(res.code,400);
  fail=true;
  await routes['post/admin'].at(-1)({body},res);
  assert.equal(res.code,500);
  assert.equal(queued,4);
});
