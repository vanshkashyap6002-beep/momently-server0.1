const test=require('node:test')
const assert=require('node:assert/strict')
const gift={date:'2026-12-25',name:'You',message:'</script><script>alert(1)</script>',closing:'Our next chapter',photos:['data:image/webp;base64,YQ=='],captions:['With you'],music:null}
test('Existing Locker drafts retain their template and unknown names are rejected',async()=>{
  const {templateFor,renderGift,validGift}=await import('../v2/gift.mjs')
  assert.equal(templateFor(gift),'the-locker')
  for(const template of ['constructor','__proto__','',null,['the-bloom']]){
    assert.equal(validGift({...gift,template}),false)
    assert.throws(()=>renderGift('',{...gift,template}),/Unknown template/)
  }
})
test('Original editions preserve content and keep user text out of executable markup',async()=>{
  const {templates,renderGift,validGift}=await import('../v2/gift.mjs')
  const designs=Object.keys(templates).filter(key=>key!=='the-locker')
  assert.equal(designs.length,9)
  for(const template of designs){
    const input={...gift,...(template==='the-unfolding'?{photos:[],captions:[]}:{}),template,name:'Ananya',captions:template==='the-unfolding'?[]:['$& </script><img onerror=bad()>']}
    assert.equal(validGift(input),true)
    for(const scene of ['Cover','Photos','Letter','Wish']){
      const page=renderGift('',input,{scene,index:0})
      for(const value of [gift.message,...input.captions])assert.ok(!page.includes(value),template)
      for(const value of [input.name,...input.photos])assert.ok(page.includes(value),template+' missing '+value)
      for(const [,attr,code] of page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)){
        if(!attr.includes('application/json')&&!attr.includes('module')&&!attr.includes('text/plain'))new Function(code)
      }
      if(template==='the-bloom') assert.match(page,/growthStage/)
      if(template==='the-receipt-of-us') assert.match(page,/insertToken/)
    }
  }
})
test('Each edition keeps its original photo capacity and still requires one caption per photo',async()=>{
  const {templates,validGift}=await import('../v2/gift.mjs')
  for(const template of Object.keys(templates)){
    const limit=({'winter-album':10,'autumn-album-golden-hours':10,'the-unfolding':0,'the-little-box':5,'summer-album':5})[template]??6
    for(const count of [1,5,6,7,10,11]){
      const photos=Array(count).fill(gift.photos[0])
      const input={...gift,template,cake:'chocolate',photos,captions:photos.map(()=> '')}
      assert.equal(validGift(input),count<=limit,template+' '+count)
      assert.equal(validGift({...input,captions:input.captions.slice(1)}),false)
    }
  }
})
test('Christmas retains the original six frames for partial drafts and full gifts',async()=>{
  const {renderGift}=await import('../v2/gift.mjs')
  for(const count of [1,3,6]){
    const photos=Array.from({length:count},(_,i)=>'data:image/jpeg;base64,'+Buffer.from('photo'+i).toString('base64'))
    const captions=photos.map((_,i)=>'Card '+i)
    const page=renderGift('',{...gift,template:'the-gift-you-almost-forgot',photos,captions})
    const config=JSON.parse(page.split('window.CHRISTMAS_CONFIG=')[1].split('</script>')[0])
    assert.equal(config.photos.length,6)
    config.photos.forEach(({src,caption},i)=>{
      assert.equal(src,photos[i]||'')
      assert.equal(caption,captions[i]||'')
    })
  }
})
