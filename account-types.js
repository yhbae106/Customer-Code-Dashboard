// Account type is derived per business. A pharmacy channel can also be held
// by a wholesaler or an in-house account, so a channel alone is insufficient.
const AccountTypes=(()=>{
  const labels=['약국','간납','종합','기타'];
  const pharmacyChannels=new Set(['DW01','DW02','DW03','DW04']);
  const pharmacyChannel=code=>pharmacyChannels.has(code);
  const tokenCache=new Map();
  function tokens(value){
    if(!tokenCache.has(value)){
      tokenCache.set(value,value?value.split('|').map(v=>v.trim()).filter(Boolean):[]);
    }
    return tokenCache.get(value);
  }
  function forChannels(channels,lookup){
    const base=new Set(channels.map(code=>lookup[code]?.['유형']||'기타'));
    if(!base.size)base.add('기타');
    const normal=[...base].join(' | ');
    if(!base.has('기타')||!channels.some(pharmacyChannel))return ()=>normal;
    const pharmacy=[...new Set([...base].map(v=>v==='기타'?'약국':v))].join(' | ');
    return saleName=>/약\s*국/.test(saleName)?pharmacy:normal;
  }
  function matches(value,selection){
    if(!selection||selection===value)return true;
    const selected=tokens(selection);
    for(const type of tokens(value))if(selected.includes(type))return true;
    return false;
  }
  return {labels,pharmacyChannel,forChannels,tokens,matches};
})();
if(typeof module!=='undefined')module.exports=AccountTypes;
