const {chromium}=require('../../harness/node_modules/playwright-core');
const S=[['which-model-hidden','hidden/which-model.html'],['scores','index.html'],['subscriptions','subscriptions.html'],['filter','index.html#max=20']];
(async()=>{const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
for(const [vn,w,h] of [['phone',390,844],['desk',1280,860]])for(const cs of ['light','dark'])for(const [n,u] of S){
const p=await b.newPage({viewport:{width:w,height:h},colorScheme:cs,deviceScaleFactor:vn==='phone'?2:1});p.on('console',m=>console.log(n,vn,m.type(),m.text()));p.on('pageerror',e=>console.log(n,vn,'ERR',e.message));
await p.goto('file://'+require('path').resolve(__dirname,'..')+'/'+u);await p.waitForTimeout(250);
const r=await p.evaluate(()=>{const L=c=>{const a=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*a[0]+.7152*a[1]+.0722*a[2]},P=s=>{const m=s.match(/[\d.]+/g).map(Number);return m.length>3&&m[3]===0?null:m.slice(0,3)};
const bad=[];for(const e of document.querySelectorAll('main *,header *')){if(![...e.childNodes].some(n=>n.nodeType===3&&n.data.trim()))continue;if(!e.getClientRects().length)continue;let q=e,bg=null;while(q&&!(bg=P(getComputedStyle(q).backgroundColor)))q=q.parentElement;const f=P(getComputedStyle(e).color);const a=L(f),c=L(bg||[255,255,255]),k=(Math.max(a,c)+.05)/(Math.min(a,c)+.05);if(k<4.5)bad.push(e.className+':'+e.textContent.slice(0,30)+':'+k.toFixed(2))}
return{sw:document.documentElement.scrollWidth,iw:innerWidth,h:document.documentElement.scrollHeight,bad:bad.slice(0,6)}});
console.log(n,vn,cs,JSON.stringify(r));await p.screenshot({path:__dirname+`/../shots/${n}-${vn}-${cs}.png`,fullPage:true});await p.close()}
await b.close()})()
