const $=(t,c,...k)=>{const e=document.createElement(t);if(c)e.className=c;for(const x of k.flat(9))if(x!=null&&x!==false&&x!=='')e.append(x);return e};
const M=document.getElementById('main'),page=document.body.dataset.page;
const day=s=>+s.slice(8,10)+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+s.slice(5,7)-1],pl=(n,w)=>n+' '+w+(n===1?'':'s');
const nf=n=>Math.round(n).toLocaleString('en-US'),about=v=>{const p=10**Math.max(0,Math.floor(Math.log10(v))-1);return nf(Math.round(v/p)*p)},money=v=>'$'+(v%1?v.toFixed(2):v);
const PL=Object.fromEntries(D.plans.map(p=>[p.id,p])),by=Object.fromEntries(D.models.map(m=>[m.key,m]));
const routeStatus=m=>[
  Object.keys(m.dims).length?'':'Benchmark: Not tested yet.',
  m.work?`Real work: ${nf(m.work.pass)} passes, ${day(m.work.to)}.`:''
].filter(Boolean).join(' ');
const tag=id=>id==='claude'?'Claude subscription':id==='codex'?'ChatGPT subscription':PL[id].name,pn=id=>id==='claude'?'Claude subscription':id==='codex'?'ChatGPT subscription':PL[id].name,sure=p=>p.priceKind==='published';
const JOBS=[['building','Building'],['reviewing','Reviewing'],['tests','Writing tests'],['planning','Planning'],['approval','Final approval']],ALL=[['building','Building'],['reviewing','Reviewing'],['tests','Writing tests']],DIM=ALL.filter(([d])=>D.models.filter(m=>m.dims[d]?.firm).length>1);
const store={get:()=>Object.fromEntries(new URLSearchParams(location.hash.slice(1))),set(o){const q=new URLSearchParams(Object.entries(o).filter(([,v])=>v)).toString();history.replaceState(null,'',q?'#'+q:location.pathname.split('/').pop())}};
const btn=(t,f,c)=>{const b=$('button',c,t);b.type='button';b.onclick=f;return b},link=(h,...t)=>{const a=$('a','',t);a.href=h;return a};
const menu=(f,go)=>(k,l,o)=>{const e=$('select','',o.map(([v,t])=>{const x=$('option','',t);x.value=v;x.selected=v===(f[k]||'');return x}));e.onchange=()=>{f[k]=e.value;if(!e.value)delete f[k];go()};return $('label','',l,e)};
const check=(f,go,k,l)=>{const i=$('input');i.type='checkbox';i.checked=!!f[k];i.onchange=()=>{if(i.checked)f[k]='1';else delete f[k];go()};return $('label','chk',i,l)};
const kind=k=>({published:$('span','tag','Published'),measured:$('span','tag m','Measured by us'),estimate:$('span','tag e','Estimated by us')})[k];
const bar=(pc,c)=>{const b=$('div','buy'+(c||''));b.style.width=Math.max(.6,Math.min(100,pc))+'%';return $('div','track',b)};
const PRICES=[['','Any price'],['5','Up to $5'],['10','Up to $10'],['20','Up to $20'],['40','Up to $40']];
const LINE='Scores come from duels: two models get the same real task. 1500 is average. 100 points more means about 64 wins in 100 duels, when a tie counts as half a win.';
const METHOD='Scores use the Bradley-Terry method, shown on the Elo scale.';
const foot=()=>{const d=$('details','',$('summary','','How we count'));for(const h of[
 `<b>Score.</b> It comes from duels on real coding work, ${day(D.window.from)} to ${day(D.window.to)}. Each job has its own scores, so compare inside one job only. We repeat the count 200 times with a random part of the duels. When the gap between two models can be zero, they are too close to call.`,
 `<b>Early.</b> An early score has 4 to 11 duels, or too few different opponents. It can still move a lot. With fewer than 4 duels we show no score.`,
 `<b>Tasks for $10.</b> We take the tokens of our own building tasks, also the failed ones. The budget of each plan shows how many accepted tasks a month it holds. We divide by the price. Later repairs are not counted, so expect fewer tasks. DeepSeek costs twice as much in its weekday peak hours, 01:00 to 04:00 and 06:00 to 10:00 UTC, so expect fewer tasks then. You get the full number only when you use the full month.`,
 `<b>Prices.</b> We read each price on the page of the vendor, the oldest on ${day(D.checked)} ${D.checked.slice(0,4)}. Tax is not included.`]){const p=$('p');p.innerHTML=h;d.append(p)}M.append($('footer','',$('p','sm','Is a number wrong? ',link('https://github.com/bodangren/what-a-task-costs/issues','Send a correction'),'.'),d))};

