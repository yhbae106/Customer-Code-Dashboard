// Create disposable, versioned Pages assets exclusively from validated data.
// No originals are edited. A client can always fall back to the master files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import AccountStatus from '../account-status.js';
import AccountPack from '../account-pack.js';

const {version,columns,searchColumns,text,read}=AccountPack;
const relHeader=['사업자번호','판매처명','실납처','실납처명','채널','채널명','사무소명','사원명'];
function packColumns(rows,header,i){
  return header.slice(0,-1).map((key,col)=>{
    const values=rows.map(r=>r[col]);
    // Most ship-to names and codes repeat their own seller fields.
    const copy=key==='실납처'?i['판매처']:key==='실납처명'?i['판매처명']:undefined;
    if(copy!==undefined)return {values:values.map((v,n)=>v===rows[n][copy]?null:v),copy};
    const distinct=new Map();
    for(const v of values)if(!distinct.has(v))distinct.set(v,distinct.size);
    if(distinct.size*3>rows.length)return {values};
    return {values:values.map(v=>distinct.get(v)),dict:[...distinct.keys()]};
  });
}
function packRelations(view,i){
  const assignments=[],ids=new Map(),groups=new Map();
  const shipIndex=new Map(),refs=new Map();
  view.relShips.forEach((ship,id)=>{
    for(const link of ship.rows)if(link[2]===ship.code&&link[3]===ship.name)shipIndex.set(link,id);
  });
  const links=view.rows.map((row,n)=>{
    const biz=row[i['사업자번호']];
    const rels=view.relByBiz.get(biz)||[];
    groups.set(biz,{n,rels});
    return rels.map((r,j)=>{
      refs.set(r,[n,j]);
      if(r[0]!==biz||r[1]!==row[i['판매처명']])return r;
      const key=JSON.stringify(r.slice(4));
      if(!ids.has(key)){ids.set(key,assignments.length);assignments.push(r.slice(4));}
      const id=ids.get(key);
      if(r[2]===row[i['실납처']]&&r[3]===row[i['실납처명']])return id;
      return shipIndex.has(r)?[shipIndex.get(r),id]:r;
    });
  });
  const ships=view.relShips.map(g=>{
    const item=groups.get(g.rows[0][0]);
    if(item&&item.rels.length===g.rows.length&&item.rels.every((r,j)=>r===g.rows[j])){
      const row=view.rows[item.n];
      if(row[i['실납처']]===g.code&&row[i['실납처명']]===g.name)return item.n;
    }
    return [g.code,g.name,g.rows.map(row=>refs.get(row)||row)];
  });
  return {assignments,links,ships};
}
function summarize(rows,i){
  const keys={typeFilter:'유형',modeFilter:'영업방식',channelFilter:'채널',officeFilter:'사무소명',staffFilter:'사원명'};
  const collator=new Intl.Collator('ko-KR',{numeric:true,sensitivity:'base'});
  const options={};
  const tokens=value=>value.split(/\s+\|\s+/).filter(Boolean);
  for(const [id,key] of Object.entries(keys)){
    const unique=new Set(rows.map(row=>row[i[key]]));
    options[id]=[...new Set([...unique].flatMap(tokens))].sort(collator.compare);
  }
  const counts={약국:0,간납:0,종합:0,기타:0},codes=new Set();
  let online=0;
  for(const row of rows){
    for(const t of tokens(row[i['유형']]))counts[t]++;
    for(const code of tokens(row[i['판매처']]))codes.add(code);
    if(tokens(row[i['영업방식']]).includes('온라인'))online++;
  }
  return {options,counts,online,codeCount:codes.size};
}
function encode(view,header,sourceVersion,base){
  const i=columns(header),indices=searchColumns(header);
  const rows=view.rows.filter(row=>!base?.lookup.has(row));
  const ids=rows.map(row=>(row.original||row).masterId);
  const gaps=ids.map((id,n)=>id-(ids[n-1]||0));
  const patches=[];
  view.rows.forEach((row,n)=>{
    const address=row[i['통합주소']],index=base?.lookup.get(row);
    const raw=index===undefined?text(row,indices):base.searchIndex[index];
    if(address!==row[i['주소']]+' '+row[i['상세주소']]||view.searchIndex[n]!==raw){
      patches.push([n,address,view.searchIndex[n]]);
    }
  });
  const fields=packColumns(rows,header,i);
  const spec=fields.map(({dict,copy})=>({dict,copy}));
  const summary=summarize(view.rows,i);
  summary.quick={};
  for(const field of ['typeFilter','modeFilter']){
    const col=i[field==='typeFilter'?'유형':'영업방식'];
    const values=field==='typeFilter'?summary.options[field]:['온라인'];
    for(const value of values){
      const rows=view.rows.filter(r=>r[col].split(' | ').includes(value));
      const subset=summarize(rows,i);
      subset.options[field]=summary.options[field];
      summary.quick[field+'='+value]=subset;
    }
  }
  const head={sourceVersion,version,header,count:view.rows.length,extra:!!base,written:ids.length,spec,patches,summary};
  const blocks=[JSON.stringify(head)],size=8192;
  for(let n=0;n<ids.length;n+=size){
    blocks.push(JSON.stringify({gaps:gaps.slice(n,n+size),values:fields.map(f=>f.values.slice(n,n+size))}));
  }
  blocks.push(JSON.stringify(packRelations(view,i)));
  return blocks.join('\n')+'\n';
}
function compare(original,decoded,biz){
  assert.equal(decoded.rows.length,original.rows.length);
  assert.equal(decoded.relShips.length,original.relShips.length);
  for(let n=0;n<original.rows.length;n++){
    const row=original.rows[n],copy=decoded.rows[n];
    assert.equal(copy.masterId,(row.original||row).masterId);
    assert.ok(row.length===copy.length&&row.every((v,k)=>copy[k]===v),'row mismatch '+n);
    assert.equal(original.searchIndex[n],decoded.searchIndex[n]);
    assert.deepEqual(decoded.relByBiz.get(row[biz]),original.relByBiz.get(row[biz]));
  }
  for(let n=0;n<original.relShips.length;n++){
    const a=original.relShips[n],b=decoded.relShips[n];
    assert.equal(a.code,b.code);assert.equal(a.name,b.name);assert.deepEqual(a.rows,b.rows);
  }
}
export async function buildIndex(root,dataRows,keys,classified,manifest,relation,positions){
  const dir=path.join(root,'data'),sourceVersion=manifest.sha256,files={};
  const write=(name,value)=>{
    const binary=zlib.gzipSync(value,{level:9});
    const id=crypto.createHash('sha256').update(binary).digest('hex').slice(0,24);
    files[name]=id;
    const dest=path.join(dir,name+'-'+id+'.bin');
    if(!fs.existsSync(dest)||!fs.readFileSync(dest).equals(binary))fs.writeFileSync(dest,binary);
    console.log('INDEX',name,binary.length,'bytes');
    return zlib.gunzipSync(fs.readFileSync(dest));
  };
  const header=[...keys,'유형','영업방식','통합주소'];
  const i=columns(header),indices=searchColumns(header);
  const modes=new Map(manifest.guide.map(g=>[g['채널'].trim(),String(g['온/오프라인']||'').trim()]));
  const rows=dataRows.map((source,n)=>{
    const row=source.map(v=>v.trim());
    const mode=[...new Set(row[i['채널']].split(/\s+\|\s+/).filter(Boolean).map(c=>modes.get(c)||(c.startsWith('DW')?'오프라인':'기타')))].join(' | ')||'기타';
    row.push(classified[n],mode,[row[i['주소']],row[i['상세주소']]].filter(Boolean).join(' '));
    row.masterId=n;
    return row;
  });
  const relByBiz=new Map(),byShip=new Map();
  assert.deepEqual(relation.h,relHeader);
  for(const r of relation.r){
    const biz=r[0].trim(),code=r[2].trim(),name=r[3].trim();
    if(biz){
      if(!relByBiz.has(biz))relByBiz.set(biz,[]);
      relByBiz.get(biz).push(r);
    }
    if(!name)continue;
    const key=code+'\u0001'+name;
    if(!byShip.has(key))byShip.set(key,{code,name,rows:[]});
    byShip.get(key).rows.push(r);
  }
  const search=row=>text(row,indices);
  const full={rows,searchIndex:rows.map(search),relByBiz,relShips:[...byShip.values()]};
  const active=AccountStatus.defaultView(full,i,columns(relHeader),search);
  active.lookup=new Map(active.rows.map((r,n)=>[r,n]));
  const stream=bytes=>new Blob([bytes]).stream();
  const primary=await read(stream(write('accounts',encode(active,header,sourceVersion))),sourceVersion);
  compare(active,primary,i['사업자번호']);
  assert.deepEqual(primary.summary.counts,{약국:23530,간납:1066,종합:58,기타:31552});
  assert.equal(primary.summary.online,48105);
  assert.equal(primary.summary.codeCount,55476);
  const complete=await read(stream(write('supplement',encode(full,header,sourceVersion,active))),sourceVersion,primary);
  compare(full,complete,i['사업자번호']);
  assert.equal(positions.coords.length,rows.length*4);
  const map=JSON.parse(write('locations',JSON.stringify({version,sourceVersion,...positions})));
  assert.deepEqual(map.coords,positions.coords);
  const descriptor={version,sourceVersion,files,relHeader,activeCount:active.rows.length,
    relationCount:relation.r.length,shipCount:full.relShips.length,manifest:{
      guide:manifest.guide,contact_coverage:manifest.contact_coverage,original_record_count:manifest.original_record_count,
      business_count:manifest.business_count,source_file:manifest.source_file,
      web_verified_count:manifest.web_verified_count,sha256:sourceVersion
    }};
  fs.writeFileSync(path.join(dir,'lookup-v1.json'),JSON.stringify(descriptor));
  console.log('INDEX OK: all seller values, search keys, ship-to links and map coordinates round-tripped');
}
