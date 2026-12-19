import {edition} from './editions.mjs'
export const templates=Object.freeze({
  'the-little-box':{name:'The Little Box',action:'Open gift'},
  'the-unfolding':{name:'The Unfolding',action:'Open gift'},
  'summer-album':{name:'Summer Album',action:'Open gift'},
  'autumn-album-golden-hours':{name:'Autumn Album — Golden Hours',action:'Open gift'},
  'the-locker':{name:'The Locker',action:'Unlock'},
  'the-gift-you-almost-forgot':{name:'The Gift You Almost Forgot',action:'Open the present'},
  'the-bloom':{name:'The Bloom',action:'Grow a clover'},
  'the-receipt-of-us':{name:'The Receipt of Us',action:'Print our receipt'},
  'winter-album':{name:'Winter Album',action:'Turn the page'},
  'house-of-us-3d':{name:'House of Us',action:'Come inside'}
})
export const templateFor=g=>g?.template===undefined?'the-locker':g.template
export const photoLimit=template=>({'winter-album':10,'autumn-album-golden-hours':10,'summer-album':5,'the-little-box':5,'the-unfolding':0})[template]??6
export const flavours=['chocolate','red velvet','butterscotch','strawberry']
export const slugPattern=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
export function renderGift(shell,gift,preview){
  const slug=templateFor(gift)
  if(typeof slug!=='string'||!Object.hasOwn(templates,slug))throw Error('Unknown template.')
  if(slug!=='the-locker')return edition(templates[slug],gift,preview)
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
  return g&&typeof templateFor(g)==='string'&&Object.hasOwn(templates,templateFor(g))
    &&str(g.name,24)&&str(g.message,650)&&str(g.closing,350)&&(templateFor(g)!=='the-locker'||flavours.includes(g.cake))
    &&typeof g.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(g.date)&&Number.isFinite(Date.parse(g.date))
    &&new Date(g.date).toISOString().slice(0,10)===g.date
    &&Array.isArray(g.photos)&&(g.photos.length>0||templateFor(g)==='the-unfolding')&&g.photos.length<=photoLimit(templateFor(g))
    &&Array.isArray(g.captions)&&g.captions.length===g.photos.length
    &&g.captions.every(c=>typeof c==='string'&&c.length<=110)
    &&g.photos.every(p=>typeof p==='string'&&p.length<14000000&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(p))
    &&(g.music===null||typeof g.music==='string'&&g.music.length<14000000&&/^data:audio\/(mpeg|mp4|wav|ogg|x-wav);base64,[a-zA-Z0-9+/]+=*$/.test(g.music))
}
