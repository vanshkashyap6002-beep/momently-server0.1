import {readFileSync} from 'node:fs'
const original=readFileSync(new URL('./locker.html',import.meta.url),'utf8')
export const shell=original.replace(/<script>[\s\S]*?<\/script>/,'<script>const CONFIG = __LOCKER_DATA__;</script>')
 .replace(/const samplePhotos = .*?;\r?\n/,'const samplePhotos = [];\n')
 .replace('</body>', '<script>if(CONFIG.music){const song=new Audio(CONFIG.music);song.loop=true;song.controls=true;song.style="position:fixed;bottom:8px;left:8px;height:32px;width:190px;z-index:100";document.body.append(song);document.addEventListener("click",()=>song.play().catch(()=>{}),{once:true})}</script></body>')
if(!shell.includes('__LOCKER_DATA__')||shell.includes('const CONFIG = {'))throw Error('Locker source changed')
