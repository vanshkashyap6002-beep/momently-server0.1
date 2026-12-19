import {giftPath} from './hosting.mjs'

// Accept only the authenticated draft owner's confirmed address, never checkout input.
export function ownerNotification(client,send){
  return async order=>{
    const {data:draft,error}=await client.from('chermo_v2_drafts').select('owner')
      .eq('id',order.draft).maybeSingle()
    if(error||!draft?.owner)throw Error('Owner unavailable')
    const {data,error:authError}=await client.auth.admin.getUserById(draft.owner)
    const user=data?.user
    if(authError||user?.id!==draft.owner||!user.email_confirmed_at||!user.email)
      throw Error('Owner email unconfirmed')
    const result=await send({to:user.email,memoryTitle:'Your gift',
      memoryUrl:'https://www.chermo.in'+giftPath(order,true)})
    if(result?.status!=='accepted_by_brevo')throw Error('Email delivery unconfirmed')
  }
}
