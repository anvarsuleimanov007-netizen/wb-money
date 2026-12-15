const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
(async()=>{
 const handlers={};const fetched=[];
 const context=vm.createContext({URL,Request,Set,Promise,
  self:{registration:{scope:'https://example.test/wb-money/'},location:{origin:'https://example.test'},addEventListener:(name,fn)=>handlers[name]=fn},
  caches:{open:async()=>({match:async key=>key==='https://example.test/wb-money/wb-import.js?v=9'?'CURRENT_MODULE':key==='https://example.test/wb-money/wb-import.js'?'STALE_MODULE':undefined})},
  fetch:async req=>{fetched.push(req.url);throw Error('offline');}
 });
 vm.runInContext(fs.readFileSync(__dirname+'/sw.js','utf8'),context);
 let result;
 handlers.fetch({request:{method:'GET',url:'https://example.test/wb-money/wb-import.js?v=9',mode:'cors'},respondWith:p=>result=p});
 assert(result,'Офлайн-модуль текущего выпуска должен обслуживаться из его кеша');
 assert.equal(await result,'CURRENT_MODULE','Запрос новой версии не должен получать устаревший модуль без версии');
 assert.deepEqual(fetched,[]);
 let external;
 handlers.fetch({request:{method:'GET',url:'https://example.test/wb-money/data.json?ts=1',mode:'cors'},respondWith:p=>external=p});
 assert.equal(external,undefined,'Публичные курсы не смешиваются с кешем программного кода');
 console.log('2/2: актуальный модуль в офлайне, независимые курсы');
})().catch(error=>{console.error(error);process.exitCode=1;});
