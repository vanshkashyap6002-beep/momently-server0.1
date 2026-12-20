import {createClient} from '@supabase/supabase-js'
import {randomBytes,createHash} from 'node:crypto'
import {requireThat as check} from './accounts.mjs'
import {templates} from './gift.mjs'

const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
export const bucketName='chermo-v2'
const types=['image/jpeg','image/png','image/webp','audio/mpeg','audio/mp4','audio/ogg','audio/wav','audio/x-wav','application/json']

export function config(env){
  if(env.CHERMO_V2_MODE!=='supabase'){
    if(env.CHERMO_V2_MODE && env.CHERMO_V2_MODE!=='local')throw Error('Unknown V2 mode')
    return null
  }
  const {V2_SUPABASE_URL:url,V2_SUPABASE_PUBLISHABLE_KEY:publishable,V2_SUPABASE_SECRET_KEY:secret}=env
  const ref=/^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(url)?.[1]
  if(!ref||!publishable?.startsWith('sb_publishable_')||!secret?.startsWith('sb_secret_'))
    throw Error('V2 needs the project URL, publishable key and server secret. Run npm run cloud.')
  return {url,ref,publishable,secret}
}
export async function connect(cfg,{setup=false}={}){
  const authClient=(google=false)=>createClient(cfg.url,cfg.publishable,
    google?{auth:{...options.auth,flowType:'pkce'}}:options).auth
  const settings=await fetch(cfg.url+'/auth/v1/settings',{headers:{apikey:cfg.publishable},signal:AbortSignal.timeout(12000)})
  if(!settings.ok)throw Error('Cannot validate V2 Auth. Check the publishable key and project URL.')
  const auth=await settings.json()
  if(setup&&(!auth.external?.email||auth.disable_signup))throw Error('Email login or signup is disabled. No project settings were changed.')
  const client=createClient(cfg.url,cfg.secret,options)
  const storage=client.storage
  let result=await storage.getBucket(bucketName)
  if(setup&&result.error&&(result.error.code==='NoSuchBucket'||Number(result.error.statusCode??result.error.status)===404)){
    const made=await storage.createBucket(bucketName,{public:false,fileSizeLimit:26*1024*1024,allowedMimeTypes:types})
    if(made.error)throw Error('Could not create the private chermo-v2 bucket.')
    result=await storage.getBucket(bucketName)
  }
  if(result.error||result.data?.public!==false)throw Error('Private chermo-v2 bucket unavailable. Check the server key and bucket visibility.')
  return {authClient,google:auth.external?.google===true,bucket:storage.from(bucketName),client}
}