/* ---------- which model ---------- */
function front(){
 const B=D.picks.building,m=by[B.key],dear=by[B.dear],T=(x,u)=>x[u].by[x[u].best],S=(x,j)=>x.dims[j],g0=S(dear,'building').s-S(m,'building').s;
 const plan=max=>Object.entries(m.tasks.by).filter(([p])=>PL[p].price<=max).map(([p,t])=>[p,t*PL[p].price/10]).sort((a,b)=>b[1]-a[1])[0];
 M.append($('h1','','Which model should I use?'),$('p','lede',`On a plan of $10 to $20 a month, build with ${m.name}. `+(g0<50?`It scores level with ${dear.name}, and $10 buys about ${Math.round(T(m,'tasks')/T(dear,'tasks'))} times as many tasks.`:'')));
 for(const[j,n]of JOBS){const p=D.picks[j];
  if(!p){M.append($('section','plan',$('div','',$('h3','',n),$('p','','No pick yet')),$('div','empty','Not enough duels.')));continue}
  const a=by[p.key],b=by[p.dear],alt=p.alt&&by[p.alt],u=p.unit,sa=S(a,j),sb=S(b,j),g=sb.s-sa.s,x=a.free?alt:a,mx=T(x||b,u),w=u==='tasks'?'tasks':'reviews';
  const line=(y,c)=>[$('p','',$('b','',`About ${about(T(y,u))} ${w} for $10`),' with '+y.name),bar(T(y,u)/mx*100,c),$('p','sm mut',y===b?`${pn(y[u].best)}, ${money(PL[y[u].best].price)} a month`:'')];
  const left=$('div','',$('h3','',n),$('p','',$('span','big',a.name)),a.free?$('p','sm mut','Free in OpenCode today. A free offer can stop at any time.'):
    [10,20].map(max=>{const[id,t]=plan(max);return $('p','sm',link(UP+'subscriptions.html#show='+id,PL[id].name),`, ${money(PL[id].price)} a month: about ${about(t)} tasks`)}));
  const mid=$('div','',a.free?$('p','',$('b','','Free'),` with ${a.name}, inside the limits of the offer`):'',x?line(x,S(x,j).firm?'':' early'):'',line(b,' dear'),$('p','sm',kind('estimate')));
  const right=$('div','',$('dl','lim',[a,...(alt?[alt]:[]),b].map(y=>[$('dt','','Score '+S(y,j).s),$('dd','',y.name+(S(y,j).firm?'':', early'))])),
    $('p','two',$('b','','When to pay more: '),g<=0?`we see no reason. ${b.name} scores no higher.`:g<50?(j==='building'?`we see no reason. The scores are level.`:`when a missed fault costs you a lot. ${b.name} scores ${g} points higher, which is a small gap.`):`when quality matters most. ${b.name} scores ${g} points higher.`),
    alt?$('p','sm',`On a $10 plan, ${alt.name} scores ${S(alt,j).s} from only ${S(alt,j).n} duels.`):'');
  M.append($('section','plan',left,mid,right))}
 M.append($('p','go',link(UP+'index.html','Compare all models')),$('p','sm mut',LINE+' '+METHOD));foot()}

