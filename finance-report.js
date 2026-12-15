'use strict';
(function(root){
 const importer=typeof module!=='undefined'&&module.exports?require('./wb-import.js'):root.WBImport;
 const costKeys=['cost','commission','logistics','ads','storage','acceptance','otherWb','penalties'];
 const keys=['revenue',...costKeys,'taxEstimate','interest','inventoryLoss'];
 const round=n=>Math.round((n+Number.EPSILON)*100)/100;
 const date=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&!isNaN(Date.parse(s+'T12:00Z'))&&new Date(s+'T12:00Z').toISOString().slice(0,10)===s;
 const amount=n=>n===null||typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e12&&Math.abs(round(n)-n)<1e-5;
 const text=(s,n=1500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
 function validate(o){
  if(!o||o.format!=='wb-finance-report'||o.version!==1||!text(o.id,100)||!date(o.from)||!date(o.to)||!date(o.coveredTo)||o.from>o.coveredTo||o.coveredTo>o.to)throw Error('Неверные даты финансового отчёта.');
  if(!Array.isArray(o.months)||!o.months.length||o.months.length>120||!Array.isArray(o.balance)||o.balance.length>30||!Array.isArray(o.notes)||o.notes.length>100||!o.notes.every(s=>text(s))||!Array.isArray(o.sources)||o.sources.length>30)throw Error('Неверная структура отчёта.');
  let previous=null;
  const nextDay=d=>new Date(Date.parse(d+'T12:00Z')+86400000).toISOString().slice(0,10);
  const months=o.months.map(m=>{
   if(!date(m.from)||!date(m.to)||m.from>m.to||m.from<o.from||m.to>o.coveredTo||(previous?m.from!==nextDay(previous):m.from!==o.from))throw Error('Пересекающиеся или неверные периоды отчёта.');
   previous=m.to;for(const k of keys)if(!amount(m[k]))throw Error('Неверная сумма: '+k);
   return {from:m.from,to:m.to,...Object.fromEntries(keys.map(k=>[k,m[k]]))};
  });
  if(previous!==o.coveredTo)throw Error('Неполный период отчёта.');
  if(o.interestScenario!=null&&(!amount(o.interestScenario)||!text(o.scenarioNote)))throw Error('Неверный сценарий процентов.');
  const seen=new Set();const balance=o.balance.map(b=>{
   if(!text(b.key,60)||seen.has(b.key)||!text(b.label,150)||!amount(b.value)||(b.date!==null&&!date(b.date))||!['source','missing','provisional'].includes(b.status)||(b.value!==null&&!b.date))throw Error('Неверная статья баланса.');
   seen.add(b.key);return {key:b.key,label:b.label,value:b.value,date:b.date,status:b.status};
  });
  const sources=o.sources.map(s=>{let u;try{u=new URL(s.url)}catch{throw Error('Неверный источник')}if(!text(s.title,200)||u.protocol!=='https:')throw Error('Неверный источник');return {title:s.title,url:u.href};});
  const business=o.business==null?null:Object.fromEntries(['cashAvailable','taxReserve','taxDebt','investorPrincipal','investorInterest'].map(k=>{if(!amount(o.business[k])||(o.business[k]!==null&&o.business[k]<0))throw Error('Неверная сумма бизнеса');return [k,o.business[k]]}));
  const cash=balance.find(b=>b.key==='cash')?.value;
  if(business&&business.cashAvailable!==null&&business.taxReserve!==null&&cash!=null&&Math.abs(round(business.cashAvailable+business.taxReserve)-cash)>0.001)throw Error('Свободные деньги и резерв не сходятся с общими деньгами');
  if(o.inventory!=null&&(!Array.isArray(o.inventory)||o.inventory.length>10000))throw Error('Слишком много строк остатков');
  const inventory=o.inventory==null?[]:o.inventory.map(x=>{if(!text(x.sku,30)||!text(x.warehouse,100)||!amount(x.quantity)||!amount(x.unitCost)||!amount(x.value)||[x.quantity,x.unitCost,x.value].some(n=>n!==null&&n<0)||typeof x.virtual!=='boolean')throw Error('Неверная строка остатков');return {sku:x.sku,warehouse:x.warehouse,quantity:x.quantity,unitCost:x.unitCost,value:x.value,virtual:x.virtual}});
  const dailyReports=importer.validateStored(o.dailyReports??[]);
  if(dailyReports.some(x=>x.start<=o.coveredTo||x.end>o.to))throw Error('Дневные отчёты перекрывают основной период');
  if(o.planPayments!=null&&(!Array.isArray(o.planPayments)||o.planPayments.length>1000))throw Error('Неверный план платежей');
  const paymentIds=new Set();const planPayments=(o.planPayments??[]).map(p=>{if(!text(p.id,100)||paymentIds.has(p.id)||!text(p.title,200)||!text(p.source,300)||!date(p.date)||!amount(p.amount)||p.amount===null||p.amount<=0||!['in','out'].includes(p.kind))throw Error('Неверный план платежа');paymentIds.add(p.id);return {id:p.id,title:p.title,source:p.source,date:p.date,amount:p.amount,kind:p.kind}});
  return {business,inventory,dailyReports,planPayments,format:o.format,version:1,id:o.id,from:o.from,to:o.to,coveredTo:o.coveredTo,months,balance,notes:[...o.notes],sources,interestScenario:o.interestScenario??null,scenarioNote:o.interestScenario==null?null:o.scenarioNote};
 }
 function totals(report){
  const sum=k=>report.months.some(m=>m[k]===null)?null:round(report.months.reduce((s,m)=>s+m[k],0));
  const all=Object.fromEntries(keys.map(k=>[k,sum(k)]));
  all.contribution=['revenue',...costKeys].some(k=>all[k]===null)?null:round(all.revenue-costKeys.reduce((s,k)=>s+all[k],0));
  all.afterEstimatedTax=all.contribution===null||all.taxEstimate===null?null:round(all.contribution-all.taxEstimate);
  all.result=all.afterEstimatedTax===null||all.interest===null||all.inventoryLoss===null?null:round(all.afterEstimatedTax-all.interest-all.inventoryLoss);
  all.scenarioResult=all.afterEstimatedTax===null||all.inventoryLoss===null||report.interestScenario==null?null:round(all.afterEstimatedTax-report.interestScenario-all.inventoryLoss);
  return all;
 }
 function balanceTotal(r){return ['cash','fbsStock','wbStock','receivable','liabilities'].some(k=>!r.balance.some(b=>b.key===k))||r.balance.some(b=>b.value===null||b.status!=='source'||b.date!==r.to)?null:round(r.balance.reduce((s,b)=>s+(b.key==='liabilities'?-b.value:b.value),0));}
 const api={validate,totals,balanceTotal};
 if(typeof module!=='undefined'&&module.exports){module.exports=api;return;}root.FinanceReport=api;
 if(typeof document==='undefined')return;
 const key='wb-money-financial-report-v1',esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const rub=n=>n===null?'Не подтверждено':new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n);
 let report=null,storageError='';try{let raw=localStorage.getItem(key);if(raw)report=validate(JSON.parse(raw));}catch{storageError='Сохранённый отчёт недоступен. Исходная запись не изменена.';}
 const host=document.createElement('section');host.id='financial-report';host.className='panel section-gap';document.querySelector('#view').after(host);
 const nav=document.createElement('button');nav.textContent='Отчёт за период';nav.id='finance-nav';document.querySelector('nav').append(nav);
 const view=document.querySelector('#view');
 function showReport(){host.hidden=false;view.hidden=true;document.querySelectorAll('nav button').forEach(b=>b.removeAttribute('aria-current'));nav.setAttribute('aria-current','page');window.scrollTo({top:0,behavior:'instant'});}
 nav.onclick=showReport;document.addEventListener('click',e=>{if(e.target.closest('[data-screen],.brand')){host.hidden=true;view.hidden=false;nav.removeAttribute('aria-current');}});host.hidden=true;
 const label={revenue:'Выручка до СПП, за вычетом возвратов',cost:'Себестоимость проданных товаров',commission:'Комиссия WB до СПП',logistics:'Логистика WB',ads:'Реклама WB и внешняя',storage:'Хранение',acceptance:'Приёмка',otherWb:'Прочие удержания WB',penalties:'Штрафы',contribution:'После себестоимости и расходов WB',taxEstimate:'Налог по модели учёта, предварительно',afterEstimatedTax:'После расчётного налога, до процентов и списаний',interest:'Проценты по займам',inventoryLoss:'Списание товарных остатков',result:'Прибыль до общих операционных расходов'};
 function render(){
  let html='<div class="panel-head"><h2>Финансовый отчёт за период</h2><div class="actions"><button id="finance-import">Загрузить финансовый отчёт</button>'+(report?'<button id="finance-export">Скачать копию отчёта</button>':'')+'</div></div><p id="finance-error" class="error" role="alert">'+esc(storageError)+'</p>';
  if(!report)html+='<p>Загрузите отдельный отчёт с подтверждёнными источниками. Недельные отчёты WB, ручные записи и календарь сохранятся.</p>';
  else{
   const t=totals(report);html+=`<p><strong>${esc(report.from)} — ${esc(report.to)}</strong>. Продажи и расходы учтены по ${esc(report.coveredTo)}.</p><div class="notice info">Это предварительный управленческий расчёт. Общие операционные расходы исключены. Неподтверждённые статьи не заменены нулями.</div>`;
   html+='<div class="table-wrap"><table><thead><tr><th>Статья</th><th class="num">Сумма, ₽</th></tr></thead><tbody>'+Object.entries(label).map(([k,l])=>`<tr><td>${l}</td><td class="num">${rub(t[k])}</td></tr>`).join('')+'</tbody></table></div>';
   if(t.scenarioResult!==null)html+='<p><strong>Предварительный сценарий без общих операционных расходов: '+rub(t.scenarioResult)+'</strong></p><p>'+esc(report.scenarioNote)+'</p>';
   html+='<h3>По месяцам</h3>'+report.months.map(m=>{const a=totals({...report,months:[m]});return `<details class="panel section-gap"><summary><strong>${esc(m.from)} — ${esc(m.to)}</strong><br>До общих операционных расходов: ${rub(a.result)}</summary><ul>${Object.entries(label).map(([k,l])=>'<li>'+l+': '+rub(a[k])+'</li>').join('')}</ul></details>`}).join('');
   html+='<h3>Проверка баланса</h3><p>Капитал на конец выбранного периода: <strong>'+rub(balanceTotal(report))+'</strong>. Разные даты статей не образуют текущий баланс.</p><div class="table-wrap"><table><thead><tr><th>Статья</th><th>Дата источника</th><th class="num">Сумма</th></tr></thead><tbody>'+report.balance.map(b=>`<tr><td>${esc(b.label)}${b.status==='provisional'?' · предварительно':''}</td><td>${esc(b.date||'Нет среза')}</td><td class="num">${rub(b.value)}</td></tr>`).join('')+'</tbody></table></div>';
   html+='<h3>Что учтено и что требует проверки</h3><ul>'+report.notes.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul><h3>Источники</h3><ul>'+report.sources.map(s=>`<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a></li>`).join('')+'</ul><p class="subtext">Формула: выручка − себестоимость − расходы WB (реклама включена один раз) − расчётный налог − проценты − списания. Зарплата, аренда и общие расходы исключены. Отчёт хранится отдельно в этом браузере; общая копия старых данных его не содержит.</p>';
  }
  host.innerHTML=html;host.querySelector('#finance-import').onclick=()=>input.click();if(report)host.querySelector('#finance-export').onclick=()=>{let u=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));let a=document.createElement('a');a.href=u;a.download='wb-finance-report-'+report.to+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 }
 api.current=()=>report?structuredClone(report):null;
 api.restore=value=>{const next=validate(value);localStorage.setItem(key,JSON.stringify(next));report=next;render();};
 const input=document.createElement('input');input.type='file';input.accept='application/json,.json';input.hidden=true;document.body.append(input);
 input.onchange=async()=>{try{let f=input.files[0];if(!f)return;if(f.size>1000000)throw Error('Отчёт больше 1 МБ.');let next=validate(JSON.parse(await f.text()));if(localStorage.getItem(key)!==null&&!confirm('Заменить финансовый отчёт? Сначала скачайте его копию. Остальные данные не изменятся.'))return;localStorage.setItem(key,JSON.stringify(next));report=next;storageError='';render();showReport();}catch(e){host.querySelector('#finance-error').textContent=e.message;}finally{input.value='';}};
 render();if(report)showReport();
})(typeof globalThis!=='undefined'?globalThis:this);
