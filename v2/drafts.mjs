import {randomUUID,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {requireThat as check} from './accounts.mjs'

export function sampleFiles(root){
  return new Map(['train-afternoon','print-1','print-3'].map(name=>{
    const bytes=readFileSync(join(root,name+'.webp'))
    return [createHash('sha256').update('image/webp').update(bytes).digest('hex'),bytes]
  }))
}

export function draftStore(client,bucket,purchase,samples){
  const table=()=>client.from('chermo_v2_drafts')
  const writers=new Map()
  function result({data,error}){
    check(!error,'Cloud drafts unavailable. Retry saving.',503)
    return data
  }
  async function mine(owner,id){
    const row=result(await table().select('*').eq('owner',owner).eq('id',id).maybeSingle())
    check(row,'Gift not found.',404)
    return {...row,body:JSON.stringify(row.body)}
  }
  async function commit(owner,existing,body){
    const id=existing?.id||randomUUID(),rev=(existing?.rev||0)+1
    const values={body,rev,changed:Date.now()}
    const write=existing?table().update(values).eq('owner',owner).eq('id',id).eq('rev',existing.rev)
      :table().insert({...values,owner,id})
    const saved=result(await write.select('id,rev').maybeSingle())
    check(saved,'This draft changed in another tab. Reload before editing.',409)
    return saved
  }
  async function rows(owner){
    const all=[]
    for(;;){
      const page=result(await table().select('id,body,changed,rev').eq('owner',owner)
        .order('changed',{ascending:false}).order('id').range(all.length,all.length+99))
      if(!page.length)return all
      all.push(...page)
    }
  }
  async function list(owner){
    return Promise.all((await rows(owner)).map(async({id,rev,changed,body})=>{
      const p=await purchase(id)
      return {id,rev,changed,template:body.template,name:body.name,slug:p?.slug??null,sharePath:p?.sharePath,live:p?Number(p.live):null,paid:p?Number(p.paid):null,approved:p?.rev??null}
    }))
  }
  // Single V2 server. Purchases contain self-contained snapshots, never draft paths.
  async function tidy(owner){
    const dir='drafts/'+owner
    const files=[]
    for(;;){
      const page=result(await bucket.list(dir,{limit:100,offset:files.length,sortBy:{column:'name',order:'asc'}}))
      if(!page.length)break
      files.push(...page)
    }
    const used=new Set()
    for(const {body} of await rows(owner)){
      for(const ref of [...body.photos,body.music])if(ref?.path)used.add(ref.path)
    }
    for(const {name} of files){
      const path=dir+'/'+name
      if(!/^[a-f0-9]{64}$/.test(name)||used.has(path))continue
      // Only discard identical bundled artwork. Keep unmatched user files recoverable.
      if(samples.has(name)){
        const blob=result(await bucket.download(path))
        if(Buffer.from(await blob.arrayBuffer()).equals(samples.get(name)))result(await bucket.remove([path]))
      }else result(await bucket.move(path,'recovery/'+owner+'/'+randomUUID()+'/'+name))
    }
  }
  async function cleanup(owner){
    try{await tidy(owner)}catch{console.warn('V2 media cleanup deferred. Will retry on the next media save.')}
  }
  function serialize(owner,write,mediaChanged){
    const task=(writers.get(owner)||Promise.resolve()).catch(()=>{}).then(async()=>{
      try{return await write()}finally{if(mediaChanged)await cleanup(owner)}
    })
    writers.set(owner,task)
    return task.finally(()=>{if(writers.get(owner)===task)writers.delete(owner)})
  }
  async function importLegacy(legacy){
    for(const row of legacy){
      const body=JSON.parse(row.body)
      result(await table().upsert({...row,body},{onConflict:'id',ignoreDuplicates:true}))
      const saved=await mine(row.owner,row.id)
      check(saved.rev>row.rev||(saved.rev===row.rev&&isDeepStrictEqual(JSON.parse(saved.body),body)),
        'V2 migration conflict. Preserved both versions.')
    }
    for(const owner of new Set(legacy.map(row=>row.owner)))await cleanup(owner)
    console.log('V2 Supabase drafts ready. Verified local imports:',legacy.length)
  }
  return {mine,list,commit,importLegacy,serialize}
}
