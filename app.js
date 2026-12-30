const $=s=>document.querySelector(s);
let H=[],R=[],I={},meta={},filtered=[],typeScope=[],searchIndex=[];
let REL=[],REL_I={},relByBiz=new Map(),relByShip=new Map(),relShips=[];
let fullView,defaultView,includeInactive=false,searchColumns=[];
const statusFields=['includeInactive','mapIncludeInactive'];
let sortState={key:null,dir:null};
let renderedCount=0;
let resultQuery='',resultFields={},resultSelections={};
const RENDER_CHUNK=100;
const SEP=' | ';

const FILTERS=[
  {id:'typeFilter',key:'유형',label:'유형 전체'},
  {id:'modeFilter',key:'영업방식',label:'영업방식 전체'},
  {id:'channelFilter',key:'채널',label:'채널 전체'},
  {id:'officeFilter',key:'사무소명',label:'사무소 전체'},
  {id:'staffFilter',key:'사원명',label:'영업담당 전체'}
];
const FIELD_FILTERS=[
  {id:'saleCodeFilter',key:'판매처'},
  {id:'saleNameFilter',key:'판매처명'},
  {id:'shipCodeFilter',relationKey:'실납처'},
  {id:'shipNameFilter',relationKey:'실납처명'}
];

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number(n||0).toLocaleString('ko-KR');
const clean=v=>v==null?'':String(v).trim();
const val=(r,k)=>r[I[k]]??'';
const relVal=(r,k)=>r[REL_I[k]]??'';
const collator=new Intl.Collator('ko-KR',{numeric:true,sensitivity:'base'});

