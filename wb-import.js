'use strict';
(() => {
  const labels = {
    retailAmountSum:'Продажи за вычетом возвратов',forPaySum:'К перечислению за товар',
    deliveryServiceSum:'Логистика',paidStorageSum:'Хранение',paidAcceptanceSum:'Приёмка',
    deductionSum:'Удержания',penaltySum:'Штрафы',additionalPaymentSum:'Корректировка вознаграждения WB',
    cashbackAmountSum:'Баллы по программе лояльности',cashbackDiscountSum:'Компенсация скидки по лояльности',
    cashbackCommissionChangeSum:'Стоимость участия в лояльности'
  };
  const keys = Object.keys(labels);
  const fail = () => {throw Error('Повреждён файл WB: проверьте период, суммы и результаты контроля.');};
  const dateOK = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d+'T12:00Z')) && new Date(d+'T12:00Z').toISOString().slice(0,10)===d && d>='2024-01-29' && d<='2100-12-31';
  const timeOK = d => typeof d==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(d) && Number.isFinite(Date.parse(d));
  function amount(v) {
    if(v===null)return null;
    if(typeof v!=='string'||! /^-?(?:0|[1-9]\d*)\.\d{2}$/.test(v)||Math.abs(Number(v))>1e12)fail();
    return v;
  }
  function periodOK(start,end) {
    return dateOK(start)&&dateOK(end)&&new Date(start+'T12:00Z').getUTCDay()===1&&
      Date.parse(end+'T12:00Z')>=Date.parse(start+'T12:00Z')&&new Date(end+'T12:00Z').getUTCDay()===0&&Date.parse(end+'T12:00Z')-Date.parse(start+'T12:00Z')<=5*366*86400000;
  }
  function reportPeriodOK(start,end) {
    if(!dateOK(start)||!dateOK(end)||start>end)return false;
    const monday=d=>{const t=new Date(d+'T12:00Z');t.setUTCDate(t.getUTCDate()-(t.getUTCDay()+6)%7);return t.toISOString().slice(0,10);};
    return monday(start)===monday(end);
  }
  function report(r) {
    if(!r||typeof r.id!=='string'||! /^[1-9]\d{0,19}$/.test(r.id)||!reportPeriodOK(r.start,r.end)||r.currency!=='RUB'||
      !Number.isInteger(r.rowCount)||r.rowCount<1||r.rowCount>100000000||!r.totals||!r.checks||
      typeof r.checks.matched!=='boolean'||!Number.isInteger(r.checks.unknownRows)||r.checks.unknownRows<0||r.checks.unknownRows>r.rowCount||
      !r.checks.differences||![1,2,null].includes(r.reportType??null))fail();
    const totals=Object.fromEntries(keys.map(k=>[k,amount(r.totals[k])]));
    if(totals.retailAmountSum===null||totals.forPaySum===null)fail();
    const differences=Object.fromEntries(keys.map(k=>[k,amount(r.checks.differences[k])]));
    if(r.checks.matched&&(r.checks.unknownRows!==0||Object.values(differences).some(v=>v!=='0.00')||Object.values(totals).some(v=>v===null)))fail();
    const sales=amount(r.checks.sales), returns=amount(r.checks.returns);
    if(sales===null||returns===null)fail();
    const bankPayment=amount(r.bankPayment),paymentSchedule=amount(r.paymentSchedule??null);
    let payoutCheck=null;
    if(r.payoutCheck!==undefined&&r.payoutCheck!==null){
      const p=r.payoutCheck,calculated=amount(p.calculated),difference=amount(p.difference);
      if(bankPayment===null||paymentSchedule===null||calculated===null||difference===null||typeof p.matched!=='boolean')fail();
      const cents=v=>{if(v===null)fail();return BigInt(v.replace('.',''));};
      const expenses=['deliveryServiceSum','paidStorageSum','paidAcceptanceSum','penaltySum','deductionSum','additionalPaymentSum','cashbackAmountSum','cashbackCommissionChangeSum'];
      const expected=cents(totals.forPaySum)-expenses.reduce((sum,k)=>sum+cents(totals[k]),0n)-cents(paymentSchedule);
      if(cents(calculated)!==expected||cents(difference)!==expected-cents(bankPayment)||p.matched!==(cents(difference)===0n))fail();
      payoutCheck={calculated,difference,matched:p.matched};
    }
    return {id:r.id,start:r.start,end:r.end,currency:'RUB',reportType:r.reportType??null,rowCount:r.rowCount,
      totals,bankPayment,paymentSchedule,payoutCheck,checks:{matched:r.checks.matched,unknownRows:r.checks.unknownRows,sales,returns,differences}};
  }
  function validateBundle(input) {
    if(!input||input.kind!=='wb-money-wb-import'||input.version!==1||!periodOK(input.start,input.end)||
       !timeOK(input.fetchedAt)||!Array.isArray(input.reports)||!input.reports.length||input.reports.length>1000)fail();
    const reports=input.reports.map(report), ids=new Set();
    for(const r of reports){if(r.start<input.start||r.end>input.end||ids.has(r.id))fail();ids.add(r.id);}
    return {kind:input.kind,version:1,start:input.start,end:input.end,fetchedAt:input.fetchedAt,reports};
  }
  function validateStored(input) {
    if(!Array.isArray(input)||input.length>5000)fail();
    const ids=new Set();
    return input.map(r=>{const value=report(r);if(!timeOK(r.fetchedAt)||ids.has(value.id))fail();ids.add(value.id);return {...value,fetchedAt:r.fetchedAt};});
  }
  function merge(existing, input, allowReplace=false) {
    const incoming=validateBundle(input), reports=validateStored(existing), byId=new Map(reports.map((r,i)=>[r.id,i]));
    let added=0, updated=0;
    for(const r of incoming.reports) {
      const i=byId.get(r.id);
      if(i===undefined){byId.set(r.id,reports.length);reports.push({...r,fetchedAt:incoming.fetchedAt});added++;}
      else if(JSON.stringify(report(reports[i]))!==JSON.stringify(r)){
        if(!allowReplace)throw Error('Обновление существующего отчёта WB требует подтверждения.');
        reports[i]={...r,fetchedAt:incoming.fetchedAt};updated++;
      }
    }
    return {reports,added,updated};
  }
  const api={labels,validateBundle,validateStored,merge};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else globalThis.WBImport=api;
})();
