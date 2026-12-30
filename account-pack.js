// Shared reader for the Pages build and browser. Only whole verified views
// reach the UI. Supplement IDs and saved map pins use the full master order.
const AccountPack=(()=>{
  const version=1;
  const fields=['사업자번호','판매처','판매처명','실납처','실납처명','채널','채널명','사원명','영업담당','대표자명','사무소명','통합주소','CSO업체명','위탁재고관리처명','전화번호','팩스번호','휴대폰번호','이메일'];
  const columns=header=>Object.fromEntries(header.map((h,i)=>[h,i]));
  const searchColumns=header=>fields.map(k=>header.indexOf(k));
  const text=(row,indices)=>indices.map(i=>row[i]??'').join(' ').toLowerCase();

  // Numeric links reference common channel/office assignments. Multiple
  // destinations use a pair of IDs. A literal row retains atypical links.
  class Relations{
    constructor(rows,i,entries,assignments){
      this.rows=rows;
      this.i=i;
      this.entries=entries;
      this.assignments=assignments;
      this.ids=new Map();
      this.expanded=new Map();
      for(let n=0;n<rows.length;n++)this.ids.set(rows[n][i['사업자번호']],n);
    }
    get(biz){
      const n=this.ids.get(biz);
      if(n===undefined||!this.entries[n].length)return undefined;
      if(this.expanded.has(n))return this.expanded.get(n);
      const r=this.rows[n],i=this.i;
      const links=this.entries[n].map(x=>{
        if(typeof x==='number')return [biz,r[i['판매처명']],r[i['실납처']],r[i['실납처명']],...this.assignments[x]];
        if(x.length!==2)return x;
        const ship=this.ships[x[0]];
        return [biz,r[i['판매처명']],ship.code,ship.name,...this.assignments[x[1]]];
      });
      this.expanded.set(n,links);
      return links;
    }
    // Match actual destinations, not a substring across two names.
    matches(n,code,name){
      const entries=this.entries[n];
      if(!entries.length)return false;
      const row=this.rows[n],i=this.i;
      let hasCode=!code,hasName=!name;
      for(let j=0;j<entries.length;j++){
        const link=entries[j],common=typeof link==='number';
        const ship=!common&&link.length===2?this.ships[link[0]]:null;
        if(!hasCode)hasCode=(common?row[i['실납처']]:ship?ship.code:link[2]).toLowerCase().includes(code);
        if(!hasName)hasName=(common?row[i['실납처명']]:ship?ship.name:link[3]).toLowerCase().includes(name);
        if(hasCode&&hasName)return true;
      }
      return false;
    }
  }
  class Ship{
    constructor(entry,relations){
      const i=relations.i;
      if(typeof entry==='number'){
        const row=relations.rows[entry];
        this.code=row[i['실납처']];this.name=row[i['실납처명']];
        this.biz=row[i['사업자번호']];
      }else{
        this.code=entry[0];this.name=entry[1];this.refs=entry[2];
      }
      this.relations=relations;
    }
    get rows(){
      if(!this.refs)return this.relations.get(this.biz);
      const {rows,i}=this.relations;
      return this.refs.map(ref=>ref.length===2?this.relations.get(rows[ref[0]][i['사업자번호']])[ref[1]]:ref);
    }
  }

  // Parse bounded column blocks as bytes arrive, overlapping network and
  // decoding without building a full CSV or transferring customer objects.
  async function* blocks(stream){
    const decoder=new TextDecoder(),reader=stream.getReader();
    let pending='';
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        const part=decoder.decode(value,{stream:true});
        let start=0,end;
        while((end=part.indexOf('\n',start))!==-1){
          yield JSON.parse(pending+part.slice(start,end));
          pending='';start=end+1;
        }
        pending+=part.slice(start);
      }
      if(pending||decoder.decode())throw Error('조회 자료가 불완전합니다.');
    }finally{reader.releaseLock();}
  }
  async function read(stream,sourceVersion,base){
    const it=blocks(stream);
    const {value:head}=await it.next();
    if(head.version!==version||head.sourceVersion!==sourceVersion||!!base!==head.extra)throw Error('조회 자료 버전 불일치');
    const {header,count,spec,patches,summary}=head;
    const i=columns(header),indices=searchColumns(header),fieldsBuffer=new Array(indices.length);
    const rows=new Array(count),searchIndex=new Array(count);
    if(base){
      for(let n=0;n<base.rows.length;n++){
        const row=base.rows[n];
        rows[row.masterId]=row;
        searchIndex[row.masterId]=base.searchIndex[n];
      }
    }
    let written=0,masterId=0,relations;
    for await(const block of it){
      if(block.links){relations=block;continue;}
      const {gaps,values}=block;
      const batch=new Array(gaps.length);
      for(let n=0;n<batch.length;n++){
        const row=new Array(header.length);
        masterId+=gaps[n];
        row.masterId=masterId;
        batch[n]=row;
        rows[base?masterId:written+n]=row;
      }
      for(let col=0;col<spec.length;col++){
        const {dict,copy}=spec[col],data=values[col];
        if(data.length!==batch.length)throw Error('조회 열 길이 오류');
        if(dict)for(let n=0;n<batch.length;n++)batch[n][col]=dict[data[n]];
        else if(copy!==undefined)for(let n=0;n<batch.length;n++)batch[n][col]=data[n]??batch[n][copy];
        else for(let n=0;n<batch.length;n++)batch[n][col]=data[n];
      }
      for(let n=0;n<batch.length;n++){
        const row=batch[n];
        row[i['통합주소']]=row[i['주소']]+' '+row[i['상세주소']];
        for(let f=0;f<indices.length;f++)fieldsBuffer[f]=row[indices[f]];
        searchIndex[base?row.masterId:written+n]=fieldsBuffer.join(' ').toLowerCase();
      }
      written+=batch.length;
    }
    if(written!==head.written||relations?.links.length!==count||rows.length!==count)throw Error('조회 건수 불일치');
    // Patches cover split sellers and removed inactive provider search terms.
    for(const [n,address,query] of patches){
      rows[n][i['통합주소']]=address;
      searchIndex[n]=query;
    }
    const relByBiz=new Relations(rows,i,relations.links,relations.assignments);
    const relShips=relations.ships.map(entry=>new Ship(entry,relByBiz));
    relByBiz.ships=relShips;
    return {header,rows,searchIndex,relByBiz,relShips,summary};
  }
  async function fetchPart(descriptor,part,base){
    const id=descriptor.files[part];
    if(!/^[a-f0-9]{24}$/.test(id))throw Error('조회 자료 버전 오류');
    const res=await fetch('data/'+part+'-'+id+'.bin',{cache:'force-cache'});
    if(!res.ok)throw Error(part+' HTTP '+res.status);
    const stream=res.body.pipeThrough(new DecompressionStream('gzip'));
    if(part!=='locations')return read(stream,descriptor.sourceVersion,base);
    const data=await new Response(stream).json();
    if(data.sourceVersion!==descriptor.sourceVersion||data.version!==version)throw Error('지도 버전 불일치');
    return data;
  }
  return {version,columns,searchColumns,text,read,fetchPart};
})();
if(typeof module!=='undefined')module.exports=AccountPack;
