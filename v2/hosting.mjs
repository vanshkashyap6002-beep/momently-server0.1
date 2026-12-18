import {createHash} from 'node:crypto'

export function hosting(env){
  if(env.RENDER==='true'||env.V2_HOSTED==='1')throw Error('Use server/server.js for Render.')
  const port=Number(env.V2_PORT||(env.CHERMO_V2_MODE==='supabase'?3013:3000))
  return {hosted:false,port,host:'localhost:'+port,origin:'http://localhost:'+port}
}

// Stable across edits. Keep the order receipt out of the URL.
export function giftPath(order,hosted){
  const suffix=hosted?'/'+createHash('sha256').update('chermo-v2:'+order.token).digest('hex').slice(0,32):''
  return '/m/'+order.slug+suffix
}
export async function recipientFor(path,orders,hosted){
  if(!hosted)return orders.recipient(path.slice(3))
  const parts=/^\/m\/([a-z0-9-]{1,52})\/[a-f0-9]{32}$/.exec(path)
  if(!parts)return null
  const order=await orders.recipient(parts[1])
  return order&&giftPath(order,true)===path?order:null
}
