// Shared by the map worker and the database checks. Match public street
// addresses in memory. No customer query is sent to a geocoding service.
export const MISSING=0, AREA=1, ROAD=2, BUILDING=3, MANUAL=4;

export function streetAddress(value){
  const text=value.trim().replace(/\s+/g,' ')
    .replace(/(로|길) (\d+[가-힣0-9]*길)(?= )/g,'$1$2');
  const match=text.match(/^(.+?(?:로|길))\s+(지하)?\s*(\d+)(?:-(\d+))?(?=$|[^\d-])/);
  return match ? match[1]+' '+(match[2]?'지하 ':'')+match[3]+(Number(match[4])?'-'+match[4]:'') : '';
}

function city(province,district){
  if(province==='인천'){
    if(['중구','동구','영종구','제물포구'].includes(district))return '중동';
    if(['서구','검단구','서해구'].includes(district))return '서';
    if(district==='남구')return '미추홀구';
  }
  return district.split(' ')[0];
}

export function createLookup({regions,roads}){
  const areas=new Map(regions.map(([p,d],i)=>[p+' '+d,i]));
  // Older records may omit a ward. Resolve a city-level reference without
  // guessing a ward, and repair missing spaces only for a known prefix.
  const cities=new Map();
  for(const [p,d,y,x] of regions){
    if(!d.includes(' '))continue;
    const c=d.split(' ')[0],k=p+' '+c;
    if(!cities.has(k))cities.set(k,[]);
    cities.get(k).push([y,x]);
  }
  for(const [k,pts] of cities){
    if(areas.has(k))continue;
    areas.set(k,regions.length);
    regions.push([...k.split(' '),...([0,1].map(i=>pts.reduce((a,b)=>a+b[i],0)/pts.length))]);
  }
  const prefixes=[...areas.keys()].sort((a,b)=>b.length-a.length);
  return function locate(value){
    value=value.trim().replace(/\s+/g,' ').replace(/^전북 전주 /,'전북 전주시 ');
    const words=value.split(' ');
    let [p,d,ward]=words;
    if(!d||value.includes('|'))return [MISSING,-1];
    if(p.startsWith('전남광주'))p=d.endsWith('구')?'광주':'전남';
    if(p==='경기도')p='경기';
    if(p==='세종')d='세종시';
    if(p==='경기'&&d==='단원구')d='안산시 단원구';
    if(p==='경기'&&d==='용인')d='용인시';
    if(p==='충북'&&d==='청주')d='청주시';
    if(p==='충남'&&d==='당진군')d='당진시';
    const region=areas.get(p+' '+d+' '+ward)??areas.get(p+' '+d);
    if(region===undefined||cities.has(p+' '+d)&&region===areas.get(p+' '+d)&&ward?.includes('구')){
      const prefix=prefixes.find(k=>k.startsWith(p+' ')&&value.startsWith(k)&&value[k.length]&&value[k.length]!==' ');
      if(prefix)return locate(prefix+' '+value.slice(prefix.length));
      if(region===undefined)return [MISSING,-1];
    }
    const area=[AREA,region,regions[region][2],regions[region][3]];
    const address=streetAddress(value);
    const m=address.match(/ ([가-힣A-Za-z0-9.·ㆍ-]+(?: \d+[가-힣0-9]*)?(?:로|길)) (지하 )?(\d+)(?:-(\d+))?$/);
    if(!m)return area;
    const road=m[1].replaceAll(' ','')+(m[2]?'지하':'');
    const points=roads[p+' '+city(p,d)+' '+road];
    if(!points)return area;
    const num=Number(m[3]),sub=Number(m[4]||0);
    let nearest,delta=Infinity;
    for(let i=0;i<points.length;i+=4){
      const diff=Math.abs(points[i]-num),branch=points[i+1];
      if(!diff&&branch===sub)return [BUILDING,region,points[i+2]/1e5,points[i+3]/1e5];
      // Nearby building numbers only give a road-level reference. Never
      // represent this point as the requested building or a navigation target.
      if(diff<delta&&branch===0&&diff<=10&&sub<=10){
        nearest=i;delta=diff;
      }
    }
    return nearest===undefined?area:[ROAD,region,points[nearest+2]/1e5,points[nearest+3]/1e5];
  };
}

export async function readMapData(name){
  const res=await fetch(new URL('data/'+name+'.bin?v=20261229-1',import.meta.url),{cache:'force-cache'});
  if(!res.ok)throw Error('지도 자료를 불러오지 못했습니다.');
  const stream=res.body.pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async({data:addresses})=>{
    try{
      if(!Array.isArray(addresses)){
        // Decode the local map bundle away from the search input. Only the
        // version and content hash are passed, never a customer's details.
        const {id,version,sourceVersion}=addresses;
        if(!/^[a-f0-9]{24}$/.test(id))throw Error('좌표 파일명 오류');
        const [pack,outline]=await Promise.all([readMapData('locations-'+id),readMapData('kr-outline')]);
        if(pack.version!==version||pack.sourceVersion!==sourceVersion)throw Error('지도 버전 오류');
        const coords=Float64Array.from(pack.coords);
        self.postMessage({coords,regions:pack.regions,outline},[coords.buffer]);
        return;
      }
      const data=await readMapData('kr-addresses');
      const locate=createLookup(data);
      const coords=new Float64Array(addresses.length*4);
      for(let i=0;i<addresses.length;i++)coords.set(locate(addresses[i]),4*i);
      self.postMessage({coords,regions:data.regions},[coords.buffer]);
    }catch(error){self.postMessage({error:error.message});}
  };
}
