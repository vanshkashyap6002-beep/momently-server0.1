const test=require('node:test')
const assert=require('node:assert/strict')
const {zipSync,strToU8}=require('fflate')

function memoryStorage(){
 const files=new Map()
 return {
  async get(key){assert(files.has(key));return files.get(key)},
  async put(key,data){if(files.has(key))return false;files.set(key,data);return true},
  async list(dir){return [...files.keys()].filter(k=>k.startsWith(dir+'/')).map(k=>k.slice(dir.length+1).split('/')[0])}
 }
}
test('Private ZIP revisions are isolated and staged listings omit test content',async()=>{
 const {operation}=await import('../v2/studio/storage.mjs')
 const {design,validate,recipient}=await import('../v2/studio/index.mjs')
 const store=memoryStorage()
 const call=body=>operation(store,'owner',body)
 const fields=[{key:'name',type:'text',label:'Recipient'},{key:'photo1',type:'photo',label:'Photo'},{key:'pin',type:'password',label:'Gift code'}]
 const archive=Buffer.from(zipSync({'index.html':strToU8('<p>{{name}}</p><img src="{{photo1}}">'),'chermo.json':strToU8(JSON.stringify({version:1,fields}))})).toString('base64')
 const {id}=await call({action:'import',title:'Test',archive})
 const photo='data:image/jpeg;base64,AA=='
 const change={id,action:'save',title:'Test',rev:1,values:{name:'Private name',photo1:photo,pin:'private'}}
 await call(change)
 await assert.rejects(call(change))
 await assert.rejects(operation(store,'other',{action:'open',id}))
 const draft=await call({action:'open',id})
 assert.deepEqual(draft.values,{name:'Private name',photo1:photo})
 await assert.rejects(call({id,action:'stage',rev:1}))
 const {slug}=await call({id,action:'stage',rev:2})
 const t=await design(slug,async()=>store)
 assert.deepEqual(t,draft.design)
 assert(!JSON.stringify(t).includes('Private name'))
 const gift={name:'A',fields:{name:'A',pin:''},photos:[],captions:[],music:null,samples:false}
 assert(validate(gift,t))
 assert(!validate(gift,t,true))
 gift.photos=[photo];gift.captions=['photo1']
 assert(validate(gift,t,true))
 assert(!validate({...gift,fields:{...gift.fields,extra:'unknown'}},t,true))
 const page=recipient({setHeader(){},end:s=>s},{...gift,design:t})
 assert.match(page,/sandbox="allow-scripts"/)
 assert(!page.includes('allow-same-origin'))
})
test('Unrecognized files never create an admin draft',async()=>{
 const {operation}=await import('../v2/studio/storage.mjs')
 const db=memoryStorage()
 await assert.rejects(operation(db,'owner',{action:'import',title:'Invalid',archive:'AA=='}))
 assert.deepEqual((await operation(db,'owner',{action:'list'})).items,[])
})