function splitMulti(v){
  const s=clean(v);
  if(!s)return [];
  if(!s.includes('|'))return [s];
  return s.split(/\s+\|\s+/).map(x=>x.trim()).filter(Boolean);
}
function joinUnique(values){
  return [...new Set(values.filter(Boolean))].join(SEP);
}
function includesToken(v,target){
  const value=clean(v);
  return value.includes('|')?splitMulti(value).includes(target):!!value&&value===target;
}
function setStatus(text,state=''){
  const el=$('.status');
  el.className='status '+state;
  const loading=state==='loading';
  $('#loadStatus').textContent=loading?'DB 연결 중':text;
  if(loading)$('#dataGuide').textContent=text;
  $('#accountSearch').setAttribute('aria-busy',String(loading));
}
function enableControls(enabled){
  ['q','clearBtn','typeFilter','modeFilter','channelFilter','officeFilter','staffFilter','saleCodeFilter','saleNameFilter','shipCodeFilter','shipNameFilter','resetFilters',...statusFields]
    .forEach(id=>$('#'+id).disabled=!enabled);
}
function b64ToBytes(s){
  const bin=atob(s.trim());
  const out=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
}
function concatBytes(parts){
  const total=parts.reduce((n,p)=>n+p.length,0);
  const out=new Uint8Array(total);
  let offset=0;
  for(const p of parts){out.set(p,offset);offset+=p.length;}
  return out;
}
const CHUNK_CONCURRENCY=12;
async function fetchChunkSet(paths,version,label){
  const chunks=new Array(paths.length);
  let cursor=0,loaded=0;
  async function worker(){
    while(true){
      const i=cursor++;
      if(i>=paths.length)return;
      const path=paths[i];
      const res=await fetch(path+'?v='+encodeURIComponent(version),{cache:'force-cache'});
      if(!res.ok)throw new Error(label+' 실패: '+path);
      chunks[i]=b64ToBytes(await res.text());
      loaded++;
      if(loaded===paths.length||loaded%6===0)setStatus(`${label} ${loaded}/${paths.length}`,'loading');
    }
  }
  const workers=Array.from({length:Math.min(CHUNK_CONCURRENCY,paths.length)},()=>worker());
  await Promise.all(workers);
  return chunks;
}
async function fetchMasterGzip(path,version,label){
  setStatus(label,'loading');
  const res=await fetch(path+'?v='+encodeURIComponent(version),{cache:'force-cache'});
  if(!res.ok)throw new Error(label+' 실패');
  return new Uint8Array(await res.arrayBuffer());
}
async function gunzip(bytes){
  if('DecompressionStream' in window){
    const ds=new DecompressionStream('gzip');
    return await new Response(new Blob([bytes]).stream().pipeThrough(ds)).text();
  }
  if(window.pako){
    return new TextDecoder('utf-8').decode(window.pako.ungzip(bytes));
  }
  throw new Error('이 브라우저에서 압축 DB를 해제할 수 없습니다.');
}
function guideMaps(guide){
  const lookup={};
  for(const g of guide||[]){
    const ch=clean(g['채널']);
    if(!ch)continue;
    lookup[ch]={
      '채널명':clean(g['채널명']),
      '유형':clean(g['유형']),
      '온/오프라인':clean(g['온/오프라인']),
      '비고':clean(g['비고'])
    };
  }
  return lookup;
}
function modeForChannel(ch,lookup){
  const explicit=clean(lookup[ch]?.['온/오프라인']);
  if(explicit)return explicit;
  if(ch.startsWith('DW'))return '오프라인';
  return '기타';
}
function parseCsvRows(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c==='"'){
        if(text[i+1]==='"'){field+='"';i++;}
        else quoted=false;
      }else field+=c;
    }else if(c==='"')quoted=true;
    else if(c===','){row.push(field);field='';}
    else if(c==='\n'){row.push(field);rows.push(row);row=[];field='';}
    else if(c!=='\r'){
      // Slice ordinary fields once; quoted delimiters and escaped quotes use the state machine.
      const start=i;
      while(i+1<text.length){
        const code=text.charCodeAt(i+1);
        if(code===44||code===10||code===13||code===34)break;
        i++;
      }
      field+=text.slice(start,i+1);
    }
  }
  if(field.length||row.length){row.push(field);rows.push(row);}
  return rows;
}
function parseEmbeddedCsv(csvText,manifest){
  const data=parseCsvRows(csvText);
  if(data.length<2)throw new Error('기본 DB에 조회할 데이터가 없습니다.');

  const baseHeaders=data[0].map(clean);
  const required=['사업자번호','판매처','판매처명','채널','채널명','사원명','주소','상세주소','대표자명'];
  const missing=required.filter(x=>!baseHeaders.includes(x));
  if(missing.length)throw new Error('기본 DB 필수 컬럼 누락: '+missing.join(', '));

  const lookup=guideMaps(manifest.guide);
  H=[...baseHeaders,'유형','영업방식','통합주소'];
  I=Object.fromEntries(H.map((h,i)=>[h,i]));
  const idx=Object.fromEntries(baseHeaders.map((h,i)=>[h,i]));

  // Reuse parsed rows, normalising each cell once. The channel combinations repeat.
  const classifications=new Map();
  R=[];
  for(let i=1;i<data.length;i++){
    const row=data[i];
    if(!row.some(v=>clean(v)!==''))continue;
    row.length=baseHeaders.length;
    for(let j=0;j<row.length;j++)row[j]=clean(row[j]);
    const channel=row[idx['채널']];
    let derived=classifications.get(channel);
    if(!derived){
      const channels=splitMulti(channel);
      derived={classify:AccountTypes.forChannels(channels,lookup),
               mode:joinUnique(channels.map(ch=>modeForChannel(ch,lookup)))||'기타'};
      classifications.set(channel,derived);
    }
    row.push(derived.classify(row[idx['판매처명']]),derived.mode,[row[idx['주소']],row[idx['상세주소']]].filter(Boolean).join(' '));
    R.push(row);
  }

  searchColumns=['사업자번호','판매처','판매처명','실납처','실납처명','채널','채널명','사원명','영업담당','대표자명','사무소명','통합주소','CSO업체명','위탁재고관리처명','전화번호','팩스번호','휴대폰번호','이메일']
    .map(k=>I[k]);
  searchIndex=R.map(searchText);

  meta={
    sourceVersion:manifest.sha256,
    source_file:manifest.source_file||'261104 코드.xlsx',
    original_record_count:Number(manifest.original_record_count||205507),
    business_count:R.length,
    lookup,
    guide:manifest.guide||[],
    contact_coverage:manifest.contact_coverage||{},
    web_verified_count:Number(manifest.web_verified_count||0),
    derived_rule:'약국은 판매처명과 약국 채널을 함께 확인합니다. 온라인 지정이 없는 DW 채널은 오프라인입니다.'
  };
}
function searchText(row){
  return searchColumns.map(i=>row[i]??'').join(' ').toLowerCase();
}
function useAccountView(include){
  includeInactive=include;
  const view=include?fullView:defaultView;
  // Change the cached row set and its corresponding search/relationship
  // indexes together. No data is reloaded when the checkbox changes.
  ({rows:R,searchIndex,relByBiz,relShips}=view);
  for(const id of statusFields)$('#'+id).checked=include;
  const excluded=fullView.rows.length-defaultView.rows.length;
  $('#statusScope').textContent=include
    ?'원본 '+fmt(fullView.rows.length)+'곳 전체 대상'
    :'원본 중 '+fmt(excluded)+'곳 제외';
}
function accountBadge(row){
  const name=val(row,'판매처명'),status=AccountStatus.label(name);
  if(!status)return '';
  const text=name.includes(SEP)?'일부 '+status:status;
  return '<span class="account-status">'+esc(text)+'</span>';
}
async function fetchEmbeddedDb(){
  setStatus('기본 DB 정보 확인 중','loading');
  const manifestRes=await fetch('data/manifest.json?v=5',{cache:'no-store'});
  if(!manifestRes.ok)throw new Error('기본 DB 매니페스트를 불러오지 못했습니다.');
  const manifest=await manifestRes.json();

  const paths=manifest.chunks||[];
  const cacheVersion=manifest.sha256||manifest.version||5;
  let gz;
  try{
    gz=await fetchMasterGzip('data/customer-master.gz',cacheVersion,'통합 마스터 DB 로드 중');
  }catch(masterErr){
    console.warn('통합 마스터 DB를 사용할 수 없어 조각 DB로 전환합니다.',masterErr);
    const chunks=await fetchChunkSet(paths,cacheVersion,'기본 DB 로드 중');
    gz=concatBytes(chunks);
  }

  setStatus('통합 마스터 DB 압축 해제 중','loading');
  const csvText=await gunzip(gz);
  setStatus('기본 DB 인덱스 생성 중','loading');
  parseEmbeddedCsv(csvText,manifest);
}
async function fetchRelationDb(){
  setStatus('실납처 관계 DB 정보 확인 중','loading');
  const manifestRes=await fetch('data/relations-manifest.json?v=1',{cache:'no-store'});
  if(!manifestRes.ok)throw new Error('실납처 관계 DB 매니페스트를 불러오지 못했습니다.');
  const manifest=await manifestRes.json();
  const paths=manifest.chunks||[];
  const cacheVersion=manifest.sha256||manifest.version||1;
  let gz;
  try{
    gz=await fetchMasterGzip('data/relations-master.gz',cacheVersion,'실납처 관계 DB 로드 중');
  }catch(masterErr){
    console.warn('통합 관계 DB를 사용할 수 없어 조각 DB로 전환합니다.',masterErr);
    const chunks=await fetchChunkSet(paths,cacheVersion,'실납처 관계 DB 로드 중');
    gz=concatBytes(chunks);
  }
  const jsonText=await gunzip(gz);
  const obj=JSON.parse(jsonText);
  if(!Array.isArray(obj.h)||!Array.isArray(obj.r))throw new Error('실납처 관계 DB 형식이 올바르지 않습니다.');
  REL_I=Object.fromEntries(obj.h.map((h,i)=>[h,i]));
  REL=obj.r;
  relByBiz=new Map(); relByShip=new Map();
  for(const r of REL){
    const biz=clean(relVal(r,'사업자번호'));
    if(biz){
      if(!relByBiz.has(biz))relByBiz.set(biz,[]);
      relByBiz.get(biz).push(r);
    }
    const code=clean(relVal(r,'실납처')),name=clean(relVal(r,'실납처명'));
    if(name){
      const k=code+'\u0001'+name;
      if(!relByShip.has(k))relByShip.set(k,{code,name,rows:[]});
      relByShip.get(k).rows.push(r);
    }
  }
  relShips=[...relByShip.values()];
  return {relation_count:REL.length,shipto_count:relShips.length};
}
function assignmentGroups(rows){
  const map=new Map();
  for(const r of rows){
    const channel=clean(relVal(r,'채널')),channelName=clean(relVal(r,'채널명'));
    const office=clean(relVal(r,'사무소명')),staff=clean(relVal(r,'사원명'));
    const k=[channel,channelName,office,staff].join('\u0001');
    if(!map.has(k))map.set(k,{channel,channelName,office,staff,vendors:new Set()});
    const vendor=clean(relVal(r,'판매처명'));
    if(vendor)map.get(k).vendors.add(vendor);
  }
  return [...map.values()].sort((a,b)=>collator.compare(a.channel,b.channel)||collator.compare(a.staff,b.staff));
}
function assignmentRowsHtml(rows){
  return assignmentGroups(rows).map(a=>{
    const vendors=[...a.vendors];
    const vendorText=vendors.slice(0,3).map(esc).join(' · ')+(vendors.length>3?` 외 ${vendors.length-3}개`:'');
    return `<div class="assign-row">
      <div><strong>${esc(a.channel||'-')}</strong><span>${esc(a.channelName||'')}</span></div>
      <div><b>${esc(a.staff||'-')}</b><span>${esc(a.office||'')}</span></div>
      <div class="assign-vendors">${vendorText||'-'}</div>
    </div>`;
  }).join('');
}
function renderShiptoMatches(query){
  const panel=$('#shiptoPanel'),body=$('#shiptoMatches'),count=$('#shiptoMatchCount');
  if(!panel||!body)return;
  const q=clean(query).toLowerCase();
  if(q.length<2||!relShips.length){panel.hidden=true;body.innerHTML='';return;}
  const all=relShips.filter(g=>g.name.toLowerCase().includes(q)||g.code.toLowerCase().includes(q));
  if(!all.length){panel.hidden=true;body.innerHTML='';return;}
  const matches=all.slice(0,20);
  const explicit=!!(resultFields.shipNameFilter||resultFields.shipCodeFilter);
  // A broad text search should not push the actual sellers below the fold.
  if(panel.hidden||panel.dataset.explicit!==String(explicit))panel.open=explicit;
  panel.dataset.explicit=String(explicit);
  panel.hidden=false;
  count.textContent=fmt(all.length)+'개'+(all.length>matches.length?' · 상위 '+matches.length+'개 표시':'');
  body.innerHTML=matches.map(g=>{
    const open=matches.length<=3?' open':'';
    const ass=assignmentGroups(g.rows);
    return `<details class="ship-match-card"${open}>
      <summary><div><strong>${esc(g.name)}</strong><span>실납처 ${esc(g.code)} · ${fmt(ass.length)}개 담당 관계</span></div><span class="chev">⌄</span></summary>
      <div class="assignment-list">${assignmentRowsHtml(g.rows)}</div>
    </details>`;
  }).join('');
}
function relationSummaryForBusiness(r){
  const biz=clean(val(r,'사업자번호')),rels=relByBiz.get(biz)||[];
  if(!rels.length)return '<span class="muted">관계정보 없음</span>';
  const q=resultFields.shipNameFilter||resultFields.shipCodeFilter||resultQuery;
  const matched=q?rels.filter(x=>relVal(x,'실납처명').toLowerCase().includes(q)||relVal(x,'실납처').toLowerCase().includes(q)):[];
  const use=matched.length?matched:rels;
  const shipMap=new Map();
  for(const x of use){
    const k=relVal(x,'실납처')+'\u0001'+relVal(x,'실납처명');
    if(!shipMap.has(k))shipMap.set(k,{code:relVal(x,'실납처'),name:relVal(x,'실납처명'),rows:[]});
    shipMap.get(k).rows.push(x);
  }
  const ships=[...shipMap.values()];
  if(!matched.length)return `<span class="relation-count">실납처 ${fmt(ships.length)}개</span>`;
  const g=ships[0],ass=assignmentGroups(g.rows);
  const brief=ass.slice(0,2).map(a=>`${esc(a.channel)} · ${esc(a.staff||'-')}`).join('<br>');
  return `<div class="name">${esc(g.name)}</div><div class="code">${brief}${ass.length>2?` 외 ${ass.length-2}개 관계`:''}</div>`;
}
function businessRelationsHtml(r){
  const biz=clean(val(r,'사업자번호')),rels=relByBiz.get(biz)||[];
  if(!rels.length)return '<div class="relation-empty">실납처-채널-담당자 관계정보가 없습니다.</div>';
  const map=new Map();
  for(const x of rels){
    const k=relVal(x,'실납처')+'\u0001'+relVal(x,'실납처명');
    if(!map.has(k))map.set(k,{code:relVal(x,'실납처'),name:relVal(x,'실납처명'),rows:[]});
    map.get(k).rows.push(x);
  }
  const q=resultFields.shipNameFilter||resultFields.shipCodeFilter||resultQuery;
  const ships=[...map.values()].sort((a,b)=>{
    const am=q&&(a.name.toLowerCase().includes(q)||a.code.toLowerCase().includes(q))?0:1;
    const bm=q&&(b.name.toLowerCase().includes(q)||b.code.toLowerCase().includes(q))?0:1;
    return am-bm||collator.compare(a.name,b.name);
  });
  return `<div class="biz-ship-list">${ships.map((g,i)=>{
    const matched=q&&(g.name.toLowerCase().includes(q)||g.code.toLowerCase().includes(q));
    const open=matched||ships.length<=3||i===0?' open':'';
    return `<details class="biz-ship-block"${open}>
      <summary><div><strong>${esc(g.name||'-')}</strong><span>실납처 ${esc(g.code||'-')} · ${fmt(assignmentGroups(g.rows).length)}개 채널/담당 관계</span></div><span class="chev">⌄</span></summary>
      <div class="assignment-list">${assignmentRowsHtml(g.rows)}</div>
    </details>`;
  }).join('')}</div>`;
}
function renderGuide(){
  const items=Object.entries(meta.lookup||{});
  $('#guide').innerHTML=items.map(([ch,x])=>`
    <div class="guide-card">
      <div class="g1"><strong>${esc(ch)} · ${esc(x['채널명'])}</strong><span class="badge">${esc(x['유형']||(AccountTypes.pharmacyChannel(ch)?'약국 / 기타':'기타'))}</span></div>
      <div class="g2">${esc(x['온/오프라인']||modeForChannel(ch,meta.lookup))}</div>
      <div class="g3">${esc(x['비고']||'비고 없음')}</div>
    </div>
  `).join('');
}
function uniqueTokenCount(rows,keyName,predicate=()=>true){
  const set=new Set();
  for(const r of rows){
    if(!predicate(r))continue;
    for(const x of splitMulti(val(r,keyName)))set.add(x);
  }
  return set.size;
}
function businessCount(rows,predicate=()=>true){
  let n=0;
  for(const r of rows)if(predicate(r))n++;
  return n;
}
let allTotals;
function renderKpis(rows=R){
  // Sorting and clearing filters can reuse the complete source totals.
  if(rows.length===R.length&&rows.length&&allTotals?.source===R){
    $('#kpis').innerHTML=allTotals.html;
    return;
  }
  const cards=[
    ['원본 건수',meta.original_record_count,'원본 행 기준','accent'],
    ['판매처 코드',uniqueTokenCount(rows,'판매처'),'현재 조건 · 고유 판매처',''],
    ['조회 사업자',rows.length,'현재 조건 · 고유 사업자',''],
    ...AccountTypes.labels.map(type=>[type==='종합'?'종합도매':type,
      businessCount(rows,r=>AccountTypes.matches(val(r,'유형'),type)),'고유 사업자 기준','']),
    ['온라인',businessCount(rows,r=>includesToken(val(r,'영업방식'),'온라인')),'고유 사업자 기준','']
  ];
  $('#kpis').innerHTML=cards.map(c=>`
    <div class="kpi ${c[3]}" title="${c[2]}">
      <div class="label">${c[0]}</div>
      <div class="value">${fmt(c[1])}</div>
      <div class="sr-only">${c[2]}</div>
    </div>
  `).join('');
  if(rows.length===R.length&&rows.length)allTotals={source:R,html:$('#kpis').innerHTML};
}
function currentSelections(){
  return Object.fromEntries(FILTERS.map(f=>[f.id,$('#'+f.id).value]));
}
function currentFieldQueries(){
  return Object.fromEntries(FIELD_FILTERS.map(f=>[f.id,clean($('#'+f.id)?.value).toLowerCase()]));
}
function rowHasFilterValue(r,key,target){
  if(key==='유형')return AccountTypes.matches(val(r,key),target);
  return includesToken(val(r,key),target);
}
function rowMatchesFieldQueries(r,fieldQueries){
  const biz=clean(val(r,'사업자번호'));
  for(const f of FIELD_FILTERS){
    const q=fieldQueries[f.id];
    if(!q)continue;
    if(f.key){
      if(!clean(val(r,f.key)).toLowerCase().includes(q))return false;
      continue;
    }
    const rels=relByBiz.get(biz)||[];
    if(!rels.some(x=>clean(relVal(x,f.relationKey)).toLowerCase().includes(q)))return false;
  }
  return true;
}
function matchesRow(r,index,selections,excludeId=null,query='',fieldQueries={}){
  if(query && !searchIndex[index].includes(query))return false;
  if(!rowMatchesFieldQueries(r,fieldQueries))return false;
  for(const f of FILTERS){
    if(f.id===excludeId)continue;
    const selected=selections[f.id];
    if(selected && !rowHasFilterValue(r,f.key,selected))return false;
  }
  return true;
}
function getAvailableValues(filter,selections,query,fieldQueries=currentFieldQueries()){
  const set=new Set();
  for(let i=0;i<R.length;i++){
    if(!matchesRow(R[i],i,selections,filter.id,query,fieldQueries))continue;
    for(const v of splitMulti(val(R[i],filter.key)))set.add(v);
  }
  return [...set].sort(collator.compare);
}
// The map and the search panel share one type selection. A combination is a
// temporary option in the existing single-select, removable like any other.
function setAccountTypes(types){
  const field=$('#typeFilter'),value=types.join(SEP);
  if(types.length&&!Array.from(field.options).some(option=>option.value===value)){
    field.add(new Option(types.join(' + '),value));
  }
  field.value=value;
  field.dispatchEvent(new Event('change',{bubbles:true}));
}
function refreshCascadingFilters(query,fieldQueries=currentFieldQueries(),keepSelections=false){
  let selections=currentSelections();
  let changed=!keepSelections,guard=0;
  while(changed&&guard<6){
    changed=false;guard++;
    for(const f of FILTERS){
      // A text search with no matches must not silently widen a chosen type.
      if(f.id==='typeFilter')continue;
      const current=selections[f.id];
      if(!current)continue;
      const allowed=getAvailableValues(f,selections,query,fieldQueries);
      if(!allowed.includes(current)){
        selections[f.id]='';
        changed=true;
      }
    }
  }
  for(const f of FILTERS){
    const el=$('#'+f.id);
    const current=selections[f.id];
    const allowed=getAvailableValues(f,selections,query,fieldQueries);
    if(optionLists.get(el)!==allowed||f.id==='typeFilter'||keepSelections){
      const options=document.createDocumentFragment();
      options.appendChild(new Option(f.label,''));
      if(current&&!allowed.includes(current)){
        const label=f.id==='typeFilter'?AccountTypes.tokens(current).join(' + '):current;
        options.appendChild(new Option(label,current));
      }
      for(const v of allowed){
        const label=f.id==='channelFilter' ? `${v} · ${meta.lookup?.[v]?.['채널명']||''}` : v;
        options.appendChild(new Option(label,v));
      }
      el.replaceChildren(options);
      optionLists.set(el,allowed);
    }
    el.value=current||'';
  }
}
const optionLists=new WeakMap();
function updateSortMarks(){
  $('#resultSort').value=sortState.key?sortState.key+'|'+sortState.dir:'';
  document.querySelectorAll('th.sortable').forEach(th=>{
    const mark=th.querySelector('.sort-mark');
    th.setAttribute('aria-sort',th.dataset.sort===sortState.key?(sortState.dir==='asc'?'ascending':'descending'):'none');
    if(th.dataset.sort!==sortState.key){
      th.classList.remove('sorted'); mark.textContent='↕';
    }else{
      th.classList.add('sorted'); mark.textContent=sortState.dir==='asc'?'▲':'▼';
    }
  });
}
function sortFiltered(){
  if(!sortState.key||!sortState.dir)return;
  const dir=sortState.dir==='asc'?1:-1;
  const k=sortState.key;
  filtered.sort((a,b)=>collator.compare(clean(val(a,k)),clean(val(b,k)))*dir);
}
function apply(event){
  clearTimeout(timer);
  if(!fullView)return;
  const query=$('#q').value.trim().toLowerCase();
  const fieldQueries=currentFieldQueries();
  const statusChanged=statusFields.includes(event?.target?.id);
  refreshCascadingFilters(query,fieldQueries,statusChanged);
  const selections=currentSelections();
  resultQuery=query;resultFields=fieldQueries;resultSelections=selections;
  // Keep the rows matching everything except type for the map's alternative
  // type counts. A multi-type selection still returns each business once.
  const unrestricted=!query&&!Object.values(fieldQueries).some(Boolean)&&!FILTERS.some(f=>f.id!=='typeFilter'&&selections[f.id]);
  if(unrestricted)typeScope=R;
  else{
    typeScope=[];
    for(let i=0;i<R.length;i++)if(matchesRow(R[i],i,selections,'typeFilter',query,fieldQueries))typeScope.push(R[i]);
  }
  filtered=selections.typeFilter?typeScope.filter(r=>rowHasFilterValue(r,'유형',selections.typeFilter)):typeScope.slice();
  renderShiptoMatches(fieldQueries.shipNameFilter||fieldQueries.shipCodeFilter||query);
  sortFiltered();
  renderKpis(filtered);
  $('#resultCount').textContent=`${fmt(filtered.length)}개 사업자`;
  renderedCount=0;
  if(drawer.open)drawer.close();
  $('#rows').innerHTML='';
  $('#tableWrap').scrollTop=0;
  renderNextChunk();
  updateSortMarks();
  document.dispatchEvent(new CustomEvent('accounts:updated',{detail:{statusChanged,keepRegion:statusChanged||event?.target?.id==='typeFilter'}}));
}
// Prefer a matched value in a compact cell. Escape all data on either side
// of the highlight and keep the remaining values available in the drawer.
function highlighted(value,query){
  const start=query?value.toLowerCase().indexOf(query):-1;
  if(start===-1)return esc(value);
  const end=start+query.length;
  return esc(value.slice(0,start))+'<mark>'+esc(value.slice(start,end))+'</mark>'+esc(value.slice(end));
}
function preview(value,fallback='',preferred='',query=resultQuery){
  const values=splitMulti(value);
  if(!values.length)return esc(fallback);
  const first=preferred&&values.includes(preferred)?preferred:
    (query&&values.find(v=>v.toLowerCase().includes(query)))||values[0];
  const display=highlighted(first,query);
  if(values.length===1)return display;
  return `<span title="${esc(values.join(' · '))}">${display} <span class="extra">+${fmt(values.length-1)}</span></span>`;
}
function badges(r){
  return splitMulti(val(r,'유형')).map(x=>`<span class="badge" data-type="${esc(x)}">${esc(x)}</span>`).join(' ');
}
function rowHtml(r,n){
  const name=splitMulti(val(r,'판매처명'))[0]||'거래처';
  const channel=resultSelections.channelFilter;
  const channelName=meta.lookup?.[channel]?.['채널명'];
  return `
    <tr data-i="${n}">
      <td><div class="seller">
        <div><button type="button" class="name" aria-haspopup="dialog" aria-label="${esc(name)} 상세 정보">${preview(val(r,'판매처명'),'-','',resultFields.saleNameFilter||resultQuery)}</button>${accountBadge(r)}
        <div class="code"><span>${preview(val(r,'판매처'),'-','',resultFields.saleCodeFilter||resultQuery)}</span> <span>사업자 ${highlighted(val(r,'사업자번호'),resultQuery)}</span></div></div>
        <button class="locate-account" title="지도 보기" type="button" aria-label="${esc(name)} 지도에서 보기"><svg class="icon" aria-hidden="true"><use href="#i-map"/></svg><span>지도 보기</span></button>
      </div></td>
      <td data-label="채널"><strong>${preview(val(r,'채널'),'-',channel)}</strong><div class="code">${preview(val(r,'채널명'),'',channelName)}</div></td>
      <td>${badges(r)}</td>
      <td class="sales-mode">${splitMulti(val(r,'영업방식')).map(x=>`<span class="mode ${x==='온라인'?'online':x==='오프라인'?'offline':''}">${esc(x)}</span>`).join(' ')}</td>
      <td data-label="영업담당"><strong>${preview(val(r,'사원명'),'-',resultSelections.staffFilter)}</strong><div class="code">${preview(val(r,'사무소명'),'',resultSelections.officeFilter)}</div></td>
      <td class="relation-cell">${relationSummaryForBusiness(r)}</td>
      <td class="contact" data-label="연락처"><strong>${preview(val(r,'전화번호'),'-')}</strong><div class="code">${preview(val(r,'휴대폰번호'))}</div></td>
      <td class="addr" data-label="주소">${preview(val(r,'통합주소'),'-')}</td>
    </tr>
  `;
}
function renderNextChunk(){
  const tb=$('#rows');
  if(!filtered.length){
    tb.innerHTML=`<tr><td colspan="8" class="loading-cell">
      <strong>조회 결과가 없습니다.</strong>
      <p>검색어나 선택한 필터를 확인해 주세요.</p>
      <div class="empty-actions">${includeInactive?'':'<button type="button" class="ghost" data-include>폐업·미사용 포함</button>'}
      <button type="button" class="ghost" data-reset>검색 초기화</button></div>
    </td></tr>`;
    return;
  }
  if(renderedCount>=filtered.length)return;
  const end=Math.min(renderedCount+RENDER_CHUNK,filtered.length);
  let html='';
  for(let i=renderedCount;i<end;i++)html+=rowHtml(filtered[i],i);
  tb.insertAdjacentHTML('beforeend',html);
  renderedCount=end;
}
$('#rows').addEventListener('click',event=>{
  if(event.target.closest('[data-include]'))return $('#includeInactive').click();
  if(event.target.closest('[data-reset]'))return $('#resetFilters').click();
  const tr=event.target.closest('tr[data-i]');
  if(!tr||!filtered[tr.dataset.i])return;
  if(event.target.closest('.locate-account')){
    event.stopPropagation();
    requestMap(filtered[tr.dataset.i]);
    return;
  }
  showDetail(filtered[tr.dataset.i],tr.querySelector('.name'));
});
function info(k,v,wide=false){
  const parts=splitMulti(v);
  const display=parts.length>1 ? parts.map(x=>`<div class="detail-item">${esc(x)}</div>`).join('') : esc(v||'-');
  const copy=v&&['판매처','사업자번호','통합주소','전화번호','휴대폰번호','이메일','팩스번호'].includes(k)
    ?`<button class="copy-value" type="button" title="${esc(k)} 복사" aria-label="${esc(k)} 복사"><svg class="icon" aria-hidden="true"><use href="#i-copy"/></svg></button>`:'';
  return `<div class="info ${wide?'wide':''}"><div class="k">${esc(k)}</div><div class="v">${display}</div>${copy}</div>`;
}
function requestMap(row){
  if(drawer.open)drawer.close();
  document.dispatchEvent(new CustomEvent('account:locate',{detail:row}));
}

