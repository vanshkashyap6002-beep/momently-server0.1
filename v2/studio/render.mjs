export function renderFields(t,values,escape){
 const schema=new Map(t.schema.map(f=>[f.key,f.type]))
 const html=t.html.replace(/{{(\w+)}}/g,(_,k)=>{
 const type=schema.get(k),v=values[k]
 if(type==='countdown')return '<span data-chermo-clock="'+(v?Date.parse(v+'+05:30'):0)+'"></span>'
 if(type==='photo'&&!v)return ''
 return escape(v??'')
 })
 return html+'<script>document.querySelectorAll("audio").forEach(a=>{if(!a.getAttribute("src")){a.removeAttribute("src");a.hidden=true}});document.querySelectorAll("[data-chermo-clock]").forEach(el=>{function tick(){const n=Math.max(0,Math.ceil((Number(el.dataset.chermoClock)-Date.now())/1000));el.textContent=n?Math.floor(n/86400)+"d "+[Math.floor(n/3600)%24,Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,"0")).join(":"):"It’s time!";return n}if(tick()){const id=setInterval(()=>{if(!tick())clearInterval(id)},1000)}})</script>'
}
