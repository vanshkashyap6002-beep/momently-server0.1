import { html, license, story, camera } from './christmas-assets.mjs'

// Keep the original camera, scene transitions and audio cues. Custom music
// follows the same mute control as the original ambient score.
const script = story
  .replace('const santaCue=', `const song=C.customMusic?new Audio(C.customMusic):null;
if(song)song.loop=true;
function syncSong(){
 if(!song)return;
 if(sound&&!document.hidden)song.play().catch(()=>{});else song.pause();
}
const santaCue=`)
  .replace("syncSantaCue();$('sound')", "syncSong();syncSantaCue();$('sound')")
  .replace("visibilitychange',()=>{", "visibilitychange',()=>{syncSong();")
  .replace("pagehide',()=>{", "pagehide',()=>{song?.pause();")
  .replaceAll("'Christmas 2026'", 'C.stamp')
  .replace("resize();setShot('A');", `resize();setShot(C.start);
if(C.start==='F'){activate();action=1.5}
if(C.start==='I'&&cards[C.selected])enlarge(cards[C.selected]);`)

export function renderChristmas(gift, preview) {
  const customMusic = /^data:audio\//i.test(gift.music) ? gift.music : ''
  const photos = Array.from({length:6}, (_, i) => ({
    src: /^data:image\/(png|jpeg|webp|gif);base64,/i.test(gift.photos[i]) ? gift.photos[i] : '',
    caption: gift.captions?.[i] || ''
  }))
  const config = {
    to: gift.name, from: 'Santa', message: gift.message, finalLine: gift.closing,
    stamp: 'Christmas ' + (gift.date?.match(/^\d{4}/)?.[0] || '2026'),
    photos, customMusic, music: !customMusic,
    start: preview?.scene === 'Letter' ? 'F' : ['Photos','Wish'].includes(preview?.scene) ? 'I' : 'A',
    selected: preview?.scene === 'Photos' ? preview.index ?? 0 : -1
  }
  const data = JSON.stringify(config).replaceAll('<', '\\u003c')
  return html.replace('</body>', () => `<script type="text/plain">${license}</script>
<script>window.CHRISTMAS_CONFIG=${data}</script>
<script>${camera}</script>
<script>${script}</script></body>`)
}
