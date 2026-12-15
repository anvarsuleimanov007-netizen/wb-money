const assert = require('node:assert/strict');
const wb = require('./wb-import.js');
const moneyKeys = ['retailAmountSum','forPaySum','deliveryServiceSum','paidStorageSum','paidAcceptanceSum','deductionSum','penaltySum','additionalPaymentSum','cashbackAmountSum','cashbackDiscountSum','cashbackCommissionChangeSum'];
const fixture = () => ({kind:'wb-money-wb-import',version:1,start:'2026-11-30',end:'2026-12-06',fetchedAt:'2026-12-14T05:00:00+00:00',reports:[{
 id:'9007199254740993',start:'2026-11-30',end:'2026-12-06',currency:'RUB',reportType:1,rowCount:2,
 totals:Object.fromEntries(moneyKeys.map(k=>[k,k==='retailAmountSum'?'80.00':k==='forPaySum'?'64.00':'0.00'])),bankPayment:'64.00',
 checks:{matched:true,unknownRows:0,sales:'100.00',returns:'20.00',differences:Object.fromEntries(moneyKeys.map(k=>[k,'0.00']))}
}]});
let n=0;
function test(name, fn) {fn(); console.log('PASS '+name); n++;}
test('Большой ID и суммы сохраняются точно',()=>{assert.equal(wb.validateBundle(fixture()).reports[0].id,'9007199254740993');});
test('Повторный импорт ничего не добавляет',()=>{const a=wb.merge([],fixture());assert.equal(a.added,1);const b=wb.merge(a.reports,fixture());assert.equal(b.added,0);assert.equal(b.updated,0);});
test('Изменение отчёта требует подтверждения',()=>{const a=wb.merge([],fixture());const b=fixture();b.reports[0].bankPayment='60.00';assert.throws(()=>wb.merge(a.reports,b),/подтвержден/);assert.equal(wb.merge(a.reports,b,true).updated,1);});
test('Разные отчёты одной недели не объединяются',()=>{const a=fixture();a.reports.push({...structuredClone(a.reports[0]),id:'102'});assert.equal(wb.merge([],a).reports.length,2);});
test('Неверные суммы, даты, типы и дубли отклоняются',()=>{
 for(const change of [f=>f.version=2,f=>f.start='2026-12-01',f=>f.end='2026-12-07',f=>f.reports[0].id=9007199254740993,f=>f.reports[0].totals.forPaySum='NaN',f=>f.reports[0].totals.forPaySum='1.001',f=>f.reports[0].rowCount=0,f=>f.reports.push(f.reports[0]),f=>f.reports[0].currency='USD',f=>f.fetchedAt='invalid']) {
 const f=fixture();change(f);assert.throws(()=>wb.validateBundle(f));
 }
});
test('Ложное совпадение контроля отклоняется',()=>{for(const change of [f=>f.reports[0].checks.differences.forPaySum='1.00',f=>f.reports[0].checks.unknownRows=1,f=>f.reports[0].checks.differences.penaltySum=null]){const f=fixture();change(f);assert.throws(()=>wb.validateBundle(f));}});
test('Расхождения сохраняются и не подтверждают прибыль',()=>{const f=fixture();f.reports[0].checks.matched=false;f.reports[0].checks.differences.forPaySum='-1.00';assert.equal(wb.validateBundle(f).reports[0].checks.matched,false);});
test('Неделя на границе месяца содержит несколько отчётных периодов',()=>{
 const f=fixture();f.reports[0].end='2026-11-30';
 f.reports.push({...structuredClone(f.reports[0]),id:'102',start:'2026-12-01',end:'2026-12-06'});
 assert.equal(wb.validateBundle(f).reports.length,2);
 const outside=structuredClone(f);outside.reports[1].end='2026-12-07';assert.throws(()=>wb.validateBundle(outside));
});
test('Итог к оплате проверяется отдельно и сохраняется в копии',()=>{
 const f=fixture();const r=f.reports[0];r.paymentSchedule='3.00';r.bankPayment='61.00';
 r.payoutCheck={calculated:'61.00',difference:'0.00',matched:true};
 const checked=wb.validateBundle(f);assert.equal(checked.reports[0].payoutCheck.matched,true);
 const stored=wb.merge([],f).reports;assert.deepEqual(wb.validateStored(stored),stored);
 const bad=structuredClone(f);bad.reports[0].bankPayment='60.00';assert.throws(()=>wb.validateBundle(bad));
});
test('Посторонние поля не попадают в хранилище',()=>{const f=fixture();f.token='PRIVATE';f.reports[0].sellerName='PRIVATE';assert(!JSON.stringify(wb.validateBundle(f)).includes('PRIVATE'));});
test('Копия WB восстанавливается с меткой времени',()=>{const reports=wb.merge([],fixture()).reports;assert.deepEqual(wb.validateStored(reports),reports);});
console.log(n+'/'+n+' проверок WB импортера');
module.exports={fixture};
const multi=fixture();multi.start='2026-06-08';multi.end='2026-12-13';assert.doesNotThrow(()=>wb.validateBundle(multi),'Нужен пакет за несколько полных недель');
