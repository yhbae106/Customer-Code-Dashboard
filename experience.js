/* Lightweight interaction layer: discovery, navigation, accessible results and KPI filters. */
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const navLinks=Array.from(document.querySelectorAll('.feature-link'));
  const searchIds=['q','typeFilter','modeFilter','channelFilter','officeFilter','staffFilter',
    'saleCodeFilter','saleNameFilter','shipCodeFilter','shipNameFilter'];
  const fieldNames={
    q:'전체 검색',typeFilter:'유형',modeFilter:'영업방식',channelFilter:'채널',
    officeFilter:'사무소',staffFilter:'영업담당',saleCodeFilter:'판매처 코드',
    saleNameFilter:'판매처명',shipCodeFilter:'실납처 코드',shipNameFilter:'실납처명'
  };
  const selectedFilterValues={
    '약국':{field:'typeFilter',value:'약국'},
    '간납':{field:'typeFilter',value:'간납'},
    '종합도매':{field:'typeFilter',value:'종합'},
    '기타':{field:'typeFilter',value:'기타'},
    '온라인':{field:'modeFilter',value:'온라인'}
  };
  const chipBar=$('activeFilters');
  const kpis=$('kpis');
  const filterToggle=$('filterToggle');
  const narrow=matchMedia('(max-width: 760px)');
  const themeToggle=$('themeToggle');
  const db=$('dbInfo');
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');

  function scrollToElement(el){
    if(el)el.scrollIntoView({behavior:reducedMotion.matches?'auto':'smooth',block:'start'});
  }
  function updateTheme(dark){
    document.documentElement.dataset.theme=dark?'dark':'light';
    themeToggle.setAttribute('aria-pressed',String(dark));
    themeToggle.title=dark?'밝은 화면으로 전환':'어두운 화면으로 전환';
  }
  updateTheme(document.documentElement.dataset.theme==='dark');
  themeToggle.addEventListener('click',()=>{
    updateTheme(document.documentElement.dataset.theme!=='dark');
    try{localStorage.setItem('customer-code:theme',document.documentElement.dataset.theme);}catch{}
  });
  document.addEventListener('click',event=>{
    if(db.open&&!db.contains(event.target))db.open=false;
  });
  db.addEventListener('focusout',event=>{
    if(event.relatedTarget&&!db.contains(event.relatedTarget))db.open=false;
  });

  // Desktop keeps the five common selectors visible. Phones show all
  // filters together, and active filter chips remain visible when closed.
  function setFilterOpen(open){
    filterToggle.setAttribute('aria-expanded',String(open));
    $('filterOptions').classList.toggle('expanded',open);
    filterToggle.querySelector('span').textContent=open?'접기':narrow.matches?'필터':'코드·명칭';
  }
  function adaptSearch(){
    $('q').placeholder=narrow.matches?'판매처명, 사업자번호, 연락처 검색':'판매처명, 사업자번호, 실납처, 담당자, 전화번호, 주소 검색';
    setFilterOpen(filterToggle.getAttribute('aria-expanded')==='true');
  }
  adaptSearch();
  narrow.addEventListener('change',adaptSearch);
  filterToggle.addEventListener('click',()=>setFilterOpen(filterToggle.getAttribute('aria-expanded')!=='true'));
  $('accountSearch').addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing&&event.target.type==='search'&&!$('q').disabled){
      event.preventDefault();
      apply();
      event.target.blur();
      scrollToElement(!$('shiptoPanel').hidden&&$('shiptoPanel').open?$('shiptoPanel'):$('accountResults'));
    }
  });

  function renderActiveFilters(){
    for(const id of searchIds)$(id).classList.toggle('applied',!!$(id).value);
    const active=searchIds.map(id=>{
      const el=$(id);
      if(!el||!el.value)return null;
      const label=el.tagName==='SELECT'
        ?el.options[el.selectedIndex]?.textContent||el.value
        :el.value.trim();
      return label?{id,label:fieldNames[id]+': '+label}:null;
    }).filter(Boolean);
    chipBar.replaceChildren();
    chipBar.hidden=active.length===0;
    if(!active.length)return;
    const prefix=document.createElement('span');
    prefix.className='active-filter-label';
    prefix.textContent='적용 조건';
    chipBar.appendChild(prefix);
    active.forEach(entry=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='active-filter-chip';
      button.dataset.clearFilter=entry.id;
      button.title=entry.label+' 해제';
      button.setAttribute('aria-label',button.title);
      const name=document.createElement('span');
      name.textContent=entry.label;
      const x=document.createElement('b');
      x.className='chip-x';
      x.setAttribute('aria-hidden','true');
      x.textContent='×';
      button.append(name,x);
      chipBar.appendChild(button);
    });
  }

  chipBar?.addEventListener('click',event=>{
    const button=event.target.closest('button[data-clear-filter]');
    if(!button)return;
    const field=$(button.dataset.clearFilter);
    if(!field)return;
    field.value='';
    field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
    (chipBar.querySelector('button')||$('q')).focus({preventScroll:true});
  });

  // Text fields debounce the actual query, so only their chips need an
  // immediate update. Selects and resets synchronously emit accounts:updated.
  for(const id of searchIds){
    if($(id).type==='search')$(id).addEventListener('input',renderActiveFilters);
  }
  renderActiveFilters();
  document.addEventListener('accounts:updated',renderActiveFilters);

  function activateNav(link){
    if(link.getAttribute('aria-current')==='location')return;
    navLinks.forEach(node=>{
      node.classList.toggle('is-active',node===link);
      if(node===link)node.setAttribute('aria-current','location');
      else node.removeAttribute('aria-current');
    });
  }
  activateNav(navLinks[0]);
  document.addEventListener('account:map-visibility',event=>activateNav(navLinks[event.detail?1:0]));
  let navFrame=0;
  // Keep the sticky desktop navigation aligned with manual scrolling.
  window.addEventListener('scroll',()=>{
    if(narrow.matches||navFrame)return;
    navFrame=requestAnimationFrame(()=>{
      navFrame=0;
      const line=Math.max(140,innerHeight*.33);
      const reachedEnd=scrollY+innerHeight>=document.documentElement.scrollHeight-2;
      const at=(id)=>$(id).getBoundingClientRect().top<=line;
      if(at('guidePanel')&&$('guideDisclosure').open)activateNav(navLinks[4]);
      else if(at('catalogPanel')||reachedEnd)activateNav(navLinks[2]);
      else if(!$('mapBody').hidden&&at('accountMap')&&!at('accountResults'))activateNav(navLinks[1]);
      else if(at('accountResults')||!document.activeElement?.id.startsWith('ship'))activateNav(navLinks[0]);
    });
  },{passive:true});
  function focusSearch(id){
    if(id==='shipNameFilter')setFilterOpen(true);
    if(location.hash)history.replaceState(null,'',location.pathname+location.search);
    const field=$(id);
    scrollToElement($('accountSearch'));
    if(!field.disabled)field.focus({preventScroll:true});
  }
  document.querySelector('.back-search').addEventListener('click',event=>{
    event.preventDefault();
    activateNav(navLinks[0]);
    focusSearch('q');
  });
  if(location.hash==='#guidePanel')$('guideDisclosure').open=true;
  navLinks.forEach(link=>{
    link.addEventListener('click',event=>{
      activateNav(link);
      const focusId=link.dataset.focus;
      if(focusId){
        event.preventDefault();
        focusSearch(focusId);
      }
      if(link.hash==='#guidePanel'){
        const guide=$('guideDisclosure');
        if(guide)guide.open=true;
      }
    });
  });

  $('accountSearch').addEventListener('focusin',event=>{
    const id=event.target.id;
    if(searchIds.includes(id))activateNav(id.startsWith('ship')?navLinks[3]:navLinks[0]);
  });
  $('catalogPanel').addEventListener('focusin',()=>activateNav(navLinks[2]));
  $('accountMap').addEventListener('focusin',event=>{if(event.target.id!=='mapToggle')activateNav(navLinks[1]);});
  $('guidePanel').addEventListener('focusin',()=>activateNav(navLinks[4]));

  document.querySelectorAll('th.sortable').forEach(th=>{
    th.tabIndex=0;
    th.setAttribute('aria-label',th.firstChild.textContent.trim()+' 정렬');
    th.addEventListener('keydown',event=>{
      if(event.key==='Enter'||event.key===' '){
        event.preventDefault();
        th.click();
      }
    });
  });

  function decorateKpis(){
    if(!kpis)return;
    kpis.querySelectorAll('.kpi').forEach(card=>{
      const name=card.querySelector('.label')?.textContent?.trim();
      const spec=selectedFilterValues[name];
      if(!spec)return;
      const field=$(spec.field);
      const available=Array.from(field?.options||[]).some(o=>o.value===spec.value);
      card.classList.add('kpi-clickable');
      card.setAttribute('role','button');
      card.tabIndex=available?0:-1;
      card.dataset.kpiFilter=name;
      const pressed=spec.field==='typeFilter'?AccountTypes.tokens(field.value).includes(spec.value):field.value===spec.value;
      card.setAttribute('aria-pressed',String(pressed));
      card.setAttribute('aria-disabled',String(!available));
      card.title=name+' 거래처';
    });
  }
  decorateKpis();
  if(kpis)new MutationObserver(decorateKpis).observe(kpis,{childList:true});
  function activateKpi(card){
    const spec=selectedFilterValues[card?.dataset.kpiFilter];
    if(!spec||card.getAttribute('aria-disabled')==='true')return;
    const field=$(spec.field);
    if(!field)return;
    field.value=field.value===spec.value?'':spec.value;
    field.dispatchEvent(new Event('change',{bubbles:true}));
    const next=kpis.querySelector('[data-kpi-filter="'+card.dataset.kpiFilter+'"]');
    next?.focus({preventScroll:true});
    if($('mapBody').hidden){
      if($('accountResults').getBoundingClientRect().top>innerHeight-145)scrollToElement($('accountResults'));
    }else scrollToElement($('accountMap'));
  }
  kpis?.addEventListener('click',event=>{
    const card=event.target.closest('.kpi-clickable');
    if(card)activateKpi(card);
  });
  kpis?.addEventListener('keydown',event=>{
    if(event.key!=='Enter'&&event.key!==' ')return;
    const card=event.target.closest('.kpi-clickable');
    if(card){
      event.preventDefault();
      activateKpi(card);
    }
  });

  document.addEventListener('keydown',event=>{
    if($('detailPanel').open||event.isComposing)return;
    if(event.key==='Escape'&&db.open){db.open=false;db.querySelector('summary').focus();return;}
    if(event.key==='/'&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.target.matches('input,select,textarea,[contenteditable]')){
      event.preventDefault();
      focusSearch('q');
    }
    if(event.key==='Escape'&&document.activeElement?.id==='q'&&$('q').value){
      $('q').value='';
      $('q').dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
})();
