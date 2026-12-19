import {winter} from './winter.bundle.mjs'

// Original interactive album. Keep payment, account and unlock data out of the iframe.
export function renderWinter({name,date,message,closing,photos,captions,music},preview){
  const json=JSON.stringify({name,date,message,closing,photos,captions,music,preview})
    .replaceAll('<','\\u003c')
  return winter.html.replace('<!--CONTENT-->',()=>`
    <style>${winter.css}
      .music-toggle{position:fixed;top:8px;left:8px;z-index:20;background:#f7f3ee;color:#263942;border:1px solid #becacc;border-radius:24px;padding:10px 14px;cursor:pointer}
      .letter-body,.letter-paper h2,.lifted-memory p,.cover-signature,.kept-for{overflow-wrap:anywhere}
    </style>
    <script id="gift" type="application/json">${json}</script>
    <script>${winter.script.replaceAll('<script>','\\x3cscript>').replaceAll(/<\/script/gi,'<\\/script')}</script>
    <!--${winter.licenses.replaceAll('--','—')}--> `)
}

