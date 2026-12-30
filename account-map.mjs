import {AREA,ROAD,BUILDING,MANUAL,streetAddress,readMapData} from './map-lookup.mjs?v=20261230-fast1';

const names=['미확인','시·군·구','도로 주변','건물 주소 일치','직접 지정'];
const descriptions=[
  '주소를 한 곳으로 특정할 수 없어 핀을 표시하지 않습니다.',
  '시·군·구 대표 위치입니다. 방문 전 주소를 확인하세요.',
  '같은 도로의 인근 건물 기준입니다. 방문 전 주소를 확인하세요.',
  '도로명과 건물번호가 일치하는 공개 좌표입니다.',
  '이 브라우저에서 직접 지정한 위치입니다.'
];
const el=id=>document.getElementById(id);
const nameOf=o=>splitMulti(val(o.row,'판매처명'))[0]||'판매처';
const typeOf=o=>o.types.join(' · ');
const addressOf=o=>val(o.row,'통합주소');
const coordsOf=o=>[o.y,o.x];
const precision=k=>'<span class="location-kind kind-'+k+'">'+names[k]+'</span>';
const inKorea=([y,x])=>Number.isFinite(y)&&Number.isFinite(x)&&y>32.8&&y<39&&x>124&&x<132.2;

async function matches(){
  // Pin IDs and saved positions always use unfiltered master order.
  // Only used when a build index is unavailable. Saved IDs still use
  // the original unfiltered master even if only active rows are on screen.
  const source=fullView||await getSupplement();
  const addresses=source.rows.map(row=>val(row,'통합주소'));
  // Run the initial nationwide address join off the UI thread.
  let worker;
  try{
    const result=await new Promise((resolve,reject)=>{
      worker=new Worker(new URL('map-lookup.mjs?v=20261230-fast1',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
      worker.onerror=()=>reject(Error('주소 검색을 시작하지 못했습니다.'));
      worker.postMessage(addresses);
    });
    return result;
  }finally{worker?.terminate();}
}

// A world-pixel grid limits live markers to roughly the number of cells
// on screen. Merge nearby centroids across cell edges to keep targets apart.
function cluster(items,map){
  const cells=new Map(),zoom=map.getZoom(),scale=map.getZoomScale(zoom,0);
  const size=zoom>=15?43:56;
  for(const o of items){
    if(!o.pixel)o.pixel=map.project(coordsOf(o),0);
    const {x,y}=o.pixel;
    const key=Math.floor(x*scale/size)+':'+Math.floor(y*scale/size);
    let g=cells.get(key);
    if(!g){g={points:[],x:0,y:0};cells.set(key,g);}
    g.points.push(o);
    g.x+=x*scale;g.y+=y*scale;
  }
  const groups=[];
  for(const g of cells.values()){
    const n=g.points.length;
    g.x/=n;g.y/=n;
    const near=groups.find(a=>Math.hypot(g.x-a.x,g.y-a.y)<size*.76);
    if(!near){groups.push(g);continue;}
    const w=n/(n+near.points.length);
    near.x+=(g.x-near.x)*w;near.y+=(g.y-near.y)*w;
    for(const o of g.points)near.points.push(o);
  }
  return groups;
}

function mapLinks(o){
  const streets=splitMulti(val(o.row,'주소')),numbers=splitMulti(val(o.row,'상세주소'));
  const queries=streets.map((street,i)=>{
    const full=street+' '+(numbers[i]||'');
    return streetAddress(full)||(/^[가-힣]{2,} /.test(full)?full.split(/[,(]/)[0].trim():'');
  }).filter(Boolean);
  return queries.map((value,i)=>{
    const address=encodeURIComponent(value);
    const suffix=queries.length>1?' '+(i+1):'';
    return '<a href="https://map.kakao.com/link/search/'+address+'" target="_blank" rel="noopener noreferrer">카카오맵'+suffix+' ↗</a>'+
      '<a href="https://map.naver.com/p/search/'+address+'" target="_blank" rel="noopener noreferrer">네이버 지도'+suffix+' ↗</a>';
  }).join('');
}

export async function createMap(prepared){
  const [{coords,regions},outline]=prepared?[prepared,prepared.outline]:await Promise.all([
    descriptor?AccountPack.fetchPart(descriptor,'locations').catch(matches):matches(),
    readMapData('kr-outline')
  ]);
  const key='customer-code:map:v1:'+meta.sourceVersion;
  let saved={};
  try{
    const stored=JSON.parse(localStorage.getItem(key));
    if(stored&&typeof stored==='object'&&!Array.isArray(stored))saved=stored;
  }catch{/* Storage can be disabled. Search and map viewing still work. */}
  const map=L.map('mapView',{
    center:[36,127.5],zoom:7,minZoom:5,maxZoom:19,zoomSnap:.25,zoomControl:false,
    scrollWheelZoom:false,preferCanvas:true,zoomAnimation:false,attributionControl:false,
    maxBounds:[[30,119],[42,138]],maxBoundsViscosity:.8
  });
  L.control.zoom({position:'topleft',zoomInTitle:'지도 확대',zoomOutTitle:'지도 축소'}).addTo(map);
  const attribution=L.control.attribution({prefix:false}).addTo(map);
  const localCredit='<a href="https://github.com/southkorea/southkorea-maps/tree/master/kostat/2018" target="_blank" rel="noopener noreferrer">통계청 2018 경계</a>';
  const osmCredit='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
  map.createPane('outlinePane').style.zIndex='160';
  const country=L.geoJSON(outline.map(coordinates=>({type:'MultiPolygon',coordinates})),{
    pane:'outlinePane',interactive:false,style:{fillColor:'#284b59',fillOpacity:1,color:'#46707e',weight:.75,opacity:.85}
  });
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,updateWhenIdle:true,keepBuffer:1,attribution:osmCredit
  });
  const notice=el('mapNotice');
  let tileError=false;
  tiles.on('loading',()=>{tileError=false;});
  tiles.on('tileerror',()=>{tileError=true;});
  tiles.on('load',()=>{
    if(map.hasLayer(tiles)){
      notice.hidden=!tileError;
      notice.textContent='일부 배경 지도를 불러오지 못했습니다. 주소는 지도 앱에서 확인하세요.';
    }
  });
  function background(){
    const overview=map.getZoom()<9;
    if(map.getZoom()<13){
      // Keep local boundaries under the online tiles when a network blocks them.
      if(!map.hasLayer(country)){country.addTo(map);attribution.addAttribution(localCredit);}
    }else{
      if(map.hasLayer(country)){map.removeLayer(country);attribution.removeAttribution(localCredit);}
    }
    if(overview){
      if(!editing)notice.hidden=true;
      if(map.hasLayer(tiles))map.removeLayer(tiles);
    }else if(!map.hasLayer(tiles))tiles.addTo(map);
  }
  const points=new Array(meta.business_count);
  function pointFor(row){
    const id=(row.original||row).masterId;
    if(points[id])return points[id];
    const region=regions[coords[id*4+1]];
    const o={row,id,p:region?.[0]||'',d:region?.[1]||'',types:AccountTypes.tokens(val(row,'유형')),pixel:null};
    position(o);
    points[id]=o;
    return o;
  }
  function position(o){
    const i=o.id*4;
    const custom=saved[o.id];
    if(Array.isArray(custom)&&inKorea(custom)){
      o.k=MANUAL;[o.y,o.x]=custom;
    }else{
      o.k=coords[i];o.y=coords[i+2];o.x=coords[i+3];
    }
    o.pixel=null;
  }
  const layer=L.layerGroup().addTo(map);
  const province=el('mapProvince'),district=el('mapDistrict'),kinds=el('mapKinds');
  const typeButtons=el('mapTypes'),multi=el('mapMulti'),typeField=el('typeFilter');
  const list=el('mapList'),counter=el('mapListCount'),back=el('mapBack'),empty=el('mapEmpty');
  let results=[],display=[],mapped=[],visible=[],listItems=[],selected=null,group=null;
  let kind=-1,limit=0,frame=0,editing=false,national=false,drawn=false;
  const focusZoom=o=>o.k===AREA?11:o.k===ROAD?15:17;
  const selectOptions=(node,counts,label,keep='')=>{
    if(keep&&!counts.has(keep))counts.set(keep,0);
    node.replaceChildren(new Option(label,''),
      ...[...counts].sort(([a],[b])=>collator.compare(a,b)).map(([v,n])=>new Option(v+' · '+fmt(n),v)));
    node.value=keep;
  };
  function fillDistrict(keep=''){
    const counts=new Map(),p=province.value;
    if(p)for(const o of results)if(o.p===p&&o.d)counts.set(o.d,(counts.get(o.d)||0)+1);
    selectOptions(district,counts,'시·군·구 전체',keep);
    district.disabled=!province.value;
  }
  for(const type of ['',...AccountTypes.labels]){
    const button=document.createElement('button');
    button.type='button';
    button.dataset.type=type;
    button.append(type||'유형 전체',document.createElement('b'));
    typeButtons.append(button);
  }
  let lastScope,lastCounts;
  function renderTypes(){
    const p=province.value,d=district.value;
    const selected=AccountTypes.tokens(typeField.value);
    if(lastScope!==typeScope||lastCounts.p!==p||lastCounts.d!==d){
      const counts=new Map();
      let total=0;
      for(const row of typeScope){
        if(p||d){
          const o=pointFor(row);
          if((p&&p!==o.p)||(d&&d!==o.d))continue;
        }
        total++;
        for(const type of AccountTypes.tokens(val(row,'유형')))counts.set(type,(counts.get(type)||0)+1);
      }
      lastScope=typeScope;lastCounts={p,d,counts,total};
    }
    const {counts,total}=lastCounts;
    for(const button of typeButtons.children){
      const type=button.dataset.type;
      const count=type?counts.get(type)||0:total;
      const active=type?selected.includes(type):!selected.length;
      button.setAttribute('aria-pressed',String(active));
      button.disabled=!!type&&!count&&!active;
      button.querySelector('b').textContent=fmt(count);
    }
    if(selected.length>1)multi.checked=true;
  }
  typeButtons.onclick=event=>{
    const button=event.target.closest('button[data-type]');
    if(!button||button.disabled)return;
    const type=button.dataset.type;
    const current=AccountTypes.tokens(typeField.value);
    if(!type)setAccountTypes([]);
    else if(multi.checked)setAccountTypes(current.includes(type)?current.filter(v=>v!==type):[...current,type]);
    else setAccountTypes(current.length===1&&current[0]===type?[]:[type]);
  };
  multi.onchange=()=>{
    const current=AccountTypes.tokens(typeField.value);
    if(!multi.checked&&current.length>1)setAccountTypes(current.slice(-1));
  };
  el('resetFilters').addEventListener('click',()=>{multi.checked=false;});
  let provinceGroups;
  function selectKind(){
    const p=province.value,d=district.value;
    const counts=[0,0,0,0,0];
    let total=0;
    display=[];mapped=[];provinceGroups=new Map();
    for(const o of results){
      if((p&&o.p!==p)||(d&&o.d!==d))continue;
      total++;counts[o.k]++;
      if(kind>=0&&o.k!==kind)continue;
      display.push(o);
      if(!o.k)continue;
      mapped.push(o);
      let g=provinceGroups.get(o.p);
      if(!g){g={p:o.p,n:0,x:0,y:0};provinceGroups.set(o.p,g);}
      g.n++;g.x+=o.x;g.y+=o.y;
    }
    kinds.innerHTML=[-1,BUILDING,ROAD,AREA,0,MANUAL].filter(k=>k!==MANUAL||counts[k]||kind===k).map(k=>{
      const n=k<0?total:counts[k];
      return '<button type="button" class="kind-'+k+'" data-kind="'+k+'" aria-pressed="'+(kind===k)+'" '+(n||k===kind||k===-1?'':'disabled')+'>'+
        (k<0?'전체':names[k])+' <b>'+fmt(n)+'</b></button>';
    }).join('');
  }
  function bounds(items){
    const b=L.latLngBounds([]);
    for(const o of items)b.extend(coordsOf(o));
    return b;
  }
  function fit(items,full=false){
    if(full){
      map.fitBounds([[33.06,124.5],[38.65,130.9]],{animate:false,maxZoom:7.25,padding:[14,20]});
      national=true;
    }else if(items.length){
      let max=11;
      for(const o of items)max=Math.max(max,focusZoom(o));
      map.fitBounds(bounds(items),{animate:false,maxZoom:max,padding:[36,44]});
    }
    scheduleDraw();
  }
  function resetView(updateTypes=true){
    stopEditing();
    selected=null;group=null;map.closePopup();
    if(updateTypes)renderTypes();
    selectKind();
    // Keep the nationwide wholesale overview available with inactive accounts hidden.
    national=provinceGroups.size>=6&&mapped.length>=50;
    if(display.length===1)select(display[0]);
    else fit(mapped,national);
  }
  function reset(){
    province.value='';fillDistrict();kind=-1;resetView();
  }
  province.onchange=()=>{fillDistrict();kind=-1;resetView();};
  district.onchange=()=>{kind=-1;resetView();};
  kinds.onclick=event=>{
    const button=event.target.closest('[data-kind]');
    if(!button)return;
    const next=Number(button.dataset.kind);
    kind=kind===next?-1:next;resetView(false);
  };
  el('mapReset').onclick=reset;

  function marker(latlng,cls,html,label,action,size){
    const icon=L.divIcon({className:'geo-marker '+cls,html,iconSize:size});
    const pin=L.marker(latlng,{icon,title:label,keyboard:true,autoPanOnFocus:false,riseOnHover:true}).addTo(layer);
    const node=pin.getElement();
    node.setAttribute('aria-label',label);
    node.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();action();}
    });
    pin.on('click',action);
  }
  // Space the province labels beside the peninsula at national scale. The
  // dots are group centres, never an individual's street address.
  function drawNational(){
    const groups=provinceGroups;
    const {x:w,y:h}=map.getSize();
    const width=w<440?91:111,offset=Math.min(w/2-8-width/2,h*.52);
    const west=['서울','인천','충남','세종','대전','전북','광주','전남','제주'];
    for(const left of [true,false]){
      const side=[...groups.values()].filter(g=>west.includes(g.p)===left).sort((a,b)=>b.y/b.n-a.y/a.n);
      const x=w/2+(left?-1:1)*offset;
      const spacing=Math.min(49,(h-114)/Math.max(1,side.length-1));
      side.forEach((g,i)=>{
        const center=[g.y/g.n,g.x/g.n],name=g.p||'직접 지정';
        const y=(h+8)/2+(i-(side.length-1)/2)*spacing;
        const anchor=map.containerPointToLatLng([x,y]);
        const color='#75e8cf';
        L.polyline([center,anchor],{color,weight:1,opacity:.59,interactive:false}).addTo(layer);
        L.circleMarker(center,{color:'#10232d',weight:1.5,radius:3.5+Math.min(4,Math.sqrt(g.n)/30),
          fillColor:color,fillOpacity:1,interactive:false}).addTo(layer);
        const html='<span>'+esc(name)+'</span><b>'+fmt(g.n)+'</b>';
        marker(anchor,'province-pin',html,name+' '+fmt(g.n)+'곳 확대',()=>{
          if(!g.p){kind=MANUAL;resetView();return;}
          province.value=g.p;fillDistrict();resetView();
        },[width,32]);
      });
    }
  }
  function zoomGroup(points){
    selected=null;group=null;map.closePopup();
    const same=points.every(o=>o.x===points[0].x&&o.y===points[0].y);
    if(same||map.getZoom()>=18){
      selected=null;group=points;
      map.setView(coordsOf(points[0]),Math.max(map.getZoom(),focusZoom(points[0])),{animate:false});
      showGroup(points);
      return;
    }
    const z=map.getZoom();
    fit(points);
    if(map.getZoom()<=z)map.setView(bounds(points).getCenter(),Math.min(19,z+2),{animate:false});
  }
  function drawMarkers(){
    const scale=map.getZoomScale(map.getZoom(),0);
    for(const g of cluster(visible,map)){
      const points=g.points,o=points[0],n=points.length;
      if(n>1){
        const k=points.every(item=>item.k===o.k)?o.k:-1;
        const size=n>999?49:n>99?43:36;
        const center=map.unproject([g.x/scale,g.y/scale],0);
        marker(center,'cluster-pin kind-'+k,'<b>'+fmt(n)+'</b>',fmt(n)+'곳 조회',()=>zoomGroup(points),[size,size]);
      }else{
        marker(coordsOf(o),'single-pin kind-'+o.k,'<span></span>',nameOf(o)+' · '+typeOf(o)+' · '+names[o.k],()=>select(o),[30,30]);
      }
    }
  }
  function draw(){
    frame=0;
    if(el('mapBody').hidden)return;
    layer.clearLayers();
    background();
    empty.hidden=editing||!!(selected?selected.k:mapped.length);
    if(!empty.hidden)empty.textContent=display.length?'위치를 확인할 수 없습니다. 목록에서 주소를 확인하거나 직접 위치를 지정하세요.':'조회 조건에 맞는 거래처가 없습니다.';
    if(editing)return;
    if(national){
      visible=display;
      drawNational();
    }else{
      const b=map.getBounds(),s=b.getSouth(),n=b.getNorth(),e=b.getEast(),w=b.getWest();
      visible=!mapped.length?display:mapped.filter(o=>o.y>=s&&o.y<=n&&o.x>=w&&o.x<=e);
      drawMarkers();
    }
    if(!selected&&!group)showList(visible,national?'조회 거래처':mapped.length?'지도 안 거래처':'거래처');
    if(selected?.k)highlight(selected);
    el('mapHint').textContent=national?'지역명을 누르면 확대됩니다. '+(mapped.length<display.length?'미확인 '+fmt(display.length-mapped.length)+'곳은 목록에만 표시됩니다.':''):
      '숫자를 누르면 확대됩니다. 같은 위치의 거래처는 목록에서 선택하세요.';
    drawn=true;
    const size=map.getSize();
    lastWidth=size.x;lastHeight=size.y;
  }
  function scheduleDraw(){
    if(!frame)frame=requestAnimationFrame(draw);
  }
  function inspect(){
    national=false;
    if(!editing){selected=null;group=null;map.closePopup();}
  }
  map.on('dragstart boxzoomstart',inspect);
  map.on('zoomstart',()=>{national=false;});
  map.on('moveend zoomend',scheduleDraw);
  map.on('click',()=>{if(!editing&&selected)back.click();});
  let lastWidth,lastHeight;
  const resize=new ResizeObserver(()=>{
    const view=el('mapView');
    if(el('mapBody').hidden||!drawn||(lastWidth===view.clientWidth&&lastHeight===view.clientHeight))return;
    map.invalidateSize({animate:false,pan:false});
    if(national)fit(mapped,true);
    else scheduleDraw();
  });
  resize.observe(el('mapView'));

  function appendList(){
    const end=Math.min(listItems.length,limit+35);
    const html=[];
    for(;limit<end;limit++){
      const o=listItems[limit];
      html.push('<button class="map-row" type="button" data-index="'+limit+'"><span><strong>'+
        esc(nameOf(o))+'</strong>'+precision(o.k)+'</span><small>'+accountBadge(o.row)+'<b class="map-type-text">'+esc(typeOf(o))+'</b>'+esc(addressOf(o)||'주소 없음')+'</small></button>');
    }
    if(limit<listItems.length)html.push('<button class="map-more" type="button">더 보기</button>');
    list.insertAdjacentHTML('beforeend',html.join(''));
  }
  function showList(items,title){
    back.hidden=!group;
    counter.textContent=title+' '+fmt(items.length)+'곳';
    listItems=items;limit=0;list.replaceChildren();list.scrollTop=0;
    if(items.length)appendList();
    else list.innerHTML='<p class="map-note">'+(display.length?'이 범위에는 거래처가 없습니다. 지도를 이동하거나 전체 보기를 선택하세요.':'위의 검색 조건을 변경하세요.')+'</p>';
  }
  function showGroup(items){
    showList(items,items.every(o=>o.k===AREA)?'같은 지역':'모인 거래처');
    const text=items.every(o=>o.k===AREA)?'시·군·구 기준':'가까운 위치';
    L.popup({closeButton:false,autoPan:false,offset:[0,-18]})
      .setLatLng(coordsOf(items[0])).setContent(text+' · '+fmt(items.length)+'곳<br>목록에서 거래처를 선택하세요.').openOn(map);
  }
  function highlight(o){
    const icon=L.divIcon({className:'selected-pin kind-'+o.k,iconSize:[22,22],html:'<span></span>'});
    L.marker(coordsOf(o),{icon,interactive:false,keyboard:false,zIndexOffset:10000}).addTo(layer);
  }
  function select(o){
    if(editing)return;
    national=false;
    selected=o;map.closePopup();back.hidden=false;
    counter.textContent='선택한 거래처';
    const codes=splitMulti(val(o.row,'판매처')).join(' · ');
    list.innerHTML='<div class="map-selected">'+accountBadge(o.row)+'<b class="map-type-text">'+esc(typeOf(o))+'</b>'+precision(o.k)+'<h3>'+esc(nameOf(o))+'</h3>'+
      '<small>판매처 '+esc(codes||'–')+'</small><p>'+esc(addressOf(o)||'주소 없음')+'</p>'+
      '<p class="map-note">'+descriptions[o.k]+'</p>'+
      '<div class="map-actions">'+mapLinks(o)+'<button type="button" data-detail>거래처 상세</button></div>'+
      '<div class="map-actions edit-actions"><button type="button" data-edit>위치 '+(o.k===MANUAL?'수정':'지정')+'</button>'+
      (o.k===MANUAL?'<button type="button" data-undo>지정 해제</button>':'')+'</div></div>';
    list.scrollTop=0;
    if(o.k){
      map.setView(coordsOf(o),focusZoom(o),{animate:false});
      L.popup({closeButton:false,autoPan:false,offset:[0,-16],maxWidth:Math.min(255,map.getSize().x-72)})
        .setLatLng(coordsOf(o)).setContent('<b>'+esc(nameOf(o))+'</b> <span class="map-type-text">'+esc(typeOf(o))+'</span><br>'+names[o.k]+' · '+esc(streetAddress(addressOf(o))||o.d)).openOn(map);
    }else{
      empty.hidden=false;empty.textContent=descriptions[0];
    }
    scheduleDraw();
  }
  back.onclick=()=>{
    if(editing)stopEditing();
    map.closePopup();
    if(selected&&group){selected=null;showGroup(group);}
    else{selected=null;group=null;}
    scheduleDraw();
  };
  list.onclick=event=>{
    const btn=event.target.closest('button');
    if(!btn)return;
    if(btn.matches('.map-more')){btn.remove();appendList();return;}
    if(btn.matches('[data-index]')){
      select(listItems[Number(btn.dataset.index)]);
      if(matchMedia('(max-width: 850px)').matches)el('mapView').scrollIntoView({block:'center'});
    }else if(btn.matches('[data-detail]')){
      showDetail(selected.row,btn);
    }else if(btn.matches('[data-edit]'))startEditing();
    else if(btn.matches('[data-undo]'))storePin(null);
  };

  function startEditing(){
    if(!selected)return;
    editing=true;
    map.closePopup();layer.clearLayers();
    el('mapEditor').hidden=false;el('mapView').classList.add('is-editing');
    list.querySelectorAll('button').forEach(b=>b.disabled=true);
    if(!selected.k)map.setView([36,127.5],7,{animate:false});
    el('mapView').scrollIntoView({block:'center'});
    scheduleDraw();
  }
  function stopEditing(){
    if(editing)notice.hidden=true;
    editing=false;
    el('mapEditor').hidden=true;el('mapView').classList.remove('is-editing');
  }
  function storePin(coords){
    if(!selected)return;
    const update={...saved};
    if(coords)update[selected.id]=coords;
    else delete update[selected.id];
    try{localStorage.setItem(key,JSON.stringify(update));}
    catch{
      notice.textContent='이 브라우저에서 위치를 저장할 수 없습니다.';
      notice.hidden=false;return;
    }
    saved=update;position(selected);stopEditing();
    kind=-1;group=null;selectKind();select(selected);
  }
  el('mapSave').onclick=()=>{
    const {lat,lng}=map.getCenter();
    if(!inKorea([lat,lng])||map.getZoom()<15||tileError||tiles.isLoading()){
      notice.textContent='국내 거리 지도가 보이도록 충분히 확대하고 로딩이 끝난 후 저장하세요.';
      notice.hidden=false;return;
    }
    notice.hidden=true;
    storePin([Number(lat.toFixed(6)),Number(lng.toFixed(6))]);
  };
  el('mapCancel').onclick=()=>{stopEditing();notice.hidden=true;select(selected);};

  return {
    update(rows,requested,keepRegion){
      map.invalidateSize({pan:false,animate:false});
      const counts=new Map();
      results=rows.map(row=>{
        const point=pointFor(row);
        point.row=row;
        if(point.p)counts.set(point.p,(counts.get(point.p)||0)+1);
        return point;
      });
      const p=keepRegion?province.value:'',d=keepRegion?district.value:'';
      selectOptions(province,counts,'시·도 전체',p);
      fillDistrict(d);
      if(!keepRegion)kind=-1;
      if(requested&&rows.includes(requested)){
        stopEditing();group=null;renderTypes();selectKind();select(pointFor(requested));
      }else resetView();
    }
  };
}
