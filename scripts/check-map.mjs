import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createLookup,streetAddress,BUILDING,AREA,ROAD,MISSING} from '../map-lookup.mjs';

export function checkMap(root,rows,header,html){
  for(const file of ['map-card.js','map-lookup.mjs','account-map.mjs']){
    execFileSync(process.execPath,['--check',path.join(root,file)]);
  }
  for(const file of ['account-map.css','vendor/leaflet/leaflet.css','vendor/leaflet/leaflet.js','vendor/leaflet/LICENSE.txt']){
    assert.ok(fs.statSync(path.join(root,file)).size>0);
  }
  assert.ok(html.includes('href="#accountMap"')&&html.includes('map-card.js?v='));
  const read=name=>JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root,'data',name+'.bin'))));
  const outline=read('kr-outline');
  assert.equal(outline.length,250);
  for(const polygons of outline){
    for(const ring of polygons.flat())for(const [x,y] of ring)assert.ok(x>=124&&x<=132&&y>=33&&y<=39);
  }
  const index=read('kr-addresses');
  const locate=createLookup(index);
  assert.equal(streetAddress('서울 강남구 강남대로 162길 41-19, 3층'),'서울 강남구 강남대로162길 41-19');
  assert.equal(streetAddress('서울 송파구 송파대로 지하 156 (문정동)'),'서울 송파구 송파대로 지하 156');
  assert.equal(locate('TEST')[0],MISSING);
  assert.equal(locate('서울 서초구 강남대로 465 | 서울 서초구 강남대로 123')[0],MISSING);
  assert.equal(locate('서울 서초구 없는도로 100')[0],AREA);
  const sample=createLookup({regions:[['서울','강남구',37.5,127.05]],roads:{'서울 강남구 테스트로':[1,0,3750000,12705000,3,5,3750001,12705001]}});
  for(const [number,level] of [['1',BUILDING],['3-5',BUILDING],['3',ROAD],['11',ROAD],['12',AREA],['지하 1',AREA]]){
    assert.equal(sample('서울 강남구 테스트로 '+number)[0],level);
  }
  const a=header.indexOf('주소'),b=header.indexOf('상세주소');
  const counts=[0,0,0,0],coords=[];
  for(const row of rows){
    const [k,i,y=0,x=0]=locate([row[a].trim(),row[b].trim()].filter(Boolean).join(' '));
    coords.push(k,i,y,x);
    counts[k]++;
    if(k!==MISSING)assert.ok(index.regions[i]&&y>=33&&y<=39&&x>=124&&x<=132);
  }
  assert.equal(counts.reduce((a,b)=>a+b),rows.length);
  console.log('MAP CHECK missing / area / road / building:',counts.join(' / '));
  return {coords,regions:index.regions};
}
