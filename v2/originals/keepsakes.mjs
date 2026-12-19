import bloom from './bloom.source.mjs'
import receipt from './receipt.source.mjs'

const json=value=>JSON.stringify(value).replaceAll('<','\\u003c')
function soundtrack(html,music){
  if(!music)return html
  return html.replace('</body>',()=>`<button id="song" style="position:fixed;left:12px;bottom:12px;z-index:999;background:#17382c;color:ivory;border:none;padding:12px;border-radius:30px">Play music</button>
<script>{const audio=new Audio(${json(music)}),button=document.getElementById('song')
button.onclick=()=>audio.paused?audio.play().catch(()=>button.textContent='Music unavailable'):audio.pause()
audio.onplay=()=>button.textContent='Pause music'
audio.onpause=()=>button.textContent='Play music'}</script></body>`)
}

export function renderReceipt(g,p={}){
  const config={sender:'Me',recipient:g.name,date:g.date,letter:g.message,closing:g.closing,demo:false,reviewed:true,
    photos:g.photos.map((src,i)=>({src,caption:g.captions[i]}))}
  return soundtrack(receipt.replace('__CONTENT__',()=>`window.RECEIPT_GIFT=true;Object.assign(window.RECEIPT_CONFIG,${json(config)});const scene=${json(p||{})};`),g.music)
}

export function renderBloom(g,p={}){
  const content={recipientName:g.name,gratitude:g.closing,closingMessage:g.message}
  const page=bloom.replace('__CONTENT__',()=>json(content))
  return soundtrack(page.replace('</body>',()=>`
<style>
#finalBlock{max-height:38svh;overflow:auto;overflow-wrap:anywhere}
#memories,#album button{background:#17382c;color:#fff7dc;border:1px solid #b8ab77;border-radius:30px;padding:10px 16px;cursor:pointer}
#memories{position:fixed;top:16px;left:16px;z-index:50}
#album{margin:auto;background:#10271f;color:#fff7dc;border:1px solid #b8ab77;border-radius:18px;text-align:center;max-width:min(92vw,480px);padding:20px;font:18px Fraunces,serif}
#album::backdrop{background:#071710cf}#album img{width:100%;height:52svh;object-fit:contain}#album p{margin:14px;overflow-wrap:anywhere}
</style>
<button id="memories">Our photos</button>
<dialog id="album"><img alt=""><p></p><button>Previous</button> <button>Close</button> <button>Next</button></dialog>
<script>{
const photos=${json(g.photos)},captions=${json(g.captions)},preview=${json(p||{})}
const album=document.getElementById('album'),buttons=album.querySelectorAll('button')
let pos=preview.index||0
function show(step){pos=(pos+photos.length+step)%photos.length
const img=album.querySelector('img');img.src=photos[pos];img.alt=captions[pos]||'Memory '+(pos+1)
album.querySelector('p').textContent=captions[pos]||''}
buttons[0].onclick=()=>show(-1);buttons[1].onclick=()=>album.close();buttons[2].onclick=()=>show(1)
buttons[0].hidden=buttons[2].hidden=photos.length<2
document.getElementById('memories').onclick=()=>{show(0);album.showModal()}
if(preview.scene==='Photos'){show(0);album.open=true}
if(['Letter','Wish'].includes(preview.scene)){
document.body.classList.add('dawn')
for(const id of ['caption','reasonLine','continueButton'])document.getElementById(id).hidden=true
const end=document.getElementById('finalBlock');end.hidden=false;end.inert=false
document.getElementById('growthStage').classList.add('grown','bloomed')
for(let i=1;i<=4;i++)document.getElementById('leaf'+i).classList.add('open')
}
}</script></body>`),g.music)
}
