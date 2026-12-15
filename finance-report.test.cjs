const assert=require('node:assert/strict');
let api;try{api=require('./finance-report.js')}catch{}
assert.ok(api,'Должен существовать модуль финансового отчёта');
const base={format:'wb-finance-report',version:1,id:'synthetic',from:'2026-06-14',to:'2026-12-14',coveredTo:'2026-06-30',months:[{from:'2026-06-14',to:'2026-06-30',revenue:1000,cost:300,commission:100,logistics:50,ads:70,storage:10,acceptance:5,otherWb:15,penalties:0,taxEstimate:80,interest:null,inventoryLoss:0}],balance:[{key:'cash',label:'Деньги',value:100,date:'2026-12-07',status:'source'},{key:'stock',label:'Товар',value:null,date:null,status:'missing'}],notes:['Неполный период'],sources:[{title:'Источник',url:'https://docs.google.com/spreadsheets/d/example/edit'}]};
const report=api.validate(base),sum=api.totals(report);
assert.equal(sum.contribution,450,'Реклама должна вычитаться один раз');assert.equal(sum.afterEstimatedTax,370);assert.equal(sum.result,null,'Пропуск процентов не означает ноль');
assert.equal(api.balanceTotal(report),null,'Нельзя складывать неполный баланс');
assert.throws(()=>api.validate({...base,months:[base.months[0],base.months[0]]}),/период/i);
assert.throws(()=>api.validate({...base,coveredTo:'2026-12-15'}));
assert.throws(()=>api.validate({...base,months:[{...base.months[0],cost:NaN}]}));
assert.throws(()=>api.validate({...base,sources:[{title:'bad',url:'javascript:alert(1)'}]}));
const signed=structuredClone(base);signed.months[0].otherWb=-10;signed.months[0].interest=5;signed.months[0].inventoryLoss=50;
assert.equal(api.totals(api.validate(signed)).result,340,'Возмещение и списание должны иметь правильные знаки');
const mixed=structuredClone(base);mixed.balance[1]={key:'stock',label:'Товар',value:200,date:'2026-12-14',status:'source'};assert.equal(api.balanceTotal(api.validate(mixed)),null,'Разные даты не дают текущий баланс');


const gap=structuredClone(base);gap.coveredTo='2026-12-13';assert.throws(()=>api.validate(gap),/период/i,'Разрыв до конечной даты нельзя скрывать');
const headGap=structuredClone(base);headGap.months[0].from='2026-06-15';assert.throws(()=>api.validate(headGap),/период/i);
const oneBalance=structuredClone(base);oneBalance.balance=[{key:'cash',label:'Деньги',value:100,date:'2026-12-14',status:'source'}];assert.equal(api.balanceTotal(api.validate(oneBalance)),null,'Одна статья не даёт капитал');
const assumed=structuredClone(base);assumed.interestScenario=25;assumed.scenarioNote='Проценты условные, декабрь не подтверждён';const scenario=api.totals(api.validate(assumed));assert.equal(scenario.result,null);assert.equal(scenario.scenarioResult,345,'Сценарий не подменяет подтверждённый результат');
assert.deepEqual(api.validate(JSON.parse(JSON.stringify(report))),report,'Отчёт без сценария должен восстанавливаться из собственной копии');

console.log('13 групп проверок финансового отчёта, включая замечания review');
const overCash=structuredClone(base);overCash.business={cashAvailable:80,taxReserve:30,taxDebt:200,investorPrincipal:300,investorInterest:10};assert.throws(()=>api.validate(overCash),/деньг|резерв/i,'Свободные деньги и резерв должны сходиться с общими деньгами');
const overlap=structuredClone(base);overlap.dailyReports=[{...require('./wb-import.test.cjs').fixture().reports[0],start:'2026-06-20',end:'2026-06-20',fetchedAt:'2026-12-14T05:00:00+00:00'}];assert.throws(()=>api.validate(overlap),/перекрыва|период/i,'Дневные отчёты не должны повторно включать недельное покрытие');