const drawer=$('#detailPanel');
let currentAccount=-1,detailTrigger,copyTimer;
function showDetail(r,trigger){
  const pos=filtered.indexOf(r);
  if(pos<0)return;
  if(!drawer.open)detailTrigger=trigger||document.activeElement;
  currentAccount=pos;
  const groups=[
    ['연락처',['전화번호','휴대폰번호','팩스번호','이메일','연락처출처','연락처출처URL']],
    ['기본 정보',['판매처명','대표자명','유형','영업방식','채널','채널명','사원명','사무소명','주소','상세주소']],
    ['관리 정보',['위탁재고관리처','위탁재고관리처명','CSO업체','CSO업체명','가격그룹','기준회전일','약정회전일','예외회전일','수금할인 그룹','유효시작일']],
    ['기타',['비고','생성자','생성일']]
  ];
  const optional=['연락처출처URL','이메일','휴대폰번호','팩스번호'];
  const wide=['이메일','연락처출처URL','비고','판매처명','주소','상세주소'];
  const groupHtml=([title,keys],open=false)=>`
    <details class="detail-group" ${open?'open':''}>
      <summary>${title}</summary>
      <div class="info-grid">${keys.filter(k=>!optional.includes(k)||val(r,k))
        .map(k=>info(k,val(r,k),wide.includes(k)||splitMulti(val(r,k)).length>2)).join('')}</div>
    </details>`;
  const contact=groupHtml(groups[0],true);
  const relations=`<details class="detail-group" open><summary>실납처별 채널 및 담당자</summary>${businessRelationsHtml(r)}</details>`;
  const byShip=resultFields.shipNameFilter||resultFields.shipCodeFilter;
  $('#detailContent').innerHTML=`
    <div class="detail-head">
      <div>${badges(r)} ${accountBadge(r)}</div>
      <h2>${esc(splitMulti(val(r,'판매처명'))[0]||'사업자 상세')}</h2>
      <div class="info-grid">
        ${info('판매처',val(r,'판매처'))}${info('사업자번호',val(r,'사업자번호'))}
        ${info('통합주소',val(r,'통합주소'),true)}
      </div>
      <button class="locate-account" id="detailMapBtn" type="button"><svg class="icon" aria-hidden="true"><use href="#i-map"/></svg>지도에서 보기</button>
    </div>
    ${byShip?relations+contact:contact+relations}
    ${groups.slice(1).map(group=>groupHtml(group)).join('')}
  `;
  $('#detailIndex').textContent=fmt(pos+1)+' / '+fmt(filtered.length);
  $('#prevAccount').disabled=pos===0;
  $('#nextAccount').disabled=pos===filtered.length-1;
  $('#detailMapBtn').onclick=()=>requestMap(r);
  $('#copyStatus').textContent='';
  $('#rows tr.is-selected')?.classList.remove('is-selected');
  $('#rows tr[data-i="'+pos+'"]')?.classList.add('is-selected');
  if(!drawer.open)drawer.showModal();
  $('#detailContent').scrollTop=0;
}
$('#detailClose').onclick=()=>drawer.close();
$('#prevAccount').onclick=()=>showDetail(filtered[currentAccount-1]);
$('#nextAccount').onclick=()=>showDetail(filtered[currentAccount+1]);
drawer.addEventListener('click',async event=>{
  if(event.target===drawer&&event.clientX<drawer.getBoundingClientRect().left){drawer.close();return;}
  const copy=event.target.closest('.copy-value');
  if(!copy)return;
  const field=copy.previousElementSibling;
  let message=copy.title+' 완료';
  try{await navigator.clipboard.writeText(field.innerText);}
  catch{
    if(!field.isConnected)return;
    getSelection().selectAllChildren(field);
    message='선택한 내용을 복사해 주세요.';
  }
  if(!field.isConnected)return;
  clearTimeout(copyTimer);
  $('#copyStatus').textContent=message;
  copyTimer=setTimeout(()=>{$('#copyStatus').textContent='';},1800);
});
drawer.addEventListener('close',()=>{
  if(drawer.open)return;
  $('#detailContent').replaceChildren();
  $('#rows tr.is-selected')?.classList.remove('is-selected');
  if(detailTrigger?.isConnected)detailTrigger.focus({preventScroll:true});
  detailTrigger=null;
});
async function init(){
  try{
    enableControls(false);
    const [baseResult,relationResult]=await Promise.allSettled([fetchEmbeddedDb(),fetchRelationDb()]);
    if(baseResult.status==='rejected')throw baseResult.reason;
    if(relationResult.status==='fulfilled')Object.assign(meta,relationResult.value);
    else{console.error(relationResult.reason);meta.relation_error=relationResult.reason?.message||'실납처 관계 DB 로드 실패';}
    fullView={rows:R,searchIndex,relByBiz,relShips};
    defaultView=AccountStatus.defaultView(fullView,I,REL_I,searchText);
    useAccountView(false);
    $('#rawCount').textContent=fmt(meta.original_record_count);
    $('#bizCount').textContent=fmt(meta.business_count);
    $('#sourceFile').textContent='261104 통합 마스터 DB';
    $('#sourceName').textContent='261104 통합 마스터 DB';
    $('#dataGuide').textContent=meta.relation_error?'실납처 관계 정보를 불러오지 못했습니다.':`실납처 ${fmt(meta.shipto_count||0)}개 연결 · 전화번호 등록 ${fmt(meta.contact_coverage['전화번호']||0)}개`;
    $('#ruleNote').textContent=meta.derived_rule;
    renderGuide();
    enableControls(true);
    setStatus(meta.relation_error?'관계 DB 오류':'DB 연결됨',meta.relation_error?'error':'ready');
    apply();
  }catch(e){
    console.error(e);
    setStatus('연결 실패','error');
    $('#mapState').textContent='기본 DB가 연결되지 않아 지도를 열 수 없습니다. 새로고침 후 다시 시도해 주세요.';
    $('#dataGuide').textContent='기본 DB를 불러오지 못했습니다. 새로고침 후 다시 확인해 주세요.';
    $('#rows').innerHTML=`<tr><td colspan="8" class="loading-cell">기본 DB 연결 실패<br><small>${esc(e.message)}</small></td></tr>`;
  }
}