/* ---------- scores ---------- */
function scores(){
 const VIEWS=[['On a $5 plan',{max:'5'}],['On a $10 plan',{max:'10'}],['On a $20 plan',{max:'20'}],['Free models',{cls:'free'}],['No early scores',{cert:'firm'}],['Most tasks for $10',{sort:'tasks'}]];
 const same=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());
 let f=store.get(),open=false,more=false;const shown=new Set,head=$('div'),box=$('div');
 const B=D.picks.building,R=D.picks.reviewing;M.append($('h1','','AI coding models and plans, compared'));
 if(B){const m=by[B.key],y=by[B.dear],T=x=>x.tasks.by[x.tasks.best],near=m.dims.building.close.includes(y.dims.building.id),plan=max=>Object.entries(m.tasks.by).filter(([p])=>PL[p].price<=max).map(([p,t])=>[p,t*PL[p].price/10]).sort((a,b)=>b[1]-a[1])[0];
  M.append($('div','answer',[10,20].map(x=>{const q=plan(x);return q&&$('section','',$('h2','',`Best value for $${x} a month`),$('p','big',link(UP+'subscriptions.html#show='+q[0],PL[q[0]].name)),$('p','',`${money(PL[q[0]].price)} a month. To build, use `,$('b','',m.name),`, ${m.dims.building.set.split(', ').pop()}.`),$('p','',$('b','',`About ${about(q[1])} tasks`),' a month'))})),
   $('p','sm mut',`Of the plans that we measured, for building tasks. For reviews, sort by the Reviewing column. `,near?`Its building score is too close to call against ${y.name}, and $10 buys about ${Math.round(T(m)/T(y))} times as many tasks. `:'',kind('estimate')))}
 M.append($('p','sm mut',`Updated on ${day(D.updated)} ${D.updated.slice(0,4)}. `,link('#changes','What changed'),'. ',link('#new','New and free models'),'.'),head,box);
 const go=()=>{store.set(f);draw()},okp=p=>(!f.max||sure(PL[p])&&PL[p].price<=+f.max)&&(!f.plan||p===f.plan);
 const val=m=>{if(!m.tasks)return null;const e=Object.entries(m.tasks.by).filter(([p])=>okp(p));if(!e.length)return null;const mx=Math.max(...e.map(x=>x[1])),b=e.filter(x=>x[1]>=.97*mx).sort((a,b)=>(PL[a[0]].price-PL[b[0]].price)*(f.max==='20'?-1:1))[0];return{s:b[1],plan:b[0],firm:m.tasks.firm}};
 const get=(m,k)=>k==='tasks'?val(m):m.dims[k]||null;
 function draw(){
  const n=Object.keys(f).filter(k=>k!=='sort').length,s=menu(f,()=>{open=true;go()}),dt=$('details','filters');dt.open=open;dt.ontoggle=()=>{if(dt.isConnected)open=dt.open};
  dt.append($('summary','','Filters'+(n?` (${n} in use)`:'')),$('div','fgrid',s('max','Monthly price',PRICES),
   s('plan','Subscription',[['','Any subscription'],...D.plans.filter(p=>!p.payg).map(p=>[p.id,pn(p.id)])]),s('cls','Free or paid',[['','Free and paid'],['free','Free models'],['paid','In a paid plan']]),
   s('fam','Model family',[['','All families'],['claude','Claude'],['deepseek','DeepSeek'],['kimi','Kimi'],['glm','GLM'],['gpt','GPT'],['minimax','MiniMax'],['other','Other']]),
   s('cert','Scores',[['','All scores'],['firm','No early scores']]),check(f,()=>{open=true;go()},'api','Show API prices')),n?btn('Clear filters',()=>{f=f.sort?{sort:f.sort}:{};go()}):'');
  head.replaceChildren($('ul','views',VIEWS.map(([t,v])=>{const on=same(v,f),b=btn(t,()=>{f=on?{}:{...v};go()});b.setAttribute('aria-pressed',on);return $('li','',b)})),dt);
  const k=f.sort||'building',see=(m,d)=>{const x=get(m,d);return x&&(f.cert!=='firm'||x.firm)?x:null};
  const l=D.models.filter(m=>(f.cls==='free'?m.free||m.offer||m.incl.length:f.cls==='paid'?!m.free:true)&&(!f.fam||m.fam===f.fam)&&(m.free?!f.plan&&(f.cls==='free'||!f.max):f.cls==='free'&&!f.plan&&!f.max||m.where.some(okp))&&(m.route||DIM.some(([d])=>see(m,d))));
  const o=m=>{const x=see(m,k);return x?x.firm?0:1:2};l.sort((a,b)=>o(a)-o(b)||(see(b,k)?.s||0)-(see(a,k)?.s||0)||a.name.localeCompare(b.name));
  if(!l.length)return box.replaceChildren($('p','msg','Too little data. No model fits these filters.'));
  const cols=[...DIM,['tasks','Tasks for $10']],best={},tops={},mxT=Math.max(...l.map(m=>see(m,'tasks')?.s||0));for(const[d]of cols){const v=l.map(m=>see(m,d)).filter(x=>x),w=v.filter(x=>x.firm).sort((a,b)=>b.s-a.s);if(w.length>1)best[d]=w[0].s;if(d==='tasks'){if(w.length>1&&w.length===v.length)tops[d]=[w[0]]}else if(w.length>1){const i=w.findIndex(x=>x!==w[0]&&!w[0].close.includes(x.id));tops[d]=i<0?w:w.slice(0,i)}}
  const cell=(m,d)=>{const x=see(m,d);if(!x)return d==='tasks'&&m.free?$('span','v nil','Free'):$('span','v nil','–');
   return[$('span','v'+(x.firm?tops[d]?.some(t=>t===x||t.id&&t.id===x.id||d==='tasks'&&t.s===x.s)?' best':'':' early'),d==='tasks'?about(x.s):x.s),x.firm?'':$('span','ea','early'),bar(d==='tasks'?x.s/mxT*100:(x.s-1200)/4,(m.from>20?' dear':'')+(x.firm?'':' early')),d==='tasks'&&f.api&&m.api?$('div','sm mut',`API $${m.api.toFixed(2)} each`):'']};
  const plan=m=>{if(m.free)return $('div','sm mut','Free in OpenCode today');if(m.incl.length&&!m.tasks)return $('div','sm mut','No extra cost in '+[...new Set(m.incl.map(p=>PL[p].name.replace(/ (Plus|Lite|Pro)$/,'')))].join(' and '));const v=val(m),w=m.where.filter(okp).sort((a,b)=>sure(PL[b])-sure(PL[a])||PL[a].price-PL[b].price),p=v?v.plan:w[0];const a=p?link(UP+'subscriptions.html#show='+p,tag(p)+(sure(PL[p])?', '+money(PL[p].price):'')):null;const s=m.route?$('div','sm mut',routeStatus(m)):null;return [m.offer?$('div','sm mut','Free offer in OpenCode, or'):null,a,s]};
  const tj=DIM.some(([d])=>d===k)?k:'building',times=l.some(m=>see(m,tj)?.time);
  const tc=m=>{const t=see(m,tj)?.time;return $('td','',t?[$('span','v',t.x.toFixed(1)+'×'),$('div','sm mut',`${t.lo.toFixed(1)}–${t.hi.toFixed(1)}`),$('div','sm mut',pl(t.n,'task'))]:$('span','v nil','–'))};
  const lim=more||l.length<=10?l:l.slice(0,8),tb=$('tbody');
  lim.forEach(m=>{const on=shown.has(m.key),b=btn('',()=>{on?shown.delete(m.key):shown.add(m.key);draw()},'nmb');b.append($('h3','',m.name));b.setAttribute('aria-expanded',on);
   tb.append($('tr','m',$('td','a',b,plan(m)),cols.map(([d])=>$('td','',cell(m,d))),times?tc(m):''));if(on){const td=$('td','',detail(m));td.colSpan=cols.length+1+(times?1:0);tb.append($('tr','det',td))}});
  const th=([d,t])=>{const h=$('th','',btn(t,()=>{f={...f,sort:d};if(d==='building')delete f.sort;go()}));h.scope='col';if(d===k)h.setAttribute('aria-sort','descending');return h};
  box.replaceChildren(best[k]==null?$('p','msg','Too little data to rank. Fewer than two models here have 12 or more duels in this column.'):'',
   $('p','sm how',LINE),$('table',times?'st timed':'st',$('colgroup','',$('col','a'),cols.map(()=>$('col')),times?$('col'):''),$('thead','',$('tr','',$('th','',$('span','sm mut','Tap a model for details')),cols.map(th),times?$('th','',$('span','th',`Task time, ${DIM.find(([d])=>d===tj)[1].toLowerCase()}`)):'')),tb),
   l.length>lim.length?btn(`Show all ${l.length} models`,()=>{more=true;draw()},'all'):'',
   $('p','key',$('span','',$('i','k1'),'Best. A shared mark means too close to call.'),$('span','',$('i','k3'),'Measured only in a plan above $20'),$('span','',f.cert==='firm'?'– No firm score':'– Not measured yet')),
   $('p','sm mut','Early means fewer than 12 duels, or fewer than 12 measured tasks. Early scores come last and get no mark. Score bars start at 1200.'),$('p','sm mut','Tasks for $10 are building tasks in the plan under the name. No task count is marked as best while one of them is early. ',kind('estimate')),times?$('p','sm mut','Task time is the time that the model works on a task, as a multiple of the average: 0.5× is twice as fast. The range shows how sure we are. Command and test time is not counted. It is never part of the score.'):'',$('p','sm mut',METHOD))}
 function detail(m){const o=$('div','in');
  if(m.route)o.append($('div','', $('h4','', m.route), $('p','sm mut', m.work?`${nf(m.work.pass)} passes of ${nf(m.work.n)} runs, ${day(m.work.from)} to ${day(m.work.to)}.`:'Not tested yet.')));
  for(const[d,n]of ALL){const s=m.dims[d];if(!s)continue;o.append($('div','',$('h4','',`${n}: ${s.s}${s.firm?'':', early'}`),$('p','sm',`Likely between ${s.lo} and ${s.hi}. ${pl(s.n,'duel')}: ${s.w} won, ${s.t} tied, ${s.l} lost.`),$('p','sm mut','Tested as: '+s.set),s.time?$('p','sm mut',`Task time ${s.time.x.toFixed(2)}× the average, likely ${s.time.lo.toFixed(2)} to ${s.time.hi.toFixed(2)}, from ${pl(s.time.n,'task')}.`):'',s.via?.length?$('p','sm mut',`Tested through ${s.via.join(', ')}, last on ${day(s.to)}.`):'',
    s.more.length?$('details','more',$('summary','','Other settings'),$('ul','plist',s.more.map(x=>$('li','',$('span','',x.set),$('span','',`${x.s}, ${pl(x.n,'duel')}`))))):''))}
  o.append(m.tasks?$('div','',$('h4','','Building tasks for $10'),$('ul','plist',Object.entries(m.tasks.by).sort((a,b)=>b[1]-a[1]).map(([p,t])=>$('li','',link(UP+'subscriptions.html#show='+p,`${PL[p].name}, ${money(PL[p].price)}`),$('span','','about '+about(t))))),$('p','sm mut',`From ${pl(m.tasks.n,'measured task')}.`)):$('div','',$('h4','','Tasks for $10'),$('p','sm',m.free?'Free today. A free offer has limits and can stop at any time.':'Not measured yet.')));
  if(f.api&&m.api)o.append($('div','',$('h4','','API price'),$('p','sm',`$${m.api.toFixed(2)} for one accepted building task, without later repairs.`)));return o}
 news();onhashchange=()=>{if(jump())return;f=store.get();draw()};draw();foot();jump()}

