import source from './house.source.mjs'
export function renderHouse(g,preview){
  const data={personOne:g.name,personTwo:'Me',familyName:'Our little world',favoriteFlower:'marigold',
    finalMessage:g.closing,quotes:[g.message,g.closing],music:g.music,preview,
    books:[
      {title:'Our story',pages:[{caption:'For '+g.name,date:g.date,text:g.message}]},
      {title:'Our memories',pages:g.photos.map((src,i)=>({src,caption:g.captions[i]||'Memory '+(i+1),text:''}))},
      {title:'One more thing',pages:[{caption:'With love',text:g.closing}]}
    ]}
  return source.replace('__HOUSE__',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
}
