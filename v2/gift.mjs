export const flavours=['chocolate','red velvet','butterscotch','strawberry']
export const slugPattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
export function renderGift(shell,gift){
  const {name,date,message,closing,photos,captions,music,cake}=gift
  const config={
    recipientName:name,birthday:date.slice(8)+date.slice(5,7),favouriteCake:cake,
    showCandles:true,candleCount:1,music,
    cakeGreeting:'Happy birthday, '+name+'!',
    items:[
      {type:'letter',title:'For you',message},
      ...photos.map((src,i)=>({type:'photo',title:'Memory '+(i+1),src,caption:captions[i]})),
      {type:'letter',title:'My birthday wish',message:closing}
    ],realCake:{enabled:false}
  }
  return shell.replace('__LOCKER_DATA__',()=>JSON.stringify(config).replaceAll('<','\\u003c'))
}
export function validGift(g){
  const str=(v,n)=>typeof v==='string'&&v.length<=n&&!!v.trim()
  return g&&str(g.name,24)&&str(g.message,650)&&str(g.closing,350)&&flavours.includes(g.cake)
    &&typeof g.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(g.date)&&Number.isFinite(Date.parse(g.date))
    &&new Date(g.date).toISOString().slice(0,10)===g.date
    &&Array.isArray(g.photos)&&g.photos.length>0&&g.photos.length<=6
    &&Array.isArray(g.captions)&&g.captions.length===g.photos.length
    &&g.captions.every(c=>typeof c==='string'&&c.length<=110)
    &&g.photos.every(p=>typeof p==='string'&&p.length<14000000&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(p))
    &&(g.music===null||typeof g.music==='string'&&g.music.length<14000000&&/^data:audio\/(mpeg|mp4|wav|ogg|x-wav);base64,[a-zA-Z0-9+/]+=*$/.test(g.music))
}