let timer;
$('#q').addEventListener('input',()=>{
  clearTimeout(timer); timer=setTimeout(apply,180);
});
FILTERS.forEach(f=>$('#'+f.id).addEventListener('change',apply));
statusFields.forEach(id=>$('#'+id).addEventListener('change',event=>{
  useAccountView(event.target.checked);
  apply(event);
}));
FIELD_FILTERS.forEach(f=>$('#'+f.id).addEventListener('input',()=>{
  clearTimeout(timer); timer=setTimeout(apply,180);
}));
$('#clearBtn').onclick=()=>{$('#q').value='';apply();$('#q').focus({preventScroll:true});};
$('#resetFilters').onclick=()=>{
  useAccountView(false);
  FILTERS.forEach(f=>$('#'+f.id).value='');
  FIELD_FILTERS.forEach(f=>$('#'+f.id).value='');
  $('#q').value='';
  sortState={key:null,dir:null};
  apply();
};
document.querySelectorAll('th.sortable').forEach(th=>{
  const label=th.firstChild.textContent.trim();
  $('#resultSort').add(new Option(label+' ↑',th.dataset.sort+'|asc'));
  $('#resultSort').add(new Option(label+' ↓',th.dataset.sort+'|desc'));
  th.addEventListener('click',()=>{
    const k=th.dataset.sort;
    if(sortState.key!==k)sortState={key:k,dir:'asc'};
    else if(sortState.dir==='asc')sortState={key:k,dir:'desc'};
    else sortState={key:null,dir:null};
    apply();
  });
});
$('#resultSort').addEventListener('change',event=>{
  const [key,dir]=event.target.value.split('|');
  sortState=key?{key,dir}:{key:null,dir:null};
  apply();
});
$('#tableWrap').addEventListener('scroll',e=>{
  const el=e.currentTarget;
  if(el.scrollTop+el.clientHeight>=el.scrollHeight-300)renderNextChunk();
});

init();
