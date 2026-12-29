// Use the label on the account itself. A planned closure or a note about
// an old channel does not establish that this account is closed.
const AccountStatus=(()=>{
  const closed=/폐\s*업(?!\s*예\s*정)/;
  const unused=/미\s*사\s*용/;
  const marked=name=>closed.test(name)||unused.test(name);
  const split=value=>String(value||'').split(/\s+\|\s+/);
  const join=items=>[...new Set(items.filter(Boolean))].join(' | ');
  function label(name){
    if(closed.test(name))return unused.test(name)?'폐업 · 미사용':'폐업';
    if(unused.test(name))return '미사용';
    return /폐\s*업\s*예\s*정/.test(name)?'폐업예정':'';
  }

  // Most businesses need no edits. Only copy the aggregated rows where an
  // individual seller or a linked ship-to is hidden from the default view.
  function defaultView(full,i,j,searchText){
    const rows=[],searchIndex=[],relByBiz=new Map(),relShips=[];
    const hidden=new Set();
    const flaggedRelation=r=>marked(r[j['판매처명']])||marked(r[j['실납처명']]);
    const hiddenVendor=r=>hidden.has(r[j['사업자번호']])||marked(r[j['판매처명']]);
    for(const [biz,links] of full.relByBiz){
      const kept=links.some(flaggedRelation)?links.filter(r=>!flaggedRelation(r)):links;
      if(kept.length)relByBiz.set(biz,kept);
    }
    for(const [index,source] of full.rows.entries()){
      const biz=source[i['사업자번호']],sale=source[i['판매처명']];
      let row=source;
      if(marked(sale)){
        const names=split(sale);
        if(names.every(marked)){
          hidden.add(biz);
          relByBiz.delete(biz);
          continue;
        }
        row=source.slice();
        for(const key of ['판매처명','판매처','주소','상세주소']){
          const values=split(source[i[key]]);
          if(values.length===names.length)row[i[key]]=join(values.filter((_,n)=>!marked(names[n])));
        }
        row[i['통합주소']]=[row[i['주소']],row[i['상세주소']]].filter(Boolean).join(' ');
      }
      if(marked(source[i['실납처명']])){
        if(row===source)row=source.slice();
        const links=relByBiz.get(biz)||[];
        if(full.relByBiz.has(biz)){
          // Aggregated codes and names can differ in length. Use actual pairs.
          for(const key of ['실납처','실납처명'])row[i[key]]=join(links.map(r=>r[j[key]]));
        }else{
          const names=split(source[i['실납처명']]),codes=split(source[i['실납처']]);
          row[i['실납처명']]=join(names.filter(n=>!marked(n)));
          row[i['실납처']]=names.length===codes.length?join(codes.filter((_,n)=>!marked(names[n]))):'';
        }
      }
      if(row!==source)row.original=source;
      rows.push(row);
      // A closed service provider should not make an unrelated seller
      // appear in a name search. Keep its source details intact.
      let searchRow=row;
      for(const key of ['CSO업체명','위탁재고관리처명']){
        if(!marked(row[i[key]]))continue;
        if(searchRow===row)searchRow=row.slice();
        searchRow[i[key]]=join(split(row[i[key]]).filter(v=>!marked(v)));
      }
      searchIndex.push(searchRow===source?full.searchIndex[index]:searchText(searchRow));
    }
    for(const group of full.relShips){
      if(marked(group.name))continue;
      if(!group.rows.some(hiddenVendor))relShips.push(group);
      else{
        const kept=group.rows.filter(r=>!hiddenVendor(r));
        if(kept.length)relShips.push({...group,rows:kept});
      }
    }
    return {rows,searchIndex,relByBiz,relShips};
  }
  return {marked,label,defaultView};
})();
if(typeof module!=='undefined')module.exports=AccountStatus;
