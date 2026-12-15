const assert=require('node:assert/strict');let W;try{W=require('./workspace.js')}catch{}assert.ok(W,'Нужен единый рабочий экран и backup');
const r={balance:[{key:'cash',value:1000},{key:'liabilities',value:3000}],cashAvailable:600,taxReserve:400,taxDebt:2000};assert.equal(W.available(r),600);assert.equal(W.taxGap(r),1600);assert.equal(W.available({...r,cashAvailable:null}),null);
const state={version:1,demo:true,wbReports:[{id:'101'}],payments:[{id:'old-demo'}]};const b=W.backup(state,r);assert.deepEqual(b.state,state);assert.deepEqual(b.finance,r);assert.equal(b.kind,'wb-money-complete');assert.equal(W.isComplete(b),true);assert.equal(W.isComplete({...b,finance:null}),false);
console.log('Резерв и общая копия проверены');
assert.equal(W.latestCoverage({wbReports:[{end:'2026-12-20'}]},{coveredTo:'2026-12-13'}),'2026-12-20','Новая WB неделя не должна незаметно скрываться за старым финансовым срезом');
