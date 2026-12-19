const test=require('node:test')
const assert=require('node:assert/strict')
test('Recovery binds the reset to the confirmed address and browser and consumes it once',async()=>{
  const {cloudSessions}=await import('../v2/supabase.mjs')
  let cookie,redirect,updates=0
  const res={setHeader:(_,v)=>cookie=v.split(';')[0]}
  const auth=cloudSessions(()=>({
    async resetPasswordForEmail(email,opt){redirect=opt.redirectTo;return {}},
    async exchangeCodeForSession(code){return {data:{session:{},user:{email:code,id:'abc'}}}},
    async updateUser(){updates++;return {}},async signOut(){}
  }),443,true)
  await auth.requestReset(res,'https://www.chermo.in','buyer@example.test')
  assert.equal(redirect,'https://www.chermo.in/my-gifts?recover=1')
  const data={code:'buyer@example.test',password:'example-only'}
  await assert.rejects(auth.reset({headers:{}},data))
  await assert.rejects(auth.reset({headers:{cookie}},{...data,code:'another@example.test'}))
  assert.equal(updates,0)
  await auth.requestReset(res,'https://www.chermo.in',data.code)
  assert.deepEqual(await auth.reset({headers:{cookie}},data),{updated:true})
  await assert.rejects(auth.reset({headers:{cookie}},data))
  assert.equal(updates,1)
})
test('Every edition uses the selected enabled Neon row for both pricing and coupons',async()=>{
  const {templates}=await import('../v2/gift.mjs')
  const {catalogueQuote}=await import('../v2/runtime.mjs')
  for(const [i,slug] of Object.keys(templates).entries()){
    const neon={async query(sql,params){
      if(sql.includes('FROM templates')){
        assert.equal(params[0],slug)
        assert.match(sql,/is_enabled=1/)
        return {rows:[{id:slug,price:i+100}]}
      }
      assert.ok(params.includes(slug))
      return {rows:[{code:'TEN',percent:10,auto_apply:true,id:'test'}]}
    }}
    assert.equal((await catalogueQuote(neon,'',slug)).payable,(100+i)*90)
  }
  await assert.rejects(catalogueQuote({},'','unknown'),/Unknown template/)
})
