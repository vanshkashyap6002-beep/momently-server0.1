import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {validGift,slugPattern,templates} from './gift.mjs'
const derive=promisify(scrypt)
export function requireThat(ok,message,status=400){
  if(!ok)throw Object.assign(Error(message),{status})
}
export function accounts(db,port,media,cloud,custom,resolveListing){
  db?.exec('CREATE TABLE IF NOT EXISTS buyers (email TEXT PRIMARY KEY,salt TEXT,hash BLOB);'+
    'CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, email TEXT, expires INTEGER);'+
    'CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY,owner TEXT,body TEXT,rev INTEGER,changed INTEGER);'+
    'CREATE TABLE IF NOT EXISTS purchases (draft TEXT PRIMARY KEY,token TEXT UNIQUE,slug TEXT UNIQUE,snapshot TEXT,rev INTEGER,amount INTEGER,gateway TEXT,paid INTEGER DEFAULT 0,live INTEGER DEFAULT 0,object TEXT)')
  const cookie='locker'+port
  const attempts=new Map()
  function sid(req){return (req.headers.cookie||'').split('; ').find(x=>x.startsWith(cookie+'='))?.split('=')[1]||''}
  function user(req){
    return db.prepare('SELECT email FROM sessions WHERE sid=? AND expires>?').get(sid(req),Date.now())?.email
  }
  async function auth(req,res,path,data){
    const logout=()=>{
      db.prepare('DELETE FROM sessions WHERE sid=? OR expires<=?').run(sid(req),Date.now())
      res.setHeader('Set-Cookie',cookie+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
    }
    if(path==='logout'){logout();return {}}
    const email=String(data.email||'').trim().toLowerCase(),pw=data.password
    requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=180&&typeof pw==='string'&&pw.length>=8&&pw.length<=128,'Use an email and a password of 8–128 characters.')
    const recent=(attempts.get(email)||[]).filter(t=>Date.now()-t<60000)
    requireThat(recent.length<8,'Wait one minute before trying again.',429)
    attempts.set(email,[...recent,Date.now()])
    const existing=db.prepare('SELECT * FROM buyers WHERE email=?').get(email)
    const salt=existing?.salt||randomBytes(16).toString('hex')
    const hash=await derive(pw,salt,64)
    if(path==='signup'){
      requireThat(db.prepare('INSERT OR IGNORE INTO buyers VALUES (?,?,?)').run(email,salt,hash).changes,'That address already has a local account. Sign in instead.',409)
    }else requireThat(existing&&timingSafeEqual(existing.hash,hash),'Check your local email and password.',401)
    logout()
    attempts.delete(email)
    const session=randomBytes(32).toString('hex')
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(session,email,Date.now()+604800000)
    res.setHeader('Set-Cookie',cookie+'='+session+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800')
    return {email}
  }
  function mine(email,id){
    requireThat(typeof id==='string','Missing gift.')
    if(cloud)return cloud.mine(email,id)
    const row=db.prepare('SELECT * FROM drafts WHERE id=? AND owner=?').get(id,email)
    requireThat(row,'Gift not found.',404)
    return row
  }
  async function save(email,{id,rev,patch}){
    requireThat(patch&&typeof patch==='object','Missing changes.')
    const existing=id?await mine(email,id):null
    if(existing)requireThat(rev===existing.rev,'This draft changed in another tab. Reload before editing.',409)
    const previous=existing?JSON.parse(existing.body):null
    let gift={...previous,...patch}
    const template=gift.template??'the-locker'
    if(resolveListing){
      const listing=gift.listing??template
      requireThat(typeof listing==='string'&&listing.length<=120,'Invalid listing.')
      if(existing)requireThat(listing===(previous.listing??template),'Cannot change the listing.',409)
      else requireThat(template===await resolveListing(listing),'The design changed. Reopen the demo.',409)
    }
    const design=custom&&await custom(template,!existing&&!resolveListing)
    requireThat(typeof template==='string'&&(design||Object.hasOwn(templates,template)),'Unknown template.')
    requireThat(!existing||template===(previous.template??'the-locker'),'Start a new draft to switch templates.',409)
    const keys=design?['template','fields','photos','music','musicName','samples','captions','name','slug']:['template','name','date','cake','message','closing','photos','captions','music','musicName','slug','samples']
    if(resolveListing)keys.push('listing')
    requireThat(Object.keys(gift).every(k=>keys.includes(k))&&typeof gift.samples==='boolean'
      &&typeof gift.musicName==='string'&&gift.musicName.length<=255&&typeof gift.slug==='string'&&gift.slug.length<=52,'Invalid fields.')
    const changedMedia=!existing||'photos' in patch||'music' in patch
    if(media&&existing&&changedMedia){
      const hydrated=await media.load(email,previous)
      gift={...hydrated,...patch}
    }
    const filled={...gift}
    if(media&&!changedMedia){
      // Revalidate text edits without downloading unchanged private assets.
      filled.photos=previous.photos.map(()=>'data:image/jpeg;base64,AA==')
      filled.music=null
    }
    for(const field of ['name','message','closing']){
      if(typeof gift[field]==='string'&&!gift[field].trim()&&gift[field].length<=24)filled[field]='.'
    }
    if(filled.date==='')filled.date='2000-01-01'
    requireThat(design?design.validate(filled):validGift(filled),'Please check the draft fields.')
    requireThat(Buffer.byteLength(JSON.stringify(gift))<26*1024*1024,'Choose smaller files (19 MB combined).')
    const body=JSON.stringify(media&&changedMedia?await media.store(email,gift,previous):gift)
    if(cloud)return cloud.commit(email,existing,JSON.parse(body))
    if(!existing){
      id=randomUUID()
      db.prepare('INSERT INTO drafts VALUES (?,?,?,1,?)').run(id,email,body,Date.now())
      return {id,rev:1}
    }
    const saved=db.prepare('UPDATE drafts SET body=?,rev=rev+1,changed=? WHERE id=? AND owner=? AND rev=?').run(body,Date.now(),id,email,rev)
    requireThat(saved.changes,'This draft changed in another tab. Reload before editing.',409)
    return {id,rev:rev+1}
  }
  function list(email){
    if(cloud)return cloud.list(email)
    return db.prepare("SELECT d.id,d.rev,json_extract(d.body,'$.name') AS name,json_extract(d.body,'$.template') AS template,d.changed,p.slug,p.live,p.paid,p.rev AS approved FROM drafts d LEFT JOIN purchases p ON d.id=p.draft WHERE owner=? ORDER BY changed DESC").all(email)
  }
  async function open(owner,id){
    const row=await mine(owner,id)
    if(media)row.body=JSON.stringify(await media.load(owner,JSON.parse(row.body)))
    return row
  }
  return {user,auth,mine,open,list,save:cloud?(owner,input)=>cloud.serialize(owner,()=>save(owner,input),
    !input.id||!!input.patch?.photos||Object.hasOwn(input.patch||{},'music')):save}
}
