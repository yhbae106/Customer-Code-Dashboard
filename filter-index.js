/* Reuse matching rows for results, the map's type-independent scope and
   cascading filter choices. Keep caches isolated by active/full row array. */
const FilterIndex=(()=>{
  const caches=new WeakMap(),summaries=new WeakMap();
  const chunks=new Map();
  function tokens(value){
    let parts=chunks.get(value);
    if(!parts){parts=splitMulti(value);chunks.set(value,parts);}
    return parts;
  }
  function candidates(cache,query,fields){
    const {saleNameFilter:name,saleCodeFilter:code,shipNameFilter:ship,shipCodeFilter:dest}=fields;
    if(!query&&!name&&!code&&!ship&&!dest)return R;
    const keys=[query,name,code,ship,dest];
    const prev=cache.last;
    if(prev&&keys.every((key,i)=>key===prev.keys[i]))return prev.rows;
    const narrow=prev&&keys.every((key,i)=>key.includes(prev.keys[i]));
    const list=narrow?prev.indices:null;
    const rows=[],indices=[],nameCol=I['판매처명'],codeCol=I['판매처'];
    const end=list?list.length:R.length;
    for(let n=0;n<end;n++){
      const idx=list?list[n]:n;
      if(query&&!searchIndex[idx].includes(query))continue;
      const row=R[idx];
      if(name&&!row[nameCol].toLowerCase().includes(name))continue;
      if(code&&!row[codeCol].toLowerCase().includes(code))continue;
      if(ship||dest){
        const ok=relByBiz.matches?relByBiz.matches(idx,dest,ship):rowMatchesFieldQueries(row,fields);
        if(!ok)continue;
      }
      rows.push(row);indices.push(idx);
    }
    cache.last={rows,indices,keys};
    return rows;
  }
  function run(selections,query,fields){
    let cache=caches.get(R);
    if(!cache){cache={};caches.set(R,cache);}
    const source=candidates(cache,query,fields);
    const key=JSON.stringify(selections);
    if(cache.result?.source===source&&cache.result.key===key)return cache.result;
    const choices=FILTERS.map(()=>new Set());
    const columns=FILTERS.map(f=>I[f.key]);
    const active=[];
    for(let i=0;i<FILTERS.length;i++){
      const f=FILTERS[i],target=selections[f.id];
      if(target)active.push({i,target,col:columns[i],type:f.id==='typeFilter'});
    }
    if(!active.length&&source===R&&cache.all)return cache.all;
    if(source===R&&active.length===1&&cache.quick){
      const f=active[0],name=FILTERS[f.i].id+'='+f.target;
      if(cache.quick[name]){
        if(!cache.saved.has(name)){
          const summary=cache.quick[name];
          const rows=R.filter(r=>tokens(r[f.col]).includes(f.target));
          summaries.set(rows,summary);
          cache.saved.set(name,{key,source,rows,scope:f.type?source:rows,options:summary.options});
        }
        return cache.saved.get(name);
      }
    }
    const scope=active.some(f=>!f.type)?[]:source;
    const rows=active.length?[]:source;
    for(let n=0;n<source.length;n++){
      const row=source[n];
      let missing=-1;
      for(let j=0;j<active.length;j++){
        const f=active[j],value=row[f.col];
        if(value===f.target||(f.type?AccountTypes.matches(value,f.target):tokens(value).includes(f.target)))continue;
        if(missing!==-1){missing=-2;break;}
        missing=f.i;
      }
      if(missing===-2)continue;
      if(missing===-1){
        if(rows!==source)rows.push(row);
        for(let j=0;j<columns.length;j++)choices[j].add(row[columns[j]]);
      }else choices[missing].add(row[columns[missing]]);
      if(scope!==source&&(missing===-1||FILTERS[missing].id==='typeFilter'))scope.push(row);
    }
    const options={};
    for(let j=0;j<FILTERS.length;j++){
      const allowed=new Set();
      for(const value of choices[j])for(const v of tokens(value))allowed.add(v);
      options[FILTERS[j].id]=[...allowed].sort(collator.compare);
    }
    const result={key,source,rows,scope,options};
    if(!active.length&&source===R)cache.all=result;
    cache.result=result;
    return result;
  }
  function seed({rows,summary}){
    summaries.set(rows,summary);
    caches.set(rows,{all:{rows,scope:rows,source:rows,options:summary.options},
      quick:summary.quick,saved:new Map()});
  }
  return {run,tokens,seed,summary:rows=>summaries.get(rows)};
})();
