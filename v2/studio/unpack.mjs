import {unzipSync,strFromU8} from 'fflate'
const types=['music','password','countdown','dropdown','text','textarea','number','date','photo']
const dateValid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s
export function parseManifest(source,html){
 let m
 try{m=JSON.parse(source.replace(/^\uFEFF/,''))}catch{throw Error('Check the JSON syntax in chermo.json.')}
 if(m?.version!==1||!Array.isArray(m.fields)||!m.fields.length||m.fields.length>50)throw Error('Use version 1 with 1–50 fields in chermo.json.')
 const keys=new Set(), tokens=new Set(Array.from(html.matchAll(/{{(\w+)}}/g),x=>x[1]))
 let pass=false
 for(const field of m.fields){
  const {key:k,type,label,options,default:d}=field||{}
  const fail=reason=>{throw Error('chermo.json · '+(k||'field')+' — '+reason)}
  if(typeof k!=='string'||!/^[a-z][a-zA-Z0-9]*$/.test(k)||k in Object.prototype||keys.has(k))fail('Use a unique camelCase key.')
  keys.add(k)
  if(!types.includes(type)||typeof label!=='string'||!label.trim())fail('Missing label or unsupported type.')
  if(type==='password'){
   if(pass||tokens.has(k)||d!==undefined)fail('Use one gift code without a placeholder or default.')
   pass=true
  }else if(!tokens.delete(k))fail('Missing HTML placeholder.')
  if((type==='photo')!==/^photo[1-9]\d*$/.test(k))fail('Reserve photo1, photo2, etc. for photos.')
  if(['music','photo'].includes(type)&&(d!==undefined||!html.includes('src="{{'+k+'}}"')))fail('Use a double-quoted src and no file default.')
  if(type==='dropdown'&&(!Array.isArray(options)||!options.length||options.some(v=>typeof v!=='string'||!v.trim())||!options.includes(d)))fail('Provide options and a matching default.')
  if(['text','textarea'].includes(type)&&d!==undefined&&typeof d!=='string')fail('Default must be text.')
  if(type==='number'&&!Number.isFinite(d))fail('Choose a numeric default.')
  if(type==='date'&&!dateValid(d))fail('Use YYYY-MM-DD.')
  if(type==='countdown'&&d!==undefined&&(!dateValid(d?.slice?.(0,10))||!/T\d\d:\d\d$/.test(d)||d.length!==16||!Number.isFinite(Date.parse(d+'+05:30'))))fail('Use YYYY-MM-DDTHH:mm in IST.')
 }
 if(tokens.size)throw Error('Add these fields to chermo.json: '+[...tokens].join(', '))
 return m.fields
}

export async function unpack(file,reference){
 if(file.size>2000000)throw Error('ZIP limit is 2 MB.')
 let total=0,count=0
 const files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{
 if(f.name.endsWith('/')||f.name.startsWith('__MACOSX/'))return false
 if(++count>40||(total+=f.originalSize)>2000000||f.name.includes('..')||!/^[-\w .\/]+\.(html|css|js|json)$/i.test(f.name))throw Error('Use HTML, CSS, JS and chermo.json under 2 MB.')
 return true}})
 const names=Object.keys(files),index=names.find(n=>/(^|\/)index\.html$/i.test(n))||names.find(n=>n.endsWith('.html'))
 if(!index)throw Error('Include index.html in the ZIP.')
 const get=n=>{
 const data=files[index.slice(0,index.lastIndexOf('/')+1)+n.replace(/^\.\//,'')]
 if(!data)throw Error('Missing file: '+n)
 return strFromU8(data)
 }
 const html=strFromU8(files[index]).replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi,(_,n)=>'<style>'+get(n)+'</style>').replace(/<script\b[^>]*src=["']([^"']+\.js)["'][^>]*>\s*<\/script>/gi,(_,n)=>'<script>'+get(n)+'</script>')
 const locker=html.includes('__LOCKER_DATA__')
 if(locker&&html!==reference)throw Error('Locker source differs from the approved version.')
 const configs=names.filter(n=>n.endsWith('.json'))
 if(configs.length&&(locker||configs.length!==1||configs[0]!==index.slice(0,index.lastIndexOf('/')+1)+'chermo.json'))throw Error('Use one chermo.json beside index.html for generic templates only.')
 const schema=configs.length?parseManifest(get('chermo.json'),html):undefined
 return {schema,html,locker,zip:true,fixed:[],files:names.length}
}