/* ---------- new and free models, and what changed ---------- */
function jump(){const id=location.hash.slice(1),e=(id==='new'||id==='changes')&&document.getElementById(id);if(e)e.scrollIntoView();return!!e}
function news(){const names=Object.fromEntries(ALL),score=e=>{const s=Object.entries(e.score).filter(([j])=>names[j]);return s.length?s.map(([j,[v,firm]])=>`${names[j]} ${v}${firm?'':', early'}`).join('. '):'No score yet'};
 const bare=D.free.filter(e=>!Object.keys(e.score).length).map(e=>e.name),train=[D.models.some(m=>m.key==='beam-1.0-contributor'&&m.incl.length)&&'Beam 1.0',D.free.some(e=>e.id==='iceman-free')&&'Iceman'].filter(Boolean);
 const list=(t,l,date)=>l.length?$('div','',$('h3','',t),$('ul','plist',l.map(e=>$('li','',$('span','',$('b','',e.name),date?`, ${day(e.released)}`:''),$('span','',score(e)))))):'';
 const incl=D.models.filter(m=>m.incl.length).map(m=>$('p','sm',$('b','',m.name),` costs nothing extra inside ${[...new Set(m.incl.map(p=>PL[p].name.replace(/ (Plus|Lite|Pro)$/,'')))].join(' and ')}.`,$('span','mut',` ${D.incl.src}, ${day(D.incl.date)}.`)));
 const a=$('section','news',$('h2','','New and free models'),$('div','cols',$('div','',list('Free in OpenCode today',D.free.filter(e=>Object.keys(e.score).length)),bare.length?$('p','sm','Also free: '+bare.join(', ')+'.'):''),list('New models with a score',D.new,true)),incl,train.length?$('p','sm',`${train.join(' and ')}: a limited-time offer that uses your prompts for training.${train.includes('Beam 1.0')?' Beam 1.0 is not available in some regions.':''}`):'',$('p','sm mut','A free offer has limits and can stop at any time. Some free offers train on your prompts.'),$('p','sm mut',`Free list: opencode.ai/inference/v1/models, ${day(D.today)}.`));a.id='new';
 const c=$('section','news',$('h2','','What changed'),D.log.map(e=>$('details','',$('summary','',`${day(e.date)} ${e.date.slice(0,4)}`),$('ul','',e.lines.map(x=>$('li','',x))))),$('p','sm',link(UP+'feed.xml','Feed of changes')));c.id='changes';c.querySelector('details').open=true;M.append(a,c)}

