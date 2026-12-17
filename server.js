// ميدان التحدي: خادم اللعبة. لا يحتاج أي مكتبات خارجية.
'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto');
const defaults=require('./questions');
const PORT=+process.env.PORT||8080, PIN=process.env.ADMIN_PIN||'', nrm=s=>String(s??'').trim().replace(/[٠-٩]/g,d=>d.charCodeAt(0)-1632).replace(/[۰-۹]/g,d=>d.charCodeAt(0)-1776), DATA=path.join(__dirname,'data');
const S=new Map(), conns=new Map(); // code -> session, code -> Set(conn)
const rid=n=>crypto.randomBytes(n||9).toString('base64url');
const shuffle=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const str=(v,n)=>String(v??'').replace(/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n);
const int=(v,lo,hi,d)=>{v=Math.round(+v);return Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d};
const norm=s=>String(s||'').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي')
  .replace(/رضي الله عنه(ما|م|ا)?|عليه السلام|رحمه الله/g,' ').replace(/[^\u0621-\u064A0-9a-zA-Z ]/g,' ').split(/\s+/).filter(Boolean).map(w=>w.length>3&&w.startsWith('ال')?w.slice(2):w).join(' ').toLowerCase();

/* ---------- الإعدادات ---------- */
const COLORS=['#4F6B3A','#B4532A','#2F5573','#B98520','#7A3F5B','#2F7A72'], ICONS=['palm','cup','tent','dallah','fire','star'];
const TOOLS=()=>({
 steal:{on:true,uses:2,cost:0,amount:200}, deduct:{on:false,uses:2,cost:100,amount:200}, bet:{on:true,uses:3,cost:0,amount:500},
 shield:{on:true,uses:2,cost:50,amount:0}, freeze:{on:false,uses:1,cost:150,amount:0}, duel:{on:false,uses:2,cost:0,amount:200},
 golden:{on:true,uses:1,cost:0,amount:0}, rescue:{on:true,uses:2,cost:0,amount:50}});
const TNAME={steal:'سرقة النقاط',deduct:'الخصم',bet:'مضاعفة الرهان',shield:'الدرع',freeze:'التجميد',duel:'المواجهة',golden:'الفرصة الذهبية',rescue:'الإنقاذ'};
const MISSIONS=[
 {k:'streak',t:'أجيبوا إجابات صحيحة كاملة في 3 أسئلة متتالية',n:3},{k:'fastest',t:'كونوا أسرع مجموعة تجيب صح في سؤالين',n:2},
 {k:'betwin',t:'اكسبوا رهانًا بـ 200 نقطة أو أكثر',n:1,tool:'bet'},{k:'duelwin',t:'اكسبوا مواجهة مباشرة',n:1,tool:'duel'},
 {k:'stealwin',t:'انجحوا في سرقة نقاط من منافس',n:1,tool:'steal'},{k:'block',t:'صدّوا هجمة بالدرع',n:1,tool:'shield'},
 {k:'order',t:'رتبوا أو اربطوا سؤالًا كاملًا بلا أي خطأ',n:1},{k:'clean',t:'أجيبوا صح في 4 أسئلة بدون أي ورقة هجوم',n:4}];
const OFF=['steal','deduct','freeze','duel'];

