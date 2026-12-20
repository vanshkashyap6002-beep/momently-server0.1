import {randomUUID} from 'node:crypto'
import {parseManifest,unpack} from './unpack.mjs'
import {templates} from '../gift.mjs'
import {shell} from '../shell.mjs'
import {imported,design} from './index.mjs'
import {operation} from './storage.mjs'

function check(ok,message,status=400){
 if(!ok)throw Object.assign(Error(message),{status,safe:true})
}
export async function resolveListing(db,slug){
 const {rows:[row]}=await db.query(`SELECT t.is_enabled,r.design_key,r.archived
 FROM templates t LEFT JOIN LATERAL (SELECT design_key,archived FROM studio_releases
 WHERE template_id=t.id ORDER BY revision DESC LIMIT 1) r ON true WHERE t.slug=$1`,[slug])
 check(row?.is_enabled&&!row.archived,'This template is unavailable.',404)
 return row.design_key||slug
}
const native=k=>Object.hasOwn(templates,k)
const automated=k=>native(k)||imported(k)
const load=async(key,store)=>imported(key)?design(key,async()=>store):{native:key,manual:!native(key)}
export function fieldsFor(html){
 const keys=[...new Set(Array.from(html.matchAll(/{{(\w+)}}/g),m=>m[1]))]
 return keys.map(key=>({key,label:key.replace(/([A-Z]|\d+)/g,' $1'),type:/^photo[1-9]\d*$/.test(key)?'photo':html.includes('src="{{'+key+'}}"')?'music':/message|letter|note/i.test(key)?'textarea':'text'}))
}
export function configure(base,fields){
 check(base?.html&&Array.isArray(fields)&&fields.length<=50,'Choose a ZIP with editable fields.')
 const keys=new Set([...fields.map(f=>f.key)])
 const all=base.schema||fieldsFor(base.html)
 let html=base.html
 for(const f of all){
  if(keys.has(f.key))continue
  check(!['photo','music'].includes(f.type),'Keep media slots or provide a replacement ZIP.')
  html=html.replaceAll('{{'+f.key+'}}','')
 }
 const extra=fields.filter(f=>f.type!=='password'&&!html.includes('{{'+f.key+'}}'))
 for(const f of extra){
  check(/^[a-z][a-zA-Z0-9]*$/.test(f.key),'Check the new field key.')
  const token='{{'+f.key+'}}'
  const tag=f.type==='photo'?'<img style="max-width:100%" alt="" src="'+token+'">':f.type==='music'?'<audio controls src="'+token+'"></audio>':'<p style="white-space:pre-line">'+token+'</p>'
  html=/<\/body>/i.test(html)?html.replace(/<\/body>/i,tag+'</body>'):html+tag
 }
 check(fields.filter(f=>f.type==='music').length<=1,'Only one soundtrack is supported.')
 let schema
 try{schema=parseManifest(JSON.stringify({version:1,fields}),html)}catch(e){check(false,e.message)}
 check(Buffer.byteLength(html)<3000000&&JSON.stringify(schema).length<65000,'Reduce the size of this design.')
 return {...base,html,schema}
}
async function history(client,id,slug){
 const {rows}=await client.query('SELECT revision,design_key,archived,note,created_at FROM studio_releases WHERE template_id=$1 ORDER BY revision DESC',[id])
 return rows.length?rows:[{revision:0,design_key:slug,archived:false,note:'Original'}]
}
async function append(client,id,revision,key,archived,note){
 await client.query('INSERT INTO studio_releases(template_id,revision,design_key,archived,note) VALUES($1,$2,$3,$4,$5)',[id,revision,key,archived,note])
}
export async function manage({db,store,owner,input,publisher,sales}){
 const {action,id,rev,version,archive,fields}=input
 if(action==='summary'){
  const {rows}=await db.query(`SELECT t.id,t.slug,
  coalesce(r.revision,0) AS revision,coalesce(r.archived,false) AS archived,
  coalesce(r.design_key,t.slug) AS design_key,
  count(o.id)::int AS paid, coalesce(sum(coalesce(o.locked_amount_paise,o.amount*100)),0)::bigint AS gross
  FROM templates t LEFT JOIN LATERAL (SELECT * FROM studio_releases WHERE template_id=t.id ORDER BY revision DESC LIMIT 1) r ON true
  LEFT JOIN orders o ON o.template_id=t.id AND o.payment_status='PAID'
  GROUP BY t.id,r.revision,r.archived,r.design_key`)
  const totals=await Promise.resolve().then(()=>sales()).catch(()=>null)
  return {rows:rows.map(r=>({...r,gross:Number(r.gross),automated:totals?(totals[r.slug]||{paid:0,gross:0}):null}))}
 }
 if(action==='cover'){
  const image=Buffer.from(archive||'','base64')
  check(image.length<1500000&&image.length>16&&image.toString('hex',0,3)==='ffd8ff'&&image.toString('hex',image.length-2)==='ffd9','Use a JPEG cover up to 1.5 MB.')
  const name=randomUUID()+'.jpg'
  check(await store.put('covers/'+name,image),'Cover upload failed.')
  return {path:'/api/v2/studio-cover/'+name}
 }
 if(action==='inspect'){
  check(typeof archive==='string'&&archive.length<2700000,'Choose a ZIP under 2 MB.')
  let t
  try{t=await unpack(new Blob([Buffer.from(archive,'base64')]),shell)}catch(e){check(false,'Check the ZIP files and chermo.json.')}
  if(t.locker)return {design:{native:'the-locker'}}
  const schema=t.schema||fieldsFor(t.html)
  check(schema.length,'Add {{placeholders}} to the HTML first.')
  return {design:configure(t,schema)}
 }
 if(action==='configureDraft'){
  const draft=await operation(store,owner,{action:'open',id,rev})
  check(draft.rev===rev,'Reload the latest draft.',409)
  const designKey='studio-'+id
  const body=Buffer.from(JSON.stringify(configure(draft.design,fields)))
  if(!await store.put('designs/'+designKey+'.json',body))check((await store.get('designs/'+designKey+'.json')).equals(body),'This version is already staged. Use Edit design on its listing.')
  return {slug:designKey}
 }
 const {rows:[row]}=await db.query('SELECT id,slug,name FROM templates WHERE id=$1',[id])
 check(row,'Listing unavailable.',404)
 const versions=await history(db,id,row.slug),head=versions[0]
 const selected=version==null?head:versions.find(v=>v.revision===version)
 check(selected,'Unknown version.')
 if(action==='checkFields'){
  const base=archive?(await manage({store,input:{action:'inspect',archive}})).design:await load(head.design_key,store)
  return {design:configure(base,fields)}
 }
 if(action==='inspectListing')return {versions,design:await load(selected.design_key,store)}
 check(['release','restoreVersion','archive','restore','duplicate'].includes(action),'Unknown management action.')
 check(head.revision===rev,'Listing changed. Reopen it.',409)
 let key=head.design_key,note=action,archived=head.archived
 if(action==='release'){
  check(!archived,'Restore the listing before changing it.')
  const base=archive?(await manage({store,input:{action:'inspect',archive}})).design:await load(key,store)
  if(base.native==='the-locker'&&archive)key='the-locker'
  else{
   const t=configure(base,fields)
   key='studio-'+randomUUID()
   check(await store.put('designs/'+key+'.json',Buffer.from(JSON.stringify(t))),'Could not save the design.')
  }
  note=archive?'Replacement ZIP':'Field changes'
 }
 if(action==='restoreVersion'){key=selected.design_key;note='Restored version '+version}
 if(action==='archive'||action==='restore'){
  check(archived===(action==='restore'),'Archive status changed.',409)
  archived=!archived
 }
 const c=await db.pool.connect()
 let copy
 try{
  await c.query('BEGIN')
  const locked=await c.query('SELECT id FROM templates WHERE id=$1 AND slug=$2 FOR UPDATE',[id,row.slug])
  check(locked.rowCount&&(await history(c,id,row.slug))[0].revision===rev,'Listing changed. Reopen it.',409)
  if(action==='duplicate'){
   copy=randomUUID()
   const slug=(automated(key)?'studio-':'copy-')+copy
   await c.query(`INSERT INTO templates(id,slug,name,occasion,theme,style,mood,accent,price,preview_image_url,preview_seed,creator_name,"shortDescription",description,is_enabled)
   SELECT $2,$3,name||' (copy)',occasion,theme,style,mood,accent,price,preview_image_url,
   CASE WHEN $4 THEN 'https://www.chermo.in/studio?template='||$3 ELSE preview_seed END,
   creator_name,"shortDescription",description,0 FROM templates WHERE id=$1`,[id,copy,slug,automated(key)])
   await append(c,copy,0,key,false,'Private copy')
  }else{
   if(!head.revision)await c.query("INSERT INTO studio_releases(template_id,revision,design_key,archived,note) VALUES($1,0,$2,false,'Original') ON CONFLICT DO NOTHING",[id,head.design_key])
   await append(c,id,rev+1,key,archived,note)
   if(archived||action==='restore')await c.query('UPDATE templates SET is_enabled=0 WHERE id=$1',[id])
  }
  await c.query('COMMIT')
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 if(!copy)publisher.enqueue()
 return {ok:true,copy}
}
