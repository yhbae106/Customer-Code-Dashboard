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
  let css;
  async function initialize(){
    message('거래처 위치를 불러오고 있습니다.');
    const [module]=await Promise.all([
      import('./account-map.mjs?v=20261229-status1'),
      window.L||asset('script','vendor/leaflet/leaflet.js?v=1.9.4'),
      css||=asset('link','vendor/leaflet/leaflet.css?v=1.9.4').catch(err=>{css=null;throw err;})
    ]);
    return module.createMap();
  }
  function render(keepRegion=false){
    if(body.hidden||!fullView||$('#q').disabled)return;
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
    body.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    $('#mapToggleLabel').textContent='접기';
    document.querySelectorAll('.feature-link').forEach(el=>el.classList.toggle('is-active',el===nav));
    render();
    scroll();
  }
  function refresh(event){
    requested=null;
    const types=AccountTypes.tokens($('#typeFilter').value);
    if(fullView)$('#mapSummary').textContent=(types.length?types.join(' + '):'조회')+' '+fmt(filtered.length)+'곳 · 판매처 기준';
    render(event?.detail?.keepRegion);
  }
  toggle.onclick=()=>{
    if(body.hidden){open();return;}
    body.hidden=true;
    toggle.setAttribute('aria-expanded','false');
    $('#mapToggleLabel').textContent='지도 열기';
    nav.classList.remove('is-active');
    $('.feature-link').classList.add('is-active');
    if(location.hash==='#accountMap')history.replaceState(null,'',location.pathname+location.search);
  };
  nav.addEventListener('click',event=>{event.preventDefault();open();});
  document.addEventListener('accounts:updated',refresh);
  document.addEventListener('account:locate',event=>open(event.detail));
  window.addEventListener('hashchange',()=>{if(location.hash==='#accountMap')open();});
  refresh();
  if(location.hash==='#accountMap')open();
})();
