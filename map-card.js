// Keep the large location index and the map engine off the initial search path.
(()=>{
  'use strict';
  const card=$('#accountMap'),toggle=$('#mapToggle'),body=$('#mapBody');
  const status=$('#mapState'),content=$('#mapContent'),nav=$('.map-link');
  let controller,loading,requested;
  const message=text=>{status.hidden=false;status.textContent=text;};
  const scroll=()=>card.scrollIntoView({block:'start'});
  function asset(type,path){
    return new Promise((resolve,reject)=>{
      const node=document.createElement(type);
      node.onload=resolve;
      node.onerror=()=>{node.remove();reject(Error('지도 파일 로드 실패'));};
      if(type==='script')node.src=path;
      else{node.rel='stylesheet';node.href=path;}
      document.head.append(node);
    });
  }
  let css,prepared,engine;
  const constrained=()=>navigator.connection?.saveData||/2g/.test(navigator.connection?.effectiveType||'');
  async function prepareLocal(info){
    if(!info||info.version!==AccountPack.version)return null;
    let worker;
    try{
      const result=await new Promise((resolve,reject)=>{
        worker=new Worker('map-lookup.mjs?v=20261230-fast1',{type:'module'});
        worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
        worker.onerror=()=>reject(Error('지도 인덱스를 준비하지 못했습니다.'));
        worker.postMessage({id:info.files.locations,version:info.version,sourceVersion:info.sourceVersion});
      });
      if(result.coords.length!==info.manifest.business_count*4)throw Error('좌표 건수 불일치');
      return {...result,sourceVersion:info.sourceVersion};
    }finally{worker?.terminate();}
  }
  function prepare(){
    return prepared||=lookupReady.then(prepareLocal).catch(()=>null);
  }
  // Keep the first paint and the initial search ahead of map traffic.
  // No third-party tile or Leaflet request until the map is actually opened.
  function warm(){if(!constrained()&&!document.hidden)prepare();}
  for(const target of [nav,toggle]){
    target.addEventListener('pointerenter',warm);
    target.addEventListener('focus',warm);
  }
  function warmAfterResults(){
    if(!descriptor||constrained())return;
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(window.requestIdleCallback)requestIdleCallback(warm,{timeout:1500});
      else setTimeout(warm,200);
    }));
  }
  if(defaultView)warmAfterResults();
  else document.addEventListener('accounts:updated',warmAfterResults,{once:true});
  function startEngine(){
    return engine||=Promise.all([
      import('./account-map.mjs?v=20261230-fast1'),
      window.L||asset('script','vendor/leaflet/leaflet.js?v=1.9.4'),
      css||=asset('link','vendor/leaflet/leaflet.css?v=1.9.4').catch(err=>{css=null;throw err;})
    ]).catch(error=>{engine=null;throw error;});
  }
  async function initialize(){
    message('거래처 위치를 불러오고 있습니다.');
    const [[module],data]=await Promise.all([startEngine(),prepare()]);
    return module.createMap(data?.sourceVersion===meta.sourceVersion?data:null);
  }
  function render(keepRegion=false){
    if(body.hidden||!defaultView||$('#q').disabled)return;
    if(controller){
      status.hidden=true;content.hidden=false;
      controller.update(filtered,requested,keepRegion===true);
      requested=null;
    }else if(!loading){
      loading=initialize().then(map=>{
        controller=map;
        render();
      }).catch(error=>{
        loading=null;
        console.warn('거래처 지도',error);
        content.hidden=true;
        message('지도를 열 수 없습니다. 기존 판매처 조회는 계속 사용할 수 있습니다. ');
        const retry=document.createElement('button');
        retry.type='button';retry.textContent='다시 시도';retry.onclick=render;
        status.append(retry);
      });
    }
  }
  function open(row){
    requested=row;
    // A direct map link can start assets in parallel with the master DB.
    if(!defaultView){prepare();startEngine().catch(()=>{});}
    body.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    $('#mapToggleLabel').textContent='접기';
    document.dispatchEvent(new CustomEvent('account:map-visibility',{detail:true}));
    render();
    scroll();
  }
  function refresh(event){
    requested=null;
    const types=AccountTypes.tokens($('#typeFilter').value);
    if(defaultView)$('#mapSummary').textContent=(types.length?types.join(' + '):'조회')+' '+fmt(filtered.length)+'곳 · 판매처 기준';
    render(event?.detail?.keepRegion);
  }
  toggle.onclick=()=>{
    if(body.hidden){open();return;}
    body.hidden=true;
    toggle.setAttribute('aria-expanded','false');
    $('#mapToggleLabel').textContent='지도 열기';
    document.dispatchEvent(new CustomEvent('account:map-visibility',{detail:false}));
    if(location.hash==='#accountMap')history.replaceState(null,'',location.pathname+location.search);
  };
  nav.addEventListener('click',event=>{event.preventDefault();open();});
  document.addEventListener('accounts:updated',refresh);
  document.addEventListener('account:locate',event=>open(event.detail));
  window.addEventListener('hashchange',()=>{if(location.hash==='#accountMap')open();});
  refresh();
  if(location.hash==='#accountMap')open();
})();
