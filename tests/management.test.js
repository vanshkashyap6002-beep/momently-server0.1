const test=require('node:test')
const assert=require('node:assert/strict')
test('Placeholder detection and configuration preserve source and media slots',async()=>{
 const {fieldsFor,configure}=await import('../v2/studio/management.mjs')
 const html='<body>{{name}}{{name}}<img src="{{photo1}}">{{message}}</body>'
 const source={html},fields=fieldsFor(html)
 assert.deepEqual(fields.map(f=>f.type),['text','photo','textarea'])
 assert.throws(()=>configure(source,[fields[0]]),/media slots/)
 const next=configure(source,[...fields,{key:'place',type:'text',label:'Place'}])
 assert.equal(source.html,html)
 assert.ok(next.html.includes('{{place}}</p></body>'))
 assert.throws(()=>configure(source,[...fields,fields[0]]),/unique/)
})
test('Archived listings cannot start new gifts and stale edits cannot overwrite a release',async()=>{
 const {resolveListing,manage}=await import('../v2/studio/management.mjs')
 const query=async()=>({rows:[{slug:'the-locker',is_enabled:1,archived:true,revision:2}]})
 await assert.rejects(resolveListing({query},'the-locker'),{status:404})
 await assert.rejects(manage({db:{query},input:{action:'archive',id:'test',rev:1}}),{status:409})
})
