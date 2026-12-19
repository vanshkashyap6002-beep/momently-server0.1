const reasons=["The way you laugh with your whole chest, like you mean it every time.","How you remember the tiny things I mention once and then forget.","The way you make ordinary Tuesdays feel like something worth showing up for.","Your ridiculous, specific opinions about food, and how you defend them.","How safe it feels to just be exactly myself around you."]
export function personalize(html,g,preview={}){
 const {name,message,closing,photos,captions,date,samples,music}=g
 const {scene,index=0}=preview||{}
 const summer=g.template==='summer-album'
 const page=scene==='Letter'?(summer?4:3):scene==='Wish'?(summer?8:3):scene==='Photos'?(summer?[0,1,2,3,8]:[0,1,1,2,2,3,4,4,5,6])[index]:-1
 const data={name,message,closing,date,scene,index,page,music,samples,
   modal:scene==='Photos'?'photo':scene==='Letter'||scene==='Wish'?'letter':null}
 if(g.template==='the-little-box'){
   data.box={recipientName:name,creatorName:'Me',letter:message,finalMessage:closing,reasons,
     photos:Array.from({length:5},(_,i)=>({src:photos[i]||'',caption:captions[i]||'Memory '+(i+1)}))}
 }else Object.assign(data,{photos,captions})
 const result=html.replace('__DATA__',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
 if(!music)return result
 return result.replace('</body>',()=>'<audio controls style="position:fixed;bottom:8px;left:8px;width:145px;height:30px;z-index:9999"></audio><script>document.querySelector("audio[controls]").src=window.giftData.music</script></body>')
}
