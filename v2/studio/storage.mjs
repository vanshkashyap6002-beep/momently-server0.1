import {createClient} from '@supabase/supabase-js'
import {createHash,randomUUID} from 'node:crypto'
import {unpack} from './unpack.mjs'
import {shell} from '../shell.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex')
const bucket='chermo-admin-studio-v1'
function check(ok,msg){if(!ok)throw Object.assign(Error(msg),{safe:true})}
export async function connectStorage(){
 const {storage}=createClient(process.env.V2_SUPABASE_URL,process.env.V2_SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
 const verified=await storage.getBucket(bucket)
 if(verified.error||verified.data.public!==false)throw Error('Expected a private studio bucket.')
 const store=storage.from(bucket)
 console.log('Supabase connected. Private studio bucket verified.')
 return {mode:'Supabase · Private',async get(p){
  const {data,error}=await store.download(p)
  if(error)throw Error('Download failed')
  return Buffer.from(await data.arrayBuffer())
 },async list(p){
  const names=[]
  while(true){
   const {data,error}=await store.list(p,{limit:100,offset:names.length,sortBy:{column:'name',order:'asc'}})
   if(error)throw Error('List failed')
   names.push(...data.map(x=>x.name))
   if(data.length<100)return names
  }
 },async put(p,data){
  const contentType=p.endsWith('.zip')?'application/zip':p.endsWith('.json')?'application/json':'application/octet-stream'
  const {error}=await store.upload(p,data,{contentType,upsert:false,cacheControl:'0'})
  if(!error)return true
  if(String(error.statusCode)==='409'||error.error==='Duplicate')return false
  throw Error('Upload failed')
 }}
}
const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)
const version=n=>String(n).padStart(10,'0')+'.json'
async function validate(zip){
 check(zip.length<=2000000,'Limit the ZIP to 2 MB.')
 let t
 try{t=await unpack(new Blob([zip]),shell)}catch{check(false,'ZIP validation failed. Check index.html, references and chermo.json.')}
 check(t.schema||t.locker||/{{[a-z]\w*}}/.test(t.html),'Include editable fields.')
 if(!t.schema&&!t.locker){
  const {fieldsFor,configure}=await import('./management.mjs')
  return configure(t,fieldsFor(t.html))
 }
 return t
}
export async function operation(db,owner,{action,id,archive,rev,title,values}){
 const root='admin/'+hash(owner)
 if(action==='list')return {mode:db.mode,items:(await db.list(root)).filter(valid)}
 if(action==='import'){
  const zip=Buffer.from(archive,'base64')
  await validate(zip)
  id=randomUUID()
  check(await db.put(root+'/'+id+'/original.zip',zip),'Try again.')
  rev=0;values={}
 }
 check(valid(id),'Unknown draft.')
 const dir=root+'/'+id+'/'
 const versions=(await db.list(dir+'versions')).filter(x=>/^\d{10}\.json$/.test(x)).sort()
 const latest=Number(versions.at(-1)?.split('.')[0]||0)
 const meta=async n=>JSON.parse(await db.get(dir+'versions/'+version(n)))
 if(action==='info')return {id,rev:latest,title:latest?(await meta(latest)).title:'Incomplete import'}
 const design=await validate(await db.get(dir+'original.zip'))
 if(action==='stage'){
  check(latest===rev&&rev>0,'Reopen the latest revision before listing.')
  check(design.schema&&!design.locker,'Listing requires chermo.json. The original Locker already has its own listing.')
  check(design.schema.filter(f=>f.type==='music').length<=1,'Use only one soundtrack.')
  const slug='studio-'+id, path='designs/'+slug+'.json'
  // Never publish the administrator’s sample edits, media or private history.
  const body=Buffer.from(JSON.stringify(design))
  if(!await db.put(path,body))check((await db.get(path)).equals(body),'Design conflict. Import a new version.')
  return {slug}
 }
 if(action==='open'){
  const n=rev??latest
  check(Number.isInteger(n)&&n>=1&&n<=latest,'Revision unavailable.')
  const record=await meta(n)
  for(const [k,v] of Object.entries(record.values)){
   if(v&&typeof v==='object'&&/^[a-f0-9]{64}$/.test(v.media)){
    const data=await db.get(dir+'media/'+v.media)
    check(hash(data)===v.media,'Media verification failed.')
    record.values[k]='data:'+v.type+';base64,'+data.toString('base64')
   }
  }
  return {...record,id,design,rev:latest,version:n}
 }
 check(action==='import'||action==='save','Unsupported action.')
 check(rev===latest,'A newer version exists. Reopen the latest draft.')
 check(typeof title==='string'&&title.length<=100&&values&&typeof values==='object'&&!Array.isArray(values),'Invalid draft.')
 const types=new Map(design.schema?.map(f=>[f.key,f.type])||[])
 const clean=Object.create(null)
 let known
 for(const [k,v] of Object.entries(values)){
  check(/^[a-zA-Z]\w*$/.test(k)&&!(k in Object.prototype)&&(!design.schema||types.has(k)),'Unknown field.')
  if(types.get(k)==='password')continue
  check(typeof v==='string'||typeof v==='number','Unsupported value.')
  if(typeof v==='string'&&v.startsWith('data:')){
   const [,type,body]=/^data:(image\/(?:png|jpeg|webp)|audio\/(?:mpeg|ogg|wav|x-wav));base64,([A-Za-z0-9+/=]+)$/.exec(v)||[]
   check(body&&(type.startsWith('audio')?types.get(k)==='music':/^photo\d+$/.test(k)),'Invalid media.')
   const data=Buffer.from(body,'base64')
   check(data.length<=(type.startsWith('audio')?8000000:4000000),'Media too large.')
   const media=hash(data)
   known??=new Set(await db.list(dir+'media'))
   if(!known.has(media)){await db.put(dir+'media/'+media,data);known.add(media)}
   clean[k]={media,type}
  }else{check(String(v).length<=20000,'Text too long.');clean[k]=v}
 }
 const content=Buffer.from(JSON.stringify({title,values:clean,updated:new Date().toISOString()}))
 check(content.length<150000,'Draft text too large.')
 check(await db.put(dir+'versions/'+version(rev+1),content),'Revision conflict. Reopen this draft.')
 return {id,rev:rev+1}
}
export async function studioApi(req,send,owner,db,manage){
 try{
  const parts=[];let n=0
  for await(const part of req){n+=part.length;if(n>48000000)return send(413,{error:'Draft exceeds 48 MB encoded.'});parts.push(part)}
  const input=JSON.parse(Buffer.concat(parts))
  return send(200,manage&&input.management===true?await manage(input):await operation(db,owner,input))
 }catch(e){return send(e.safe&&e.status||400,{error:e.safe?e.message:'Storage request failed. Retry or check the server.'})}
}
