import {createHash} from 'node:crypto'

export function hosting(env){
  if(env.RENDER==='true'||env.V2_HOSTED==='1')throw Error('Use server/server.js for Render.')
  const port=Number(env.V2_PORT||(env.CHERMO_V2_MODE==='supabase'?3013:3000))
  return {hosted:false,port,host:'localhost:'+port,origin:'http://localhost:'+port}
}

// Keep the original URL valid. New links encode 128 bits in 22 characters.
function key(order,alias=''){
  return createHash('sha256').update(alias?'chermo-alias:'+alias+':'+order.token:'chermo-v2:'+order.token)
    .digest().subarray(0,16)
}
export function giftPath(order,hosted){
  if(!hosted)return '/m/'+order.slug
  const alias=order.share_alias
  return '/m/'+(alias||order.slug)+'/'+key(order,alias).toString('base64url')
}
export async function recipientFor(path,orders,hosted){
  if(!hosted)return orders.recipient(path.slice(3))
  const parts=/^\/m\/([a-z0-9-]{1,52})\/([a-f0-9]{32}|[\w-]{22})$/.exec(path)
  if(!parts)return null
  const [,name,suffix]=parts
  const original=await orders.recipient(name)
  if(original&&key(original).toString(suffix.length===32?'hex':'base64url')===suffix)return original
  if(suffix.length===32)return null
  const alias=await orders.recipientAlias?.(name)
  return alias&&giftPath(alias,true)===path?alias:null
}
