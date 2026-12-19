import {personalize} from './originals/personal.mjs'
import box from './originals/box.bundle.mjs'
import unfold from './originals/unfold.bundle.mjs'
import summer from './originals/summer.bundle.mjs'
import autumn from './originals/autumn.bundle.mjs'
import {renderBloom,renderReceipt} from './originals/keepsakes.mjs'
import {renderWinter} from './originals/winter.mjs'
import {renderChristmas} from './originals/christmas.mjs'
import {renderHouse} from './originals/house.mjs'

const designs={
  'the-little-box':(g,p)=>personalize(box,g,p),
  'the-unfolding':(g,p)=>personalize(unfold,g,p),
  'summer-album':(g,p)=>personalize(summer,g,p),
  'autumn-album-golden-hours':(g,p)=>personalize(autumn,g,p),
  'the-bloom':renderBloom,
  'the-receipt-of-us':renderReceipt,
  'winter-album':renderWinter,
  'the-gift-you-almost-forgot':renderChristmas,
  'house-of-us-3d':renderHouse
}
export function edition(_,gift,preview){
  return designs[gift.template](gift,preview)
}
