import {connectStorage,studioApi} from './storage.mjs'
import {renderFields} from './render.mjs'
export const imported=s=>typeof s==='string'&&/^studio-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
let connection
export function storage(){
 return connection??=connectStorage().catch(e=>{connection=null;throw e})
}
export function mountStudio(app,authenticate,origin,connect=storage,services){
 const rates=new Map()
 app.post('/api/admin/studio',authenticate,async(req,res)=>{
  res.set('Cache-Control','private, no-store')
  if(!req.admin?.id||req.headers.origin!==origin||!req.is('application/json'))return res.sendStatus(403)
  const owner=String(req.admin.id),now=Date.now()
  const recent=(rates.get(owner)||[]).filter(time=>time>now-60000)
  if(recent.length>=300)return res.status(429).json({error:'Wait a minute before retrying.'})
  rates.set(owner,[...recent,now])
  try{
   const store=await connect()
   const manager=services&& (async input=>{
    const {manage}=await import('./management.mjs')
    return manage({...services,input,owner,store})
   })
   await studioApi(req,(status,data)=>res.status(status).json(data),owner,store,manager)
  }
  catch{res.status(503).json({error:'Private template storage unavailable.'})}
 })
}
export async function design(slug,connect=storage){
 if(!imported(slug))throw Error('Invalid design.')
 return JSON.parse(await (await connect()).get('designs/'+slug+'.json'))
}
export function validate(g,t,final=false){
 if(!g.fields||Object.getPrototypeOf(g.fields)!==Object.prototype||!Array.isArray(g.photos)||!Array.isArray(g.captions)||
  g.photos.length!==g.captions.length||new Set(g.captions).size!==g.captions.length||
  typeof g.name!=='string'||g.name.length>80||g.samples!==false)return false
 const keys=new Set(t.schema.filter(f=>!['photo','music'].includes(f.type)).map(f=>f.key))
 if(Object.keys(g.fields).some(k=>!keys.has(k))||JSON.stringify(g.fields).length>60000)return false
 if(g.music!==null&&(!t.schema.some(f=>f.type==='music')||typeof g.music!=='string'||g.music.length>11000000||!/^data:audio\/(?:mpeg|ogg|wav|x-wav);base64,[a-zA-Z0-9+/]+=*$/.test(g.music)))return false
 for(const [i,k] of g.captions.entries()){
  const v=g.photos[i]
  if(!t.schema.some(f=>f.type==='photo'&&f.key===k)||typeof v!=='string'||v.length>5400000||!/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(v))return false
 }
 return t.schema.every(f=>{
  if(f.type==='photo')return !final||g.captions.includes(f.key)
  if(f.type==='music')return true
  const v=g.fields[f.key]
  if(typeof v!=='string'&&!(f.type==='number'&&Number.isFinite(v)))return false
  if(String(v).length>(f.type==='password'?64:20000))return false
  if(!final)return true
  if(f.type==='dropdown')return f.options.includes(v)
  if(f.type==='number')return v!==''&&Number.isFinite(Number(v))
  if(f.type==='countdown')return Number.isFinite(Date.parse(v+'+05:30'))
  return !f.required||!!String(v).trim()
 })
}
const escape=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
export function recipient(res,g){
 const t=g.design,values={...g.fields}
 let code
 for(const f of t.schema){
  if(f.type==='photo')values[f.key]=g.photos[g.captions.indexOf(f.key)]
  if(f.type==='music')values[f.key]=g.music
  if(f.type==='password')code=values[f.key]
 }
 // Only trusted wrapper code runs on the site origin. The imported document has an opaque origin.
 res.setHeader('Content-Security-Policy',"default-src 'none'; frame-src 'self' about:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
 // A surprise code is a presentation feature, never an authentication boundary.
 const gate=code?'<form><h1>A little surprise for you</h1><input aria-label="Gift code" type="password" required><button>Unlock gift</button><p></p></form>':''
 const body=JSON.stringify([code,renderFields(t,values,escape)]).replaceAll('<','\\u003c')
 return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A gift for you · CHERMO</title><style>body{margin:0;background:#fffaf5;color:#681c31}iframe{border:0;width:100%;height:100dvh;display:block}form{text-align:center;padding:20vh 12px}input,button{font:inherit;padding:12px}</style>'+gate+'<iframe title="Gift" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><script>const [code,html]='+body+';const show=()=>document.querySelector("iframe").srcdoc=html;if(!code)show();else document.forms[0].onsubmit=e=>{e.preventDefault();if(e.target.elements[0].value===code){e.target.remove();show()}else document.querySelector("p").textContent="Try another code."}</script>')
}