function create(b={}){
 let code;do code=String(crypto.randomInt(1000,10000));while(S.has(code));
 const bank=validBank(b.bank)||defaults(), n=int(b.teams?.length||b.count,2,6,3);
 const s={code,admin:rid(18),display:rid(12),created:Date.now(),touched:Date.now(),name:str(b.name,60)||'ميدان التحدي',
  set:{mode:'speaker',tacticsTime:25,rescueTime:15,start:500,ranks:'always',order:'random',secret:true,box:true,blitz:true,blitzTime:60,review:false,reward:300,protectLast:true,tools:TOOLS()},
  teams:[],players:{},bank,imgs:{},phase:'lobby',paused:0,round:-1,cur:null,ledger:[],log:[],used:{},boxDone:false,blitzDone:false,seq:1};
 const base=['المجموعة الأولى','المجموعة الثانية','المجموعة الثالثة','المجموعة الرابعة','المجموعة الخامسة','المجموعة السادسة'];
 for(let i=0;i<n;i++){const t=b.teams?.[i]||{};s.teams.push({id:'t'+(i+1),name:str(t.name,24)||base[i],color:/^#[0-9a-f]{6}$/i.test(t.color)?t.color:COLORS[i],icon:ICONS.includes(t.icon)?t.icon:ICONS[i],speaker:null,uses:{},secret:null,shield:-1,frozenAt:-9,st:{streak:0,fastest:0,clean:0}})}
 if(b.imgs&&typeof b.imgs==='object')for(const[k,v]of Object.entries(b.imgs))if(/^i[\w-]{6,20}$/.test(k)&&okImg(v))s.imgs[k]=v;
 S.set(code,s);conns.set(code,new Set());log(s,'أُنشئت المسابقة');deal(s);save(s);return s}
const okImg=v=>typeof v==='string'&&v.length<900000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
const ch=q=>q.kind==='mcq'||(q.kind==='clues'&&!!q.opts);
const KINDS=['hunt','mcq','tf','order','match','text','clues','error'];
function cleanQ(q,id){
 const k=KINDS.includes(q.kind)?q.kind:'mcq',o={id,r:str(q.r,20),kind:k,points:int(q.points,0,2000,100),level:int(q.level,1,4,1),text:str(q.text,600),answer:str(q.answer,400),explain:str(q.explain,600),source:str(q.source,300),bonus:str(q.bonus,120),
  hints:(Array.isArray(q.hints)?q.hints:[]).slice(0,4).map(x=>str(x,160)).filter(Boolean),time:q.time?int(q.time,5,600,0):0,draft:!!q.draft,emoji:str(q.emoji,40),focus:Array.isArray(q.focus)?[int(q.focus[0],0,100,50),int(q.focus[1],0,100,50)]:null,zm:Array.isArray(q.zm)?[Math.min(20,Math.max(1,+q.zm[0]||4)),Math.min(10,Math.max(1,+q.zm[1]||2))]:null,
  scene:['salah','zahrawi','fatih','idrisi'].includes(q.scene)?q.scene:'',img:/^([pz]-[\w-]+\.jpg|i[\w-]{6,20})$/.test(q.img||'')?q.img:''};
 if(k==='mcq'||(k==='clues'&&q.opts?.length)){o.opts=(q.opts||[]).slice(0,6).map(x=>str(x,140));o.a=int(q.a,0,5,0)}
 if(k==='tf')o.a=q.a?1:0;
 if(k==='order')o.items=(q.items||[]).slice(0,8).map(x=>str(x,120)).filter(Boolean);
 if(k==='match')o.pairs=(q.pairs||[]).slice(0,7).map(p=>[str(p?.[0],120),str(p?.[1],120)]).filter(p=>p[0]&&p[1]);
 if(k==='text'||k==='clues')o.accepts=(q.accepts||[]).slice(0,20).map(x=>str(x,80)).filter(Boolean);
 if(k==='clues')o.clues=(q.clues||[]).slice(0,3).map(x=>str(x,240));
 if(k==='hunt'&&!o.text)o.text='وين هذا؟ جيبوا الطلب بسرعة!';
 const ready=o.text&&(k==='mcq'?o.opts.filter(Boolean).length>1&&!!o.opts[o.a]:k==='order'?o.items.length>1:k==='match'?o.pairs.length>1:k==='clues'?o.clues.filter(Boolean).length===3&&(o.answer||o.accepts.length):k==='tf'?true:k==='hunt'?!!(o.img||o.text):!!(o.answer||o.accepts?.length));
 if(!ready)o.draft=true;return o}
function cleanR(r,id){return{id,name:str(r.name,50)||'جولة',kind:KINDS.includes(r.kind)?r.kind:'mcq',desc:str(r.desc,200),scoring:['flat','time','rank','clues'].includes(r.scoring)?r.scoring:'flat',time:int(r.time,5,600,30),count:int(r.count,1,30,3),on:r.on!==false}}
function validBank(b){try{if(!b||!Array.isArray(b.rounds)||!Array.isArray(b.questions)||!b.rounds.length)return null;
 return{rounds:b.rounds.slice(0,40).map(r=>cleanR(r,/^[\w-]{1,20}$/.test(r.id)?r.id:'r'+rid(5))),questions:b.questions.slice(0,600).map(q=>cleanQ(q,/^[\w-]{1,20}$/.test(q.id)?q.id:'q'+rid(5))),
 blitz:(b.blitz||[]).slice(0,200).map((x,i)=>({id:'b'+i,t:str(x.t,160),c:str(x.c,60),w:str(x.w,60)})).filter(x=>x.t&&x.c&&x.w)}}catch{return null}}
function deal(s){const pool=shuffle(MISSIONS.filter(m=>!m.tool||s.set.tools[m.tool].on));s.teams.forEach((t,i)=>{const m=pool[i%pool.length];t.secret={k:m.k,t:m.t,n:m.n,p:0,done:false}})}
function log(s,t,k){s.log.push({at:Date.now(),t,k:k||''});if(s.log.length>400)s.log.shift()}

/* ---------- الدفتر: كل حركة نقاط عملية قابلة للإلغاء ---------- */
const T=(s,id)=>s.teams.find(t=>t.id===id), team=(s,id)=>T(s,id)?.name||'';
function scores(s,upto){const o={};s.teams.forEach(t=>o[t.id]=s.set.start);for(const e of s.ledger){if(upto!=null&&e.id>=upto)break;if(!e.undone)for(const k in e.d)if(k in o)o[k]=Math.max(0,o[k]+e.d[k])}return o}
function post(s,label,d,x={}){for(const k in d)if(!d[k])delete d[k];if(!Object.keys(d).length&&!x.use)return null;const e={id:s.seq++,at:Date.now(),label,d,run:s.cur?.run||null,undone:false,...x};s.ledger.push(e);return e}
function undo(s,id){const e=s.ledger.find(e=>e.id===id);if(!e||e.undone)return;e.undone=true;if(e.use){const t=T(s,e.use.t);if(t)t.uses[e.use.k]=Math.max(0,(t.uses[e.use.k]||0)-1)}log(s,'أُلغيت عملية: '+e.label,'undo')}
const left=(s,t,k)=>Math.max(0,s.set.tools[k].uses-(t.uses[k]||0));

/* ---------- سير السؤال ---------- */
const roundQ=(s,r)=>s.bank.questions.filter(q=>q.r===r.id&&!q.draft);
const onRounds=s=>s.bank.rounds.map((r,i)=>({r,i})).filter(x=>x.r.on&&roundQ(s,x.r).length);
const R=s=>s.bank.rounds[s.round];
function setPhase(s,p,sec){s.phase=p;s.paused=0;clearTimeout(s._t);s._t=null;s.start=Date.now();s.total=sec?sec*1000:0;s.deadline=sec?Date.now()+sec*1000:0;arm(s)}
function arm(s){clearTimeout(s._t);if(s.deadline&&!s.paused)s._t=setTimeout(()=>{try{timeout(s)}catch(e){console.error(e)}push(s)},Math.max(0,s.deadline-Date.now())+120);
 clearTimeout(s._c);if(s.phase==='question'&&s.cur?.kind==='clues'&&!s.paused&&s.cur.clue<2){const at=s.start+(s.total/3)*(s.cur.clue+1);s._c=setTimeout(()=>{if(s.phase==='question'&&s.cur){s.cur.clue++;arm(s);push(s)}},Math.max(0,at-Date.now()))}}
function timeout(s){({tactics:openQ,question:closeQ,rescue:endRescue,box:closeBox,blitz:endBlitz}[s.phase]||(()=>{}))(s)}
function goRound(s,i){s.round=i;s.cur=null;s.usedInRound=0;setPhase(s,'intro');log(s,'بدأت جولة: '+R(s).name)}
function nextQ(s,qid){
 const r=R(s);let q=qid&&s.bank.questions.find(q=>q.id===qid);
 if(!q){const pool=roundQ(s,r).filter(q=>!s.used[q.id]);if(!pool.length||s.usedInRound>=r.count)return board(s);q=s.set.order==='random'?pool[crypto.randomInt(pool.length)]:pool[0]}
 if(q.draft)return;
 s.used[q.id]=1;s.usedInRound=(s.usedInRound||0)+1;
 const c=s.cur={run:rid(6),qid:q.id,kind:q.kind,q:JSON.parse(JSON.stringify(q)),cards:{},ans:{},draft:{},votes:{},clue:0,events:[],res:null,rescue:{},frozen:[],scoring:r.scoring,no:(s.no=(s.no||0)+1),snap:s.teams.map(t=>[t.id,JSON.stringify(t.secret),t.shield])};
 if(ch(q))c.perm=shuffle(q.opts.map((o,i)=>i).filter(i=>q.opts[i]));
 if(q.kind==='order'){do c.perm=shuffle(q.items.map((_,i)=>i));while(c.perm.every((v,i)=>v===i))}
 if(q.kind==='match')c.perm=shuffle(q.pairs.map((_,i)=>i));
 const any=Object.entries(s.set.tools).some(([k,v])=>v.on&&k!=='rescue');
 any&&q.kind!=='hunt'?setPhase(s,'tactics',s.set.tacticsTime):openQ(s)}
function play(s,t,k,o){ // ورقة تكتيكية
 const c=s.cur,tool=s.set.tools[k];if(s.phase!=='tactics'||!c||!tool||!tool.on||k==='rescue')return'الأوراق مقفلة الآن';
 const mine=c.cards[t.id]=c.cards[t.id]||[];
 if(mine.some(m=>m.k===k)){c.cards[t.id]=mine.filter(m=>m.k!==k);return}
 if(mine.length>=2)return'ورقتان كحد أقصى في السؤال';
 if(left(s,t,k)<1)return'خلصت مرات هذه الورقة';
 if(OFF.includes(k)&&mine.some(m=>OFF.includes(m.k)))return'ورقة هجوم واحدة في السؤال';
 if((k==='bet'&&mine.some(m=>m.k==='golden'))||(k==='golden'&&mine.some(m=>m.k==='bet')))return'الرهان والفرصة الذهبية لا يجتمعان';
 const sc=scores(s),spent=mine.reduce((a,m)=>a+s.set.tools[m.k].cost+(m.k==='bet'?m.amt:0),0),m={k};
 if(OFF.includes(k)){const g=T(s,o.target);if(!g||g===t)return'اختاروا مجموعة منافسة';
  if(k!=='duel'){
   if(s.set.protectLast&&s.teams.length>2){const v=Object.values(sc),mn=Math.min(...v);if(sc[g.id]===mn&&v.filter(x=>x===mn).length===1)return'المركز الأخير محمي من الهجوم'}
   if(Object.entries(c.cards).some(([i,a])=>i!==t.id&&a.some(m=>m.target===g.id&&m.k!=='duel')))return'هذه المجموعة عليها هجمة في هذا السؤال';
   if(k==='freeze'&&g.frozenAt===c.no-1)return'لا يمكن تجميد المجموعة مرتين متتاليتين'}
  m.target=g.id}
 if(k==='bet'){m.amt=int(o.amt,50,tool.amount,0);if(!m.amt)return'حددوا قيمة الرهان'}
 if(spent+tool.cost+(m.amt||0)>sc[t.id])return'نقاطكم لا تكفي';
 mine.push(m)}
function openQ(s){
 const c=s.cur;if(!c)return;
 const ev=(t,k,a,b)=>{c.events.push({t,k,a,b});log(s,t,'tool')};
 const each=k=>s.teams.flatMap(t=>(c.cards[t.id]||[]).filter(m=>m.k===k).map(m=>[t,m]));
 for(const[t,m]of each('shield')){t.uses.shield=(t.uses.shield||0)+1;t.shield=s.round;post(s,t.name+' رفعت الدرع',{[t.id]:-s.set.tools.shield.cost},{use:{t:t.id,k:'shield'}});ev(`${t.name} رفعت الدرع لهذه الجولة`,'shield',t.id)}
 for(const k of['freeze','deduct','steal'])for(const[t,m]of each(k)){
  const g=T(s,m.target),tool=s.set.tools[k];t.uses[k]=(t.uses[k]||0)+1;t.hit=true;
  const blocked=g.shield===s.round;
  if(blocked){m.blocked=true;post(s,`${t.name}: ${TNAME[k]} على ${g.name} (صدّها الدرع)`,{[t.id]:-tool.cost},{use:{t:t.id,k}});ev(`درع ${g.name} صدّ هجمة ${t.name}!`,'block',g.id,t.id);mission(s,g,'block');continue}
  if(k==='freeze'){c.frozen.push(g.id);g.frozenAt=c.no;post(s,`${t.name} جمّدت ${g.name}`,{[t.id]:-tool.cost},{use:{t:t.id,k}});ev(`${t.name} جمّدت ${g.name} في هذا السؤال`,'freeze',t.id,g.id)}
  if(k==='deduct'){const x=Math.min(tool.amount,scores(s)[g.id]);post(s,`${t.name} خصمت ${x} من ${g.name}`,{[t.id]:-tool.cost,[g.id]:-x},{use:{t:t.id,k}});ev(`${t.name} خصمت ${x} نقطة من ${g.name}`,'deduct',t.id,g.id)}
  if(k==='steal'){post(s,`${t.name} استخدمت السرقة`,{},{use:{t:t.id,k}});ev(`${t.name} تحاول سرقة ${tool.amount} من ${g.name}`,'steal',t.id,g.id)}}
 for(const k of['duel','bet','golden'])for(const[t,m]of each(k)){t.uses[k]=(t.uses[k]||0)+1;if(k==='duel')t.hit=true;post(s,`${t.name} استخدمت ${TNAME[k]}`,{},{use:{t:t.id,k}});
  ev(k==='duel'?`مواجهة: ${t.name} ضد ${team(s,m.target)}`:k==='bet'?`${t.name} راهنت بـ ${m.amt}`:`${t.name} لعبت الفرصة الذهبية`,k,t.id,m.target)}
 // الأدوات المستخدمة هنا تبقى قابلة للإلغاء من السجل
 for(const t of s.teams){const sp=s.players[t.speaker];if(!sp||sp.team!==t.id||!online(s,t.speaker)){const p=Object.values(s.players).find(p=>p.team===t.id&&online(s,p.id));if(p&&(!sp||sp.team!==t.id||s.set.autoSpeaker!==false))t.speaker=p.id}}
 setPhase(s,'question',c.q.time||R(s)?.time||30)}
function heir(s,pid){const t=s.teams.find(t=>t.speaker===pid);if(!t||online(s,pid))return;const p=Object.values(s.players).find(p=>p.team===t.id&&online(s,p.id));if(p){t.speaker=p.id;log(s,`انتقل التحدث في ${t.name} إلى ${p.name}`);push(s)}}
const active=s=>s.teams.filter(t=>!s.cur.frozen.includes(t.id));
const members=(s,t)=>Object.values(s.players).filter(p=>p.team===t);
function canSend(s,p){const t=T(s,p.team);if(!t)return false;if(s.set.mode==='speaker')return t.speaker===p.id||!t.speaker;return true}
function shape(c,v){const q=c.q; // يتحقق من شكل الإجابة
 if(q.kind==='hunt')return null;if(ch(q)){v=+v;return c.perm.includes(v)?v:null}
 if(q.kind==='tf')return v===0||v===1?v:null;
 if(q.kind==='order'||q.kind==='match'){const n=c.perm.length;return Array.isArray(v)&&v.length===n&&new Set(v).size===n&&v.every(x=>Number.isInteger(x)&&x>=0&&x<n)?v:null}
 const a=str(v?.a??v,300);return a?{a,b:q.bonus?str(v?.b,200):''}:null}
function answer(s,p,v){
 const c=s.cur;if(!c||!['question','rescue'].includes(s.phase)||s.paused)return'انتهى وقت الإجابة';
 const now=Date.now();if(now>s.deadline+250)return'انتهى وقت الإجابة';
 const t=T(s,p.team);if(!t)return'اختر مجموعتك أولًا';if(c.frozen.includes(t.id))return'مجموعتكم مجمّدة في هذا السؤال';
 v=shape(c,v);if(v===null)return'أكملوا الإجابة أولًا';
 if(s.phase==='rescue'){if(c.rescue[t.id]!=='on')return'الإنقاذ غير مفعّل لمجموعتكم';if(!canSend(s,p))return'الإرسال للمتحدث الرسمي';
  if(ch(c.q)&&v===c.first[t.id].v)return'هذه إجابتكم الأولى، اختاروا غيرها';
  c.ans[t.id]={v,at:now,by:p.id,rescue:true,clue:c.clue};c.rescue[t.id]='sent';if(!Object.values(c.rescue).some(x=>x==='on'||x==='wait'))endRescue(s);return}
 if(c.ans[t.id])return'وصلت إجابة مجموعتكم، ولا يمكن تغييرها';
 if(s.set.mode==='vote'&&(ch(c.q)||c.q.kind==='tf')){
  const vs=c.votes[t.id]=c.votes[t.id]||{};vs[p.id]={v,at:now};
  const on=members(s,t.id).filter(m=>online(s,m.id));if(on.every(m=>vs[m.id]))tally(s,t,now)
 }else{if(!canSend(s,p))return'الإرسال للمتحدث الرسمي';c.ans[t.id]={v,at:now,by:p.id,clue:c.clue}}
 if(active(s).every(t=>c.ans[t.id]||!members(s,t.id).some(m=>online(s,m.id)))&&active(s).some(t=>c.ans[t.id]))closeQ(s)}
function tally(s,t,now){const c=s.cur,vs=Object.values(c.votes[t.id]||{});if(!vs.length||c.ans[t.id])return;const n={};vs.forEach(x=>{const k=x.v;(n[k]=n[k]||{c:0,at:x.at}).c++;n[k].at=Math.min(n[k].at,x.at)});
 const k=Object.keys(n).sort((a,b)=>n[b].c-n[a].c||n[a].at-n[b].at)[0];c.ans[t.id]={v:+k,at:Math.max(...vs.map(x=>x.at)),by:'vote',clue:c.clue}}
function grade(s,t){const c=s.cur,q=c.q,a=c.ans[t.id];if(!a)return 0;
 if(q.kind==='hunt')return 1;if(ch(q)||q.kind==='tf')return a.v===q.a?1:0;
 if(q.kind==='order')return a.v.filter((x,i)=>c.perm[x]===i).length/c.perm.length;
 if(q.kind==='match')return a.v.filter((x,i)=>c.perm[x]===i).length/c.perm.length;
 if(q.kind==='error')return null;
 const n=norm(a.v.a);return(q.accepts||[]).some(x=>norm(x)===n)?1:null}
function closeQ(s){
 const c=s.cur;if(!c||s.phase!=='question')return;
 active(s).forEach(t=>{if(s.set.mode==='vote')tally(s,t)});
 c.g={};c.b={};c.openedAt=s.start;c.totalMs=s.total;for(const t of s.teams){c.g[t.id]=c.frozen.includes(t.id)?0:grade(s,t);if(c.q.bonus&&c.ans[t.id]?.v?.b)c.b[t.id]=null}
 setPhase(s,'review');if(!s.set.review&&ready(s))settle(s)}
const ready=s=>{const c=s.cur;return s.teams.every(t=>c.g[t.id]!==null)&&Object.values(c.b).every(x=>x!==null)};
function settle(s,force){ // الإنقاذ ثم إعلان النتيجة
 const c=s.cur;if(!c||!['review','rescue'].includes(s.phase))return;if(!ready(s)){if(!force)return'صحّحوا كل الإجابات أولًا';for(const k in c.g)c.g[k]??=0;for(const k in c.b)c.b[k]??=0}
 if(!c.rescued&&s.set.tools.rescue.on&&['mcq','text','clues'].includes(c.q.kind)){c.rescued=true;
  const e=s.teams.filter(t=>c.ans[t.id]&&c.g[t.id]===0&&!c.frozen.includes(t.id)&&left(s,t,'rescue')>0);
  if(e.length){c.first={};e.forEach(t=>{c.rescue[t.id]='wait';c.first[t.id]=c.ans[t.id]});setPhase(s,'rescue',s.set.rescueTime);return}}
 finish(s)}
function useRescue(s,p,yes){const c=s.cur,t=T(s,p.team);if(s.phase!=='rescue'||!t||c.rescue[t.id]!=='wait'||!canSend(s,p))return'غير متاح';
 if(!yes){c.rescue[t.id]='no'}else{c.rescue[t.id]='on';t.uses.rescue=(t.uses.rescue||0)+1;post(s,`${t.name} استخدمت الإنقاذ`,{[t.id]:-s.set.tools.rescue.cost},{use:{t:t.id,k:'rescue'}});c.events.push({t:`${t.name} استخدمت الإنقاذ`,k:'rescue',a:t.id})}
 if(!Object.values(c.rescue).some(x=>x==='on'||x==='wait'))endRescue(s)}
function endRescue(s){const c=s.cur;if(s.phase!=='rescue')return;setPhase(s,'review');for(const id in c.rescue)if(c.rescue[id]==='sent')c.g[id]=grade(s,T(s,id));if(ready(s))finish(s)}
function finish(s){
 const c=s.cur,q=c.q,P=q.points,tl=s.set.tools,res=c.res={};
 const right=active(s).filter(t=>c.g[t.id]>=.99&&!c.ans[t.id].rescue).sort((a,b)=>c.ans[a.id].at-c.ans[b.id].at);
 for(const t of s.teams){
  const g=c.g[t.id]||0,a=c.ans[t.id],cards=c.cards[t.id]||[];let pts=0;
  if(a&&g>0){pts=P*g;if(c.scoring==='time')pts=P*g*(.5+.5*Math.max(0,1-(a.at-c.openedAt)/c.totalMs));
   if(c.scoring==='rank'&&g>=.99&&!a.rescue)pts=P*([1,.7,.5][right.indexOf(t)]??.4);
   if(q.kind==='clues')pts=P*[1,2/3,1/3][a.clue||0]*g;
   if(a.rescue)pts=pts*tl.rescue.amount/100;pts=Math.round(pts/10)*10}
  const gold=cards.some(m=>m.k==='golden')&&pts>0;
  post(s,`${t.name}: ${gold?'إجابة بالفرصة الذهبية':'إجابة السؤال'}`,{[t.id]:gold?pts*2:pts});
  if(c.b[t.id])post(s,`${t.name}: إضافة الإنجاز`,{[t.id]:100});
  const bet=cards.find(m=>m.k==='bet');if(bet){if(g>=.99){post(s,`${t.name} كسبت الرهان`,{[t.id]:bet.amt});if(bet.amt>=200)mission(s,t,'betwin')}else if(g<.5)post(s,`${t.name} خسرت الرهان`,{[t.id]:-bet.amt})}
  res[t.id]={g,pts:gold?pts*2:pts,ms:a?a.at-c.openedAt:null,v:a?a.v:null,rescue:!!a?.rescue,bonus:!!c.b[t.id]}}
 for(const t of s.teams)for(const m of c.cards[t.id]||[]){const g=T(s,m.target);
  if(m.k==='steal'&&!m.blocked){if(c.g[t.id]>=.99){const x=Math.min(tl.steal.amount,scores(s)[g.id]);post(s,`${t.name} سرقت ${x} من ${g.name}`,{[t.id]:x,[g.id]:-x});c.events.push({t:`${t.name} سرقت ${x} نقطة من ${g.name}!`,k:'steal',a:t.id,b:g.id,end:1});mission(s,t,'stealwin')}
   else{const x=Math.min(tl.steal.amount/2,scores(s)[t.id]);post(s,`فشلت سرقة ${t.name}، تعويض ${g.name}`,{[t.id]:-x,[g.id]:x});c.events.push({t:`فشلت السرقة! ${t.name} تدفع ${x} لـ${g.name}`,k:'fail',a:t.id,b:g.id,end:1})}}
  if(m.k==='duel'){const A=c.g[t.id],B=c.g[g.id],ta=c.ans[t.id]?.at??1e15,tb=c.ans[g.id]?.at??1e15;let w=null;if(A!==B)w=A>B?t:g;else if(A>0)w=ta<=tb?t:g;
   if(w){post(s,`${w.name} كسبت المواجهة`,{[w.id]:tl.duel.amount});c.events.push({t:`${w.name} كسبت المواجهة: +${tl.duel.amount}`,k:'duel',a:w.id,end:1});mission(s,w,'duelwin')}else c.events.push({t:'المواجهة بلا فائز',k:'duel',end:1})}}
 for(const t of s.teams){const ok=c.g[t.id]>=.99,off=(c.cards[t.id]||[]).some(m=>OFF.includes(m.k));
  if(!c.frozen.includes(t.id)){if(ok)mission(s,t,'streak');else resetM(t,'streak')}
  if(ok&&!off)mission(s,t,'clean');if(ok&&['order','match'].includes(q.kind))mission(s,t,'order');if(right[0]===t)mission(s,t,'fastest')}
 if(q.kind==='tf'){const ok=active(s).filter(t=>c.g[t.id]===1);if(ok.length){const t=ok[crypto.randomInt(ok.length)];c.why={t:t.id,done:null}}}
 setPhase(s,'reveal');log(s,`السؤال ${c.no}: ${q.text.slice(0,50)}`)}
function mission(s,t,k){const m=t.secret;if(!s.set.secret||!m||m.done||m.k!==k)return;m.p++;if(m.p>=m.n){m.done=true;post(s,`${t.name} أنجزت المهمة السرية`,{[t.id]:s.set.reward});if(s.cur)s.cur.events.push({t:`${t.name} أنجزت مهمتها السرية: +${s.set.reward}`,k:'secret',a:t.id,end:1})}}
function resetM(t,k){if(t.secret&&!t.secret.done&&t.secret.k===k)t.secret.p=0}
function board(s){s.cur=null;setPhase(s,'board')}
function openBox(s){s.boxDone=true;s.cur=null;
 const prizes=shuffle([{k:'plus',n:500},{k:'minus',n:300},{k:'steal'},{k:'plus',n:200},{k:'shield'},{k:'minus',n:100}]);
 s.box={pick:{},out:{},prize:Object.fromEntries(s.teams.map((t,i)=>[t.id,prizes[i%prizes.length]])),open:false};setPhase(s,'box',25);log(s,'ظهر صندوق المجهول')}
function closeBox(s){const b=s.box;if(s.phase!=='box'||!b||b.open)return;b.open=true;for(const t of s.teams){if(!b.pick[t.id]){b.pick[t.id]='leave';continue}if(b.pick[t.id]!=='open')continue;const p=b.prize[t.id];
  if(p.k==='plus')post(s,`صندوق المجهول: ${t.name}`,{[t.id]:p.n});if(p.k==='minus')post(s,`صندوق المجهول: ${t.name}`,{[t.id]:-p.n});if(p.k==='steal')t.uses.steal=(t.uses.steal||0)-1;if(p.k==='shield')t.uses.shield=(t.uses.shield||0)-1}
 setPhase(s,'box')}
function startBlitz(s){if(!s.bank.blitz.length)return;s.blitzDone=true;s.cur=null;s.box=null;const bl={t:{}};for(const t of s.teams)bl.t[t.id]={q:shuffle(s.bank.blitz).map(x=>({...x,o:shuffle([x.c,x.w])})),i:0,net:0,ok:0,bad:0,risk:3};s.blitz=bl;setPhase(s,'blitz',s.set.blitzTime);log(s,'بدأت آخر 60 ثانية')}
function blitzAns(s,p,i,v,risk){if(s.phase!=='blitz'||s.paused||Date.now()>s.deadline)return'انتهى الوقت';const b=s.blitz.t[p.team];if(!b)return'اختر مجموعتك';if(!canSend(s,p))return'الإرسال للمتحدث الرسمي';if(i!==b.i||!b.q[i])return;
 const q=b.q[i],ok=q.o[v]===q.c;if(risk&&b.risk>0)b.risk--;else risk=false;b.net+=risk?(ok?250:-250):(ok?100:-50);ok?b.ok++:b.bad++;b.last={ok,risk};b.i++}
function endBlitz(s){if(s.phase!=='blitz')return;const d={};for(const t of s.teams){d[t.id]=s.blitz.t[t.id].net;post(s,`آخر 60 ثانية: ${t.name}`,{[t.id]:d[t.id]})}setPhase(s,'blitzEnd')}
function final(s){s.cur=null;setPhase(s,'final');log(s,'انتهت المسابقة')}
function next(s){ // الزر الرئيسي عند المشرف
 const r=onRounds(s);switch(s.phase){
 case'lobby':if(!r.length)return'لا توجد أسئلة جاهزة';return goRound(s,r[0].i);
 case'intro':return nextQ(s);case'tactics':return openQ(s);case'question':return closeQ(s);
 case'review':return settle(s);case'rescue':return endRescue(s);
 case'reveal':if(s.cur?.why&&s.cur.why.done===null)s.cur.why.done='skip';if(s.back){const b=s.back;s.back=null;s.cur=null;s.round=b.r;s.usedInRound=b.u;if(b.r<0)return goRound(s,r[0].i);if(b.p==='board')return board(s);if(b.p==='intro')return setPhase(s,'intro')}return nextQ(s);
 case'box':if(!s.box.open)return closeBox(s);return advance(s);case'board':return advance(s);
 case'blitz':return endBlitz(s);case'blitzEnd':return final(s)}}
function advance(s){const r=onRounds(s),at=r.filter(x=>x.i<=s.round).length;
 if(s.set.box&&!s.boxDone&&at>=Math.ceil(r.length/2))return openBox(s);
 const n=r.find(x=>x.i>s.round);if(n)return goRound(s,n.i);if(s.set.blitz&&!s.blitzDone&&s.bank.blitz.length)return startBlitz(s);final(s)}
function voidRun(s){const c=s.cur;if(!c)return;s.ledger.filter(e=>e.run===c.run&&!e.undone).forEach(e=>undo(s,e.id));for(const t of s.teams)if(t.frozenAt===c.no)t.frozenAt=-9;for(const[id,x,sh]of c.snap||[]){const t=T(s,id);if(t){t.secret=JSON.parse(x);t.shield=sh}}}

/* ---------- أوامر المشرف ---------- */
function admin(s,m){const c=s.cur;switch(m.cmd){
 case'next':return next(s);
 case'pause':if(s.deadline&&!s.paused){s.paused=Date.now();clearTimeout(s._t);clearTimeout(s._c)}return;
 case'resume':if(s.paused){const d=Date.now()-s.paused;s.deadline+=d;s.start+=d;s.paused=0;arm(s)}return;
 case'extend':if(s.deadline){const x=int(m.sec,5,120,15)*1000;s.deadline+=x;s.total+=x;if(!s.paused)arm(s)}return;
 case'ask':{if(['tactics','question','review','rescue'].includes(s.phase))return'أنهوا السؤال الحالي أو ألغوه أولًا';const q=s.bank.questions.find(q=>q.id===m.id);if(!q||q.draft)return'السؤال غير مكتمل';const i=s.bank.rounds.findIndex(r=>r.id===q.r);if(i<0)return'الجولة غير موجودة';if(i!==s.round){s.round=i;s.usedInRound=0}return nextQ(s,q.id)}
 case'round':{const i=s.bank.rounds.findIndex(r=>r.id===m.id);if(i<0||!roundQ(s,s.bank.rounds[i]).length)return'لا توجد أسئلة جاهزة في هذه الجولة';s.back=null;if(c&&!['reveal'].includes(s.phase))voidRun(s);return goRound(s,i)}
 case'hunt':{if(['tactics','question','review','rescue','blitz'].includes(s.phase))return'انتظروا نهاية السؤال الحالي';if(m.img&&!okImg(m.img))return'الصورة كبيرة أو نوعها غير مدعوم';if(!m.img&&!str(m.text,10))return'صوّروا الصورة أو اكتبوا الطلب';
  let r=s.bank.rounds.find(r=>r.kind==='hunt');if(!r){r=cleanR({name:'جيبوها!',kind:'hunt',desc:'شوفوا الصورة، افهموا الشفرة، وأول مجموعة تجيب الطلب تاخذ الدرجة.',scoring:'rank',time:180,count:3},'rh');s.bank.rounds.push(r)}
  const q=cleanQ({r:r.id,kind:'hunt',text:m.text,answer:m.answer,points:m.points,level:1,time:m.time},'q'+rid(5));if(m.img){q.img='i'+rid(8);s.imgs[q.img]=m.img}q.draft=false;s.bank.questions.push(q);s.bankV=(s.bankV||0)+1;if(!m.start)return;
  if(!s.back)s.back={r:s.round,u:s.usedInRound||0,p:s.phase};s.round=s.bank.rounds.indexOf(r);return nextQ(s,q.id)}
 case'arrive':{if(s.phase!=='question'||c.q.kind!=='hunt'||s.paused)return'الوقت انتهى';const t=T(s,m.team);if(!t)return;if(c.ans[t.id]){delete c.ans[t.id];return}c.ans[t.id]={v:{a:'جابوها'},at:Date.now(),by:'admin',clue:0};if(s.teams.every(t=>c.ans[t.id]))closeQ(s);return}
 case'grade':{if(s.phase!=='review'||!(m.team in c.g))return;const g=+m.g;if(![0,.5,1].includes(g)||!c.ans[m.team])return;if(m.bonus){if(m.team in c.b)c.b[m.team]=g}else c.g[m.team]=g;return}
 case'why':if(s.phase==='reveal'&&c.why&&c.why.done===null){const t=T(s,c.why.t),ok=!!m.ok;c.why.done=ok?'yes':'no';post(s,ok?`${t.name}: تعليل صحيح`:`${t.name}: لم تعلل`,{[t.id]:ok?50:-Math.round(c.res[t.id].pts/2)})}return;
 case'repeat':{if(!c)return;const id=c.qid;voidRun(s);s.usedInRound--;log(s,'أُعيد السؤال');return nextQ(s,id)}
 case'cancelQ':if(!c)return;voidRun(s);delete s.used[c.qid];s.usedInRound=Math.max(0,s.usedInRound-1);log(s,'أُلغي السؤال');s.cur=null;if(s.back){const b=s.back;s.back=null;s.round=b.r;s.usedInRound=b.u;return setPhase(s,b.r<0?'lobby':b.p==='board'?'board':'intro')}return setPhase(s,'intro');
 case'undo':return undo(s,+m.id);
 case'points':{const t=T(s,m.team),n=int(m.n,-5000,5000,0);if(!t||!n)return'حددوا المجموعة والنقاط';post(s,`${t.name}: ${n>0?'إضافة':'خصم'} من المشرف${m.why?' ('+str(m.why,60)+')':''}`,{[t.id]:n},{run:null});return}
 case'box':if(['tactics','question','review','rescue','blitz'].includes(s.phase))return'انتظروا نهاية السؤال';return openBox(s);
 case'blitz':if(['tactics','question','review','rescue'].includes(s.phase))return'انتظروا نهاية السؤال';return startBlitz(s);
 case'final':return final(s);case'board':if(c&&s.phase!=='reveal')voidRun(s);return board(s);
 case'secret':{const t=T(s,m.team);if(!t)return;if(m.done&&!t.secret.done){t.secret.done=true;post(s,`${t.name} أنجزت المهمة السرية`,{[t.id]:s.set.reward},{run:null})}if(m.text){t.secret={k:'custom',t:str(m.text,160),n:1,p:0,done:false}}return}
 case'set':{const x=m.set||{},o=s.set;if(['speaker','any','vote'].includes(x.mode))o.mode=x.mode;if(['always','round','final'].includes(x.ranks))o.ranks=x.ranks;if(['random','seq'].includes(x.order))o.order=x.order;
  for(const k of['secret','box','blitz','review','protectLast'])if(typeof x[k]==='boolean')o[k]=x[k];
  if('tacticsTime'in x)o.tacticsTime=int(x.tacticsTime,5,180,25);if('rescueTime'in x)o.rescueTime=int(x.rescueTime,5,90,15);if('blitzTime'in x)o.blitzTime=int(x.blitzTime,15,300,60);if('start'in x)o.start=int(x.start,0,5000,500);if('reward'in x)o.reward=int(x.reward,0,2000,300);
  for(const k in x.tools||{})if(o.tools[k]){const a=x.tools[k],b=o.tools[k];if(typeof a.on==='boolean')b.on=a.on;if('uses'in a)b.uses=int(a.uses,0,20,b.uses);if('cost'in a)b.cost=int(a.cost,0,2000,b.cost);if('amount'in a)b.amount=int(a.amount,0,3000,b.amount)}return}
 case'team':{const t=T(s,m.team);if(!t)return;if(m.name)t.name=str(m.name,24)||t.name;if(/^#[0-9a-f]{6}$/i.test(m.color||''))t.color=m.color;if(ICONS.includes(m.icon))t.icon=m.icon;if(m.speaker&&s.players[m.speaker]?.team===t.id)t.speaker=m.speaker;return}
 case'teams':{if(s.phase!=='lobby')return'يتغير العدد قبل البدء فقط';const n=int(m.n,2,6,3);while(s.teams.length>n){const t=s.teams.pop();for(const p of Object.values(s.players))if(p.team===t.id)p.team=null}
  const b=['الأولى','الثانية','الثالثة','الرابعة','الخامسة','السادسة'];while(s.teams.length<n){const i=s.teams.length;s.teams.push({id:'t'+(i+1),name:'المجموعة '+b[i],color:COLORS[i],icon:ICONS[i],speaker:null,uses:{},secret:null,shield:-1,frozenAt:-9})}deal(s);return}
 case'player':{const p=s.players[m.pid];if(!p)return;if(m.kick){delete s.players[p.id];s.teams.forEach(t=>{if(t.speaker===p.id)t.speaker=null});for(const k of conns.get(s.code)||[])if(k.pid===p.id)k.res.end()}else if(T(s,m.team)){p.team=m.team;s.teams.forEach(t=>{if(t.speaker===p.id&&t.id!==p.team)t.speaker=null})}return}
 case'saveQ':{const i=s.bank.questions.findIndex(q=>q.id===m.q?.id);if(m.img){if(!okImg(m.img))return'الصورة كبيرة أو نوعها غير مدعوم';const id='i'+rid(8);s.imgs[id]=m.img;m.q.img=id;m.q.scene=''}const q=cleanQ(m.q||{},i>=0?m.q.id:'q'+rid(5));if(!s.bank.rounds.some(r=>r.id===q.r))return'اختاروا الجولة';i>=0?s.bank.questions[i]=q:s.bank.questions.push(q);s.bankV=(s.bankV||0)+1;return}
 case'delQ':s.bank.questions=s.bank.questions.filter(q=>q.id!==m.id);s.bankV=(s.bankV||0)+1;return;
 case'saveR':{const cur=R(s)?.id,i=s.bank.rounds.findIndex(r=>r.id===m.r?.id),r=cleanR(m.r||{},i>=0?m.r.id:'r'+rid(5));i>=0?s.bank.rounds[i]=r:s.bank.rounds.push(r);s.bankV=(s.bankV||0)+1;if(cur)s.round=s.bank.rounds.findIndex(r=>r.id===cur);return}
 case'moveR':case'delR':{const cur=R(s)?.id,i=s.bank.rounds.findIndex(r=>r.id===m.id);if(i<0)return;if(m.cmd==='delR'){if(m.id===cur&&s.phase!=='final')return'لا تُحذف الجولة الجارية';s.bank.rounds.splice(i,1);s.bank.questions=s.bank.questions.filter(q=>q.r!==m.id)}else{const j=i+(m.up?-1:1);if(j<0||j>=s.bank.rounds.length)return;const a=s.bank.rounds;[a[i],a[j]]=[a[j],a[i]]}if(cur)s.round=s.bank.rounds.findIndex(r=>r.id===cur);s.bankV=(s.bankV||0)+1;return}
 case'bank':{const b=validBank(m.bank);if(!b)return'ملف الأسئلة غير صالح';if(s.phase!=='lobby')return'يُستورد البنك قبل بدء المسابقة';s.bank=b;if(m.imgs)for(const[k,v]of Object.entries(m.imgs))if(/^i[\w-]{6,20}$/.test(k)&&okImg(v))s.imgs[k]=v;s.bankV=(s.bankV||0)+1;return}
 case'restart':{s.back=null;s.ledger=[];s.used={};s.round=-1;s.no=0;s.boxDone=s.blitzDone=false;s.box=s.blitz=s.cur=null;s.teams.forEach(t=>{t.uses={};t.shield=-1;t.frozenAt=-9});deal(s);setPhase(s,'lobby');log(s,'بدأت من جديد');return}
 default:return'أمر غير معروف'}}

/* ---------- ما يراه كل طرف ---------- */
const online=(s,pid)=>{for(const k of conns.get(s.code)||[])if(k.pid===pid)return true;return false};
function view(s,k){
 const adm=k.role==='admin',p=k.pid&&s.players[k.pid],mine=p?.team,c=s.cur,sc=scores(s),open=['reveal'].includes(s.phase);
 const hide=s.set.ranks==='final'?!['final'].includes(s.phase):s.set.ranks==='round'?!['board','final','lobby'].includes(s.phase):false;
 const secretNow=s.phase==='blitz'||s.phase==='blitzEnd';
 const v={code:s.code,name:s.name,phase:s.phase,now:Date.now(),deadline:s.deadline,total:s.total,paused:s.paused||0,mode:s.set.mode,hide:hide||secretNow,
  teams:s.teams.map(t=>({id:t.id,name:t.name,color:t.color,icon:t.icon,score:adm||(!hide&&!secretNow)||t.id===mine?sc[t.id]:null,on:Object.values(s.players).filter(p=>p.team===t.id&&online(s,p.id)).length,n:Object.values(s.players).filter(p=>p.team===t.id).length,shield:t.shield===s.round&&s.round>=0&&s.phase!=='lobby'&&s.phase!=='tactics'}))};
 const rs=onRounds(s),r=R(s);if(r)v.round={name:r.name,desc:r.desc,kind:r.kind,i:Math.max(1,rs.findIndex(x=>x.i===s.round)+1),n:rs.length,of:Math.min(r.count,roundQ(s,r).length),no:s.usedInRound||0};
 if(s.phase==='lobby')v.names=s.teams.map(t=>Object.values(s.players).filter(p=>p.team===t.id).map(p=>p.name).slice(0,20));
 if(c){const q=c.q,o=v.q={run:c.run,kind:q.kind,points:q.points,level:q.level,scoring:c.scoring};
  o.frozen=c.frozen;o.events=c.events.filter(e=>open||!e.end);
  if(s.phase!=='tactics'||adm){Object.assign(o,{text:q.text,emoji:q.emoji,img:q.img,scene:q.scene,zoom:!!q.img&&(q.kind==='hunt'?!!q.focus:c.scoring==='time'),focus:q.focus||[50,50],zm:q.zm||null,bonus:q.bonus,hints:q.hints.slice(0,adm?9:0)});
   if(ch(q))o.opts=c.perm.map(i=>({i,t:q.opts[i]}));if(q.kind==='tf')o.opts=[{i:0,t:'صح'},{i:1,t:'خطأ'}];
   if(q.kind==='order')o.items=c.perm.map(i=>q.items[i]);if(q.kind==='match'){o.left=q.pairs.map(p=>p[0]);o.right=c.perm.map(i=>q.pairs[i][1])}
   if(q.kind==='clues')o.clues=q.clues.slice(0,open||s.phase==='review'||s.phase==='rescue'||adm?3:c.clue+1),o.clue=c.clue;
   if(!adm&&q.hints.length&&s.phase!=='tactics'){const f=s.phase==='question'?(Date.now()-s.start)/s.total:1;o.hintsAt=q.hints.map((h,i)=>(i+1)/(q.hints.length+1));o.hints=q.hints.filter((h,i)=>f>=o.hintsAt[i]-.005)}}
  o.sent=s.teams.filter(t=>c.ans[t.id]).map(t=>t.id);
  if(s.phase==='tactics')o.on=Object.keys(s.set.tools).filter(k=>s.set.tools[k].on&&k!=='rescue'),o.played=s.teams.filter(t=>(c.cards[t.id]||[]).length).length;
  if(s.phase==='rescue')o.rescue=Object.fromEntries(Object.entries(c.rescue).map(([k,v])=>[k,v]));
  if(open||adm){o.answer=ch(q)?q.opts[q.a]:q.kind==='tf'?['صح','خطأ'][q.a]:q.kind==='order'?q.items.join(' ← '):q.kind==='match'?q.pairs.map(p=>p.join(': ')).join(' | '):(q.kind==='text'&&q.answer==='الجواب عند المشرف'&&c.g&&s.teams.map(t=>c.g[t.id]===1&&c.ans[t.id]?String(c.ans[t.id].v?.t??c.ans[t.id].v??''):'').find(x=>x&&x!=='[object Object]'))||q.answer||q.accepts?.[0]||'';if(ch(q)||q.kind==='tf')o.a=q.a;if(q.kind==='order')o.right=q.items;if(q.kind==='match')o.pairs=q.pairs;o.explain=q.explain;o.source=q.source}
  if(open){o.res={};for(const t of s.teams){const x=c.res[t.id];o.res[t.id]={...x,v:show(c,x.v),d:s.ledger.filter(e=>e.run===c.run&&!e.undone).reduce((a,e)=>a+(e.d[t.id]||0),0)}}o.why=c.why||null}
 }
 if(s.phase==='box'){v.box={open:s.box.open,picked:Object.keys(s.box.pick),pick:s.box.open?s.box.pick:mine?{[mine]:s.box.pick[mine]}:{},prize:s.box.open?Object.fromEntries(s.teams.filter(t=>s.box.pick[t.id]==='open').map(t=>[t.id,s.box.prize[t.id]])):{}}}
 if(s.phase==='blitz'||s.phase==='blitzEnd')v.blitz={t:Object.fromEntries(s.teams.map(t=>{const b=s.blitz.t[t.id];return[t.id,{n:b.i,...(s.phase==='blitzEnd'||adm?{net:b.net,ok:b.ok,bad:b.bad}:{})}]}))};
 if(s.phase==='final'){v.final=s.teams.map(t=>({id:t.id,score:sc[t.id]})).sort((a,b)=>b.score-a.score);v.missions=s.set.secret?s.teams.map(t=>({id:t.id,t:t.secret?.t,done:t.secret?.done})):[]}
 if(p){const t=T(s,mine);v.me={id:p.id,name:p.name,team:mine||null};if(t){const me=v.me;me.speaker=t.speaker===p.id;me.can=canSend(s,p);me.speakerName=s.players[t.speaker]?.name||'';me.mates=members(s,t.id).map(m=>({n:m.name,on:online(s,m.id),sp:t.speaker===m.id}));
   if(s.set.secret&&t.secret)me.secret={t:t.secret.t,n:t.secret.n,p:t.secret.p,done:t.secret.done,reward:s.set.reward};
   me.tools=Object.fromEntries(Object.entries(s.set.tools).filter(([,x])=>x.on).map(([k,x])=>[k,{left:left(s,t,k),cost:x.cost,amount:x.amount}]));
   if(c){me.cards=c.cards[t.id]||[];me.ans=c.ans[t.id]?{v:c.ans[t.id].v,by:s.players[c.ans[t.id].by]?.name||''}:null;me.frozen=c.frozen.includes(t.id);
    if(s.phase==='rescue'){me.rescue=c.rescue[t.id]||null;me.first=c.first?.[t.id]?.v}
    me.sugg=Object.entries(c.draft[t.id]||{}).filter(([id])=>id!==p.id&&s.players[id]).map(([id,x])=>({n:s.players[id].name,v:x}));
    me.vote=c.votes[t.id]?.[p.id]?.v??null;me.votes=Object.values(c.votes[t.id]||{}).reduce((a,x)=>(a[x.v]=(a[x.v]||0)+1,a),{})}
   if(s.phase==='blitz'){const b=s.blitz.t[t.id],q=b.q[b.i];me.blitz={i:b.i,q:q?{t:q.t,o:q.o}:null,risk:b.risk,net:b.net,last:b.last||null}}}}
 if(k.role==='display'||adm){v.joinPath='/?c='+s.code}
 if(adm){v.set=s.set;v.admin={log:s.log.slice(-60).reverse(),ledger:s.ledger.slice(-80).reverse().map(e=>({id:e.id,at:e.at,label:e.label,d:e.d,undone:e.undone,use:!!e.use})),bankV:s.bankV||0,display:s.display,lan:lan(),pub:k.host,
   players:Object.values(s.players).map(p=>({id:p.id,name:p.name,team:p.team,on:online(s,p.id)})),used:s.used,boxDone:s.boxDone,blitzDone:s.blitzDone,
   teams:s.teams.map(t=>({id:t.id,speaker:t.speaker,secret:t.secret,left:Object.fromEntries(Object.keys(s.set.tools).map(k=>[k,left(s,t,k)]))}))};
  if(c){v.admin.cards=c.cards;if(c.g&&['review'].includes(s.phase))v.admin.review=s.teams.map(t=>({id:t.id,v:show(c,c.ans[t.id]?.v),b:c.ans[t.id]?.v?.b||'',g:c.g[t.id],bg:t.id in c.b?c.b[t.id]:undefined,frozen:c.frozen.includes(t.id),none:!c.ans[t.id]}));v.admin.ready=c.g?ready(s):false;v.admin.live=Object.fromEntries(s.teams.map(t=>[t.id,c.ans[t.id]?show(c,c.ans[t.id].v):null]))}}
 return v}
function show(c,v){if(v==null)return null;const q=c.q;return ch(q)?q.opts[v]:q.kind==='tf'?['صح','خطأ'][v]:q.kind==='order'?v.map(x=>q.items[c.perm[x]]).join(' ← '):q.kind==='match'?v.map((x,i)=>q.pairs[i][0]+': '+q.pairs[c.perm[x]][1]).join(' | '):v.a+(v.b?' / '+v.b:'')}
const push=s=>{if(s._p)return;s._p=setTimeout(()=>{s._p=null;for(const k of conns.get(s.code)||[]){try{k.res.write('data: '+JSON.stringify(view(s,k))+'\n\n')}catch{}}save(s);
 clearTimeout(s._h);if(s.phase==='question'&&!s.paused&&s.cur?.q.hints.length&&s.cur.kind!=='clues'){const n=s.cur.q.hints.length,nx=s.cur.q.hints.map((_,i)=>s.start+s.total*(i+1)/(n+1)).find(x=>x>Date.now()+5);if(nx)s._h=setTimeout(()=>push(s),nx-Date.now()+10)}},25)};

/* ---------- الحفظ والاسترجاع ---------- */
const plain=s=>JSON.stringify(s,(k,v)=>k.startsWith('_')?undefined:v);
function save(s){s.touched=Date.now();clearTimeout(s._s);s._s=setTimeout(()=>{fs.mkdir(DATA,{recursive:true},()=>{const f=path.join(DATA,s.code+'.json');fs.writeFile(f+'.tmp',plain(s),e=>e||fs.rename(f+'.tmp',f,()=>{}))})},400)}
function load(s){if(!s||!/^\d{4}$/.test(s.code)||!s.admin||!Array.isArray(s.teams))return null;S.set(s.code,s);conns.set(s.code,conns.get(s.code)||new Set());if(s.deadline&&!s.paused){s.paused=Math.min(Date.now(),Math.max(s.start||0,s.touched||Date.now()))}return s}
try{for(const f of fs.readdirSync(DATA))if(f.endsWith('.json'))try{const s=JSON.parse(fs.readFileSync(path.join(DATA,f)));if(Date.now()-s.touched<864e5)load(s);else fs.unlinkSync(path.join(DATA,f))}catch{}}catch{}
setInterval(()=>{for(const s of S.values())if(Date.now()-s.touched>864e5){S.delete(s.code);conns.delete(s.code);clearTimeout(s._s);fs.unlink(path.join(DATA,s.code+'.json'),()=>{})}},36e5).unref();

/* ---------- الشبكة ---------- */
function lan(){const o=[];for(const[n,a]of Object.entries(os.networkInterfaces()))for(const x of a||[])if(x.family==='IPv4'&&!x.internal&&!x.address.startsWith('169.254'))o.push(x.address);
 const w=a=>a.startsWith('192.168.')?0:a.startsWith('10.')?1:2;return o.sort((a,b)=>w(a)-w(b)).map(a=>`http://${a}:${PORT}`)}
const eq=(a,b)=>{a=Buffer.from(String(a||''));b=Buffer.from(String(b||''));return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const TYPES={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png',jpg:'image/jpeg',woff2:'font/woff2',txt:'text/plain; charset=utf-8',svg:'image/svg+xml'};
const PUB=path.join(__dirname,'public');
const tries=new Map();setInterval(()=>tries.clear(),6e4).unref();
function body(q,max){return new Promise((ok,no)=>{let n=0,b=[];q.on('data',d=>{n+=d.length;if(n>max){no(new Error('big'));q.destroy()}else b.push(d)});q.on('end',()=>{try{ok(JSON.parse(Buffer.concat(b).toString()||'{}'))}catch(e){no(e)}});q.on('error',no)})}
const server=http.createServer(async(q,r)=>{
 const u=new URL(q.url,'http://x'),send=(c,o)=>{r.writeHead(c,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});r.end(JSON.stringify(o))};
 r.setHeader('x-content-type-options','nosniff');r.setHeader('referrer-policy','no-referrer');
 try{
 if(q.method==='POST'&&u.pathname.startsWith('/api/')){
  const act=u.pathname.slice(5),m=await body(q,act==='admin'||act==='create'?2e7:act==='restore'?4e7:2e4),s=S.get(String(m.code||''));
  if(act==='create'){if(PIN&&!eq(nrm(m.pin),nrm(PIN)))return send(403,{e:'رمز المشرف غير صحيح',pin:true});if(S.size>60)return send(429,{e:'عدد المسابقات المفتوحة كبير'});const n=create(m);return send(200,{code:n.code,admin:n.admin,display:n.display})}
  if(act==='restore'){if(PIN&&!eq(nrm(m.pin),nrm(PIN)))return send(403,{e:'رمز المشرف غير صحيح',pin:true});const x=m.state;if(!x||S.has(x.code))return send(409,{e:'لا حاجة للاسترجاع'});const b=validBank(x.bank);if(!b)return send(400,{e:'نسخة غير صالحة'});return load(x)?send(200,{ok:1}):send(400,{e:'نسخة غير صالحة'})}
  if(!s){const ip=q.socket.remoteAddress;tries.set(ip,(tries.get(ip)||0)+1);return send(404,{e:'ما لقينا مسابقة بهذا الرمز',gone:true})}
  if(act==='join'){
   let p=m.pid&&s.players[m.pid];if(p&&!eq(p.token,m.token))p=null;
   if(m.back)return p?send(200,{pid:p.id,token:p.token}):send(404,{e:'ادخل من جديد'});
   const name=str(m.name,20);if(!name&&!p)return send(400,{e:'اكتب اسمك'});const t=T(s,m.team);if(!t)return send(400,{e:'اختر مجموعتك'});
   if(!p){if(Object.keys(s.players).length>=150)return send(429,{e:'اكتمل العدد'});p={id:'p'+rid(8),token:rid(18)};s.players[p.id]=p}
   else if(p.team&&p.team!==t.id&&s.phase!=='lobby')return send(400,{e:'تغيير المجموعة بعد البدء عند المشرف'});
   if(name)p.name=name;p.team=t.id;s.teams.forEach(x=>{if(x.speaker===p.id&&x!==t)x.speaker=null});if(!t.speaker)t.speaker=p.id;push(s);return send(200,{pid:p.id,token:p.token})}
  if(act==='act'){const p=s.players[m.pid];if(!p||!eq(p.token,m.token))return send(403,{e:'ادخل من جديد',gone:true});const t=T(s,p.team);let e;
   if(m.do==='answer')e=answer(s,p,m.v);
   else if(m.do==='suggest'){const c=s.cur;if(c&&t&&['question','rescue'].includes(s.phase)&&!c.ans[t.id]?.by){const v=shape(c,m.v);(c.draft[t.id]=c.draft[t.id]||{});if(v===null)delete c.draft[t.id][p.id];else c.draft[t.id][p.id]=ch(c.q)||c.q.kind==='tf'?v:show(c,v)}}
   else if(m.do==='card')e=!t?'اختر مجموعتك':!canSend(s,p)&&s.set.mode==='speaker'?'الأوراق بيد المتحدث الرسمي':s.paused?'اللعبة متوقفة':play(s,t,String(m.k),m);
   else if(m.do==='rescue')e=useRescue(s,p,!!m.yes);
   else if(m.do==='box'){if(s.phase!=='box'||s.box.open||!t)e='انتهى وقت الصندوق';else if(!canSend(s,p))e='القرار للمتحدث الرسمي';else if(!s.box.pick[t.id]){s.box.pick[t.id]=m.open?'open':'leave';if(s.teams.every(t=>s.box.pick[t.id]))closeBox(s)}}
   else if(m.do==='blitz')e=blitzAns(s,p,+m.i,+m.v?1:0,!!m.risk);
   push(s);return send(e?400:200,e?{e}:{ok:1})}
  if(act==='admin'){if(!eq(s.admin,m.token))return send(403,{e:'رابط المشرف غير صحيح',gone:true});
   if(m.cmd==='getBank')return send(200,{bank:s.bank,imgs:m.imgs?s.imgs:undefined,v:s.bankV||0});if(m.cmd==='backup')return send(200,{state:JSON.parse(plain(s))});
   const e=admin(s,m);push(s);return send(e?400:200,e?{e}:{ok:1})}
  return send(404,{e:'غير موجود'})}
 if(u.pathname==='/events'){const s=S.get(u.searchParams.get('code')),role=u.searchParams.get('role'),tk=u.searchParams.get('token');
  if(!s)return send(404,{e:'gone'});const k={role,res:r,pid:null,host:(q.headers['x-forwarded-proto']||'http').split(',')[0]+'://'+q.headers.host};
  if(role==='admin'){if(!eq(tk,s.admin))return send(403,{})}else if(role==='display'){if(!eq(tk,s.display))return send(403,{})}else{const p=s.players[u.searchParams.get('pid')];if(!p||!eq(p.token,tk))return send(403,{});k.role='player';k.pid=p.id}
  r.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache, no-transform','x-accel-buffering':'no',connection:'keep-alive'});r.write('retry: 1200\n\n');
  const set=conns.get(s.code);set.add(k);const hb=setInterval(()=>r.write(': .\n\n'),15000);q.on('close',()=>{clearInterval(hb);set.delete(k);if(S.has(s.code)){push(s);if(k.pid)setTimeout(()=>heir(s,k.pid),8000)}});push(s);return}
 if(u.pathname==='/api/peek'){const ip=q.socket.remoteAddress,s=S.get(u.searchParams.get('code'));if(!s)return send(404,{e:'ما لقينا مسابقة بهذا الرمز'});return send(200,{name:s.name,teams:s.teams.map(t=>({id:t.id,name:t.name,color:t.color,icon:t.icon,n:Object.values(s.players).filter(p=>p.team===t.id).length}))})}
 if(u.pathname==='/api/ping')return send(200,{ok:1,pin:!!PIN});
 const im=u.pathname.match(/^\/img\/(\d{4})\/(i[\w-]+)$/);if(im){const d=S.get(im[1])?.imgs[im[2]];if(!d)return send(404,{});const[h,b]=d.split(',');r.writeHead(200,{'content-type':h.slice(5,h.indexOf(';')),'cache-control':'private, max-age=86400'});return r.end(Buffer.from(b,'base64'))}
 let f=u.pathname==='/'?'index.html':u.pathname==='/admin'?'admin.html':u.pathname==='/screen'?'screen.html':u.pathname.slice(1);
 if(!/^[\w.-]+$/.test(f)||f.startsWith('.'))return send(404,{});
 fs.readFile(path.join(PUB,f),(e,d)=>{if(e)return send(404,{});r.writeHead(200,{'content-type':TYPES[f.split('.').pop()]||'application/octet-stream','cache-control':/woff2|png|jpg/.test(f)?'public, max-age=86400':'no-cache'});r.end(d)})
 }catch(e){if(!r.headersSent)send(400,{e:'طلب غير صالح'})}});
server.keepAliveTimeout=65000;
server.on('error',e=>{if(e.code==='EADDRINUSE'){console.log('اللعبة تعمل من قبل في نافذة أخرى.');process.exit(1)}throw e});
server.listen(PORT,'0.0.0.0',()=>{console.log('\n  Midan is running / ميدان التحدي يعمل\n\n  Admin:  http://localhost:'+PORT+'/admin');lan().forEach(a=>console.log('  Phones: '+a));
 if(process.argv.includes('--open')&&process.platform==='win32')require('child_process').exec(`start http://localhost:${PORT}/admin`)});
process.on('uncaughtException',e=>console.error(e));