const tok=v=>v>=1e9?about(v/1e8)/10+' billion':about(v/1e6)+' million';
const speed=p=>$('details','more',$('summary','',`Speed of ${p.speed[0].name}: first token after ${p.speed[0].first} s, ${p.speed[0].tps} tokens a second`),$('ul','plist',p.speed.map(v=>$('li','',$('span','',v.name),$('span','',`${v.first} s${v.lo<v.hi?` (${v.lo} to ${v.hi} by day)`:''}, ${v.tps} tokens a second`)))),
 $('p','sm mut',kind('measured'),` through ${p.id.startsWith('kodo')?'OpenKodo':pn(p.id)}, ${day(p.speed[0].from)} to ${day(p.speed[0].to)}. The typical day; speed changes with the load of the server.`));

/* ---------- subscriptions: the approved design ---------- */
function subs(){let f=store.get();const show=f.show;delete f.show;
 const RK=new Set(D.models.filter(x=>x.route).map(x=>x.key));
 const T=[['','Main model'],['deepseek-v4.1-flash-1214','DeepSeek V4.1 Flash'],['k3.2-flash','Kimi K3.2 Flash'],['haiku','Claude Haiku']],go1=PL.go.models['deepseek-v4.1-flash-1214'];
 M.append($('h1','','AI coding models: what does a plan buy?'),$('p','lede',`A plan sells a budget, not tasks. We count how many coding tasks that budget finishes. OpenCode Go at $10 a month finishes about ${about(go1.month)} tasks with DeepSeek V4.1 Flash.`));
 const box=$('div'),top=$('div','fgrid');M.append(top,$('p','key',$('span','',kind('published'),'from the vendor'),$('span','',kind('measured'),'from our meter'),$('span','',kind('estimate'),'calculated from the other two')),box);
 const go=()=>{store.set(f);draw()};
 const draw=()=>{const s=menu(f,go);top.replaceChildren(s('model','Count tasks with',T),s('max','Monthly price',PRICES),s('sort','Sort by',[['','Tasks for $10'],['price','Monthly price'],['tasks','Tasks in a month']]),check(f,go,'api','Show pay-as-you-go API'));
  const get=p=>{const m=p.models[f.model||p.std];return m&&m.ten&&(sure(p))?m:null},l=D.plans.filter(p=>p.payg?f.api:!f.max||sure(p)&&p.price<=+f.max),mx=Math.max(...l.map(p=>get(p)?.ten||0));
  const key={price:p=>sure(p)?p.price:1e9,tasks:p=>-(get(p)?.month||0)}[f.sort]||(p=>-(get(p)?.ten||0));l.sort((a,b)=>(get(a)?0:1)-(get(b)?0:1)||(!f.sort&&get(a)&&Math.abs(get(a).ten/get(b).ten-1)<.03?a.price-b.price:key(a)-key(b))||a.price-b.price);
  box.replaceChildren(...l.map(p=>{const m=get(p),mn=f.model||p.std,rts=D.models.filter(x=>x.route&&x.where.includes(p.id)),others=Object.entries(p.models).filter(([k])=>k!==mn&&!RK.has(k)&&(!['sonnet','opus'].includes(k)||p.id==='claude')).sort((a,b)=>(b[1].month||0)-(a[1].month||0));
   const e=$('section','plan',$('div','',$('h3','',p.name),sure(p)?[$('p','',$('span','big',p.payg?'No monthly price':money(p.price)),p.payg?'':' a month'),$('p','sm mut',kind('published'),` ${day(p.priceDate)}, ${p.src}`)]:$('p','',$('b','','Price not confirmed')),
     !p.payg&&D.models.some(x=>x.where.includes(p.id))?$('p','go',link(UP+'index.html#plan='+p.id,'See the scores of its models')):''),
    m?$('div','',$('p','',$('b','',about(m.ten)+' tasks for $10'),' with '+D.names[mn]),bar(m.ten/mx*100,mn==='sonnet'?' dear':''),
      $('p','',m.month&&!p.payg?`About ${about(m.month)} tasks a month. `:'',m.n<12?`Early: only ${m.n} measured tasks. `:'',kind('estimate')),
      !f.model&&p.volume?$('p','sm',$('b','',`About ${tok(p.volume.month)} tokens a month`),`, if ${p.volume.cache}% of the input comes from the cache. `,kind('estimate')):'',
      m.budget?$('p','sm','Budget: ',$('b','',p.window&&p.window!=='monthly'?`$${nf(p.windowUsd)} a week`:`$${nf(m.budget)} a month`),p.window?(p.id==='opendesign'?' at the 1x rate. ':'. '):` of ${D.names[mn]}. `,kind(p.budgetKind),` ${day(p.budgetDate)}`):'',
      others.length?$('details','more',$('summary','','Also in this plan: '+others.map(([k])=>D.names[k]).join(', ')),$('ul','plist',others.map(([k,v])=>$('li','',$('span','',D.names[k]),$('span','',v.month?`about ${about(v.month)} tasks a month${v.n<12?', early':''}`:'not measured'))))):'')
     :$('div','empty',$('b','',sure(p)?'Not measured. ':'Not ranked. '),!sure(p)?'We have not confirmed this price on the page of the vendor.':f.model?`No task count for ${D.names[f.model]} in this plan.`:'No task count for this plan.',
       p.windowUsd>0?$('p','sm',`Measured budget: ${money(p.windowUsd)} ${p.window==='monthly'?'a month':p.window==='5h'?'per five hours':'a week'}, ${day(p.budgetDate)}.`):''),
    $('div','',$('p','limh','Limits'),$('dl','lim',p.limits.map(([a,b])=>[$('dt','',a),$('dd','',b)])),$('p','sm mut',kind('published'),` ${p.limitSrc}, ${day(p.priceDate)}`),$('p','sm',$('b','',p.first)),p.speed?speed(p):'',p.data?$('details','more',$('summary','','Training and data retention'),$('dl','lim',$('dt','','Training'),$('dd','',p.data.train),$('dt','','Kept'),$('dd','',p.data.keep)),$('p','sm mut',kind('published'),` ${p.data.src}, ${day(p.data.date)}`)):'',$('p','sm',p.note)),
     rts.length?$('div','', $('p','sm mut','Exact route'), $('ul','plist',rts.map(x=>$('li','', $('span','',x.route), $('span','',routeStatus(x)))))):'');e.id='p-'+p.id;return e}))};
 onhashchange=()=>{f=store.get();const s=f.show;delete f.show;draw();if(s)document.getElementById('p-'+s)?.scrollIntoView()};draw();
 if(D.untested?.length)M.append($('h2','','Not tested by us'),$('p','','Published prices and limits.'),...D.untested.map(u=>$('section','plan',$('div','',$('h3','',u.name),$('p','sm mut',kind('published'),` ${day(u.date)}, ${u.src}`)),$('div','',$('dl','lim',u.tiers.map(([a,b])=>[$('dt','',a),$('dd','',b)]))),$('div','',$('p','sm',u.note)))));
 const q=D.mult;M.append($('h2','','When the advertised dollars hold for one model'),$('p','',`OpenDesign Go advertises $${q.adv} of use in 7 days. The plan counts each model at its own rate. ${q.rows[0][0]} counts at only ${q.rows[0][1]}x, so it gets the full $${q.adv}. At the normal rate of 1x, we measured about $${nf(q.week)} a week.`),
  $('div','adv',q.rows.map(([n,m,v])=>{const i=$('i'),pc=Math.min(100,v/q.adv*100);i.style.width=`calc(${pc}% + 2px)`;const b=$('b','','$'+(v<10?v.toFixed(1):nf(v)));if(pc>18)b.style.color='var(--bg)';else b.style.left=pc+'%';return[$('div','',n,$('small','mut',` ${m}x`)),$('div','tr',i,b)]})),
  $('p','sm mut',`The dashed frame is the advertised $${q.adv}. The bar is the use that you get in 7 days. `,kind('published'),` rates, ${q.src}, ${day(q.date)}. `,kind('measured'),` weekly budget.`),
  $('p','','OpenCode Go and OpenKodo also give a different amount for each model. Their price pages show the amount for each model.'));
 foot();if(show)document.getElementById('p-'+show)?.scrollIntoView()}
({front,scores,subs})[page]();