export function cloudSessions(authClient,port,hosted=false){
  const secure=hosted?'; Secure':''
  // The browser gets an opaque session ID. Supabase credentials stay in memory.
  const sessions=new Map(),cookie='chermoCloud'+port
  const sid=req=>(req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]||''
  const expire=()=>{for(const [k,s] of sessions)if(s.until<=Date.now())sessions.delete(k)}
  setInterval(expire,60000).unref()
  async function identity(req){
    const key=sid(req),entry=sessions.get(key)
    if(!entry||entry.until<=Date.now())return null
    if(!entry.pending){
      entry.pending=(async()=>{
        if(entry.session.expires_at*1000<=Date.now()+60000){
          const {data,error}=await entry.client.refreshSession({refresh_token:entry.session.refresh_token})
          if(error||!data.session){sessions.delete(key);return null}
          entry.session=data.session
        }
        const {data,error}=await entry.client.getUser(entry.session.access_token)
        if(error&&error.status>=500)check(false,'Supabase is temporarily unavailable.',503)
        if(error||!data.user||data.user.id!==entry.uid){sessions.delete(key);return null}
        if(!sessions.has(key))return null
        return {owner:data.user.id,email:data.user.email}
      })().finally(()=>{entry.pending=null})
    }
    return entry.pending
  }
  // Each browser gets a single-use verifier. Google never receives the draft ID.
  const pending=new Map(),flowCookie='chermoGoogle'+port
  async function beginGoogle(res,origin,next){
    for(const [key,item] of pending)if(item.until<=Date.now())pending.delete(key)
    check(pending.size<200,'Please retry sign-in shortly.',429)
    const client=authClient(true)
    const {data,error}=await client.signInWithOAuth({provider:'google',options:{
      redirectTo:origin+'/api/v2/google/callback',skipBrowserRedirect:true
    }})
    check(!error&&data?.url,'Google sign-in unavailable.',503)
    const key=randomBytes(32).toString('hex')
    const edition=typeof next==='string'&&next.match(/^\/edit\?template=([a-z0-9-]+)$/)?.[1]
    const target=typeof next==='string'&&(/^\/edit(?:\?id=[a-f0-9-]{36})?$/.test(next)||
      (edition&&(Object.hasOwn(templates,edition)||/^studio-[a-f0-9-]{36}$/.test(edition)||process.env.CHERMO_STUDIO_ENABLED==='1'&&edition.length<=120)))?next:'/my-gifts'
    pending.set(key,{client,target,until:Date.now()+300000})
    res.setHeader('Set-Cookie',flowCookie+'='+key+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=300'+secure)
    return {url:data.url}
  }
  async function finishGoogle(req,res,code){
    const key=(req.headers.cookie||'').split('; ').find(x=>x.startsWith(flowCookie+'='))?.split('=')[1]
    const flow=pending.get(key)
    pending.delete(key)
    check(flow&&flow.until>Date.now()&&code,'Restart Google sign-in.',401)
    const {data,error}=await flow.client.exchangeCodeForSession(code)
    check(!error&&data?.user?.email_confirmed_at,'Google sign-in failed.',401)
    establish(res,sid(req),flow.client,data)
    return flow.target
  }
  async function auth(req,res,path,input){
    const previous=sid(req)
    if(path==='logout'){
      const entry=sessions.get(previous)
      sessions.delete(previous)
      res.setHeader('Set-Cookie',cookie+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'+secure)
      if(entry)await entry.client.signOut({scope:'local'}).catch(()=>{})
      return {}
    }
    const email=String(input.email||'').trim(),password=input.password
    check(email.length<=254&&typeof password==='string'&&password.length>=8&&password.length<=128,'Check your email and password.')
    const client=authClient()
    const {data,error}=path==='signup'?await client.signUp({email,password}):await client.signInWithPassword({email,password})
    if(error){
      if(error.status===429)check(false,'Please wait before trying again.',429)
      if(error.code==='email_not_confirmed')check(false,'Confirm your email, then sign in here.',401)
      check(false,path==='signup'?'Sign-up failed. Check your password requirements or sign in.':'Check your email and password.',401)
    }
    if(!data.session&&path==='signup')return {confirm:true}
    return establish(res,previous,client,data)
  }
  function establish(res,previous,client,data){
    check(data.session&&data.user?.id,'Sign in again.',401)
    sessions.delete(previous)
    const key=randomBytes(32).toString('hex')
    sessions.set(key,{session:data.session,uid:data.user.id,client,until:Date.now()+604800000})
    res.setHeader('Set-Cookie',cookie+'='+key+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800'+secure)
    return {email:data.user.email}
  }
  const resets=new Map(),resetCookie='chermoReset'+port
  async function requestReset(res,origin,value){
    const email=String(value||'').trim().toLowerCase()
    check(email.length<=254&&/^[^\s@]+@[^\s@]+$/.test(email),'Enter a valid email.')
    for(const [key,r] of resets)if(r.until<Date.now())resets.delete(key)
    check(resets.size<200,'Please try again later.',429)
    const client=authClient(true)
    const {error}=await client.resetPasswordForEmail(email,{redirectTo:origin+'/my-gifts?recover=1'})
    check(!error||error.status<500,'Email delivery is temporarily unavailable.',503)
    check(error?.status!==429,'Wait a few minutes before requesting another email.',429)
    const key=randomBytes(32).toString('hex')
    resets.set(key,{client,email,until:Date.now()+900000})
    res.setHeader('Set-Cookie',resetCookie+'='+key+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=900'+secure)
    return {sent:true}
  }
  async function reset(req,{code,password}){
    const key=(req.headers.cookie||'').split('; ').find(c=>c.startsWith(resetCookie+'='))?.split('=')[1]
    const flow=resets.get(key)
    check(flow&&flow.until>Date.now()&&typeof code==='string'&&code.length>0,'Request a fresh reset email in this browser.',401)
    check(typeof password==='string'&&password.length>=8&&password.length<=128,'Use 8 to 128 characters.')
    resets.delete(key)
    const {data,error}=await flow.client.exchangeCodeForSession(code)
    check(!error&&data?.session&&data.user?.email?.toLowerCase()===flow.email,'Request a fresh reset email.',401)
    try{
      const result=await flow.client.updateUser({password})
      check(!result.error,'Password update failed. Request another email and choose a different password.',400)
      for(const [id,s] of sessions)if(s.uid===data.user.id)sessions.delete(id)
      return {updated:true}
    }finally{await flow.client.signOut({scope:'local'}).catch(()=>{})}
  }
  return {identity,auth,beginGoogle,finishGoogle,requestReset,reset}
}

export function mediaStore(bucket,samples=new Map()){
  async function put(owner,value,known){
    if(!value)return null
    const [header,b64]=value.split(',')
    const type=header.slice(5,-7)
    const bytes=Buffer.from(b64,'base64')
    const hash=createHash('sha256').update(type).update(bytes).digest('hex')
    if(samples.has(hash))return {sample:hash,type}
    const path='drafts/'+owner+'/'+hash
    if(!known.has(path)){
      const {error}=await bucket.upload(path,bytes,{contentType:type,upsert:false})
      check(!error||['ResourceAlreadyExists','KeyAlreadyExists'].includes(error.code)||
        Number(error.statusCode??error.status)===409&&/already exists/i.test(error.message),'Media upload failed. Retry saving.',503)
      known.add(path)
    }
    return {path,type}
  }
  async function get(owner,ref){
    if(!ref)return null
    if(ref.sample&&samples.has(ref.sample))return 'data:image/webp;base64,'+samples.get(ref.sample).toString('base64')
    check(ref.path?.startsWith('drafts/'+owner+'/')&&types.includes(ref.type),'Invalid media reference.',403)
    const {data,error}=await bucket.download(ref.path)
    check(!error&&data,'Media unavailable. Please retry.',503)
    return 'data:'+ref.type+';base64,'+Buffer.from(await data.arrayBuffer()).toString('base64')
  }
  return {
    async store(owner,gift,previous){
      const known=new Set([...(previous?.photos||[]),previous?.music].filter(Boolean).map(f=>f.path))
      const photos=[]
      for(const image of gift.photos)photos.push(await put(owner,image,known))
      return {...gift,photos,music:await put(owner,gift.music,known)}
    },
    async load(owner,gift){
      const photos=await Promise.all(gift.photos.map(ref=>get(owner,ref)))
      return {...gift,photos,music:await get(owner,gift.music)}
    }
  }
}
