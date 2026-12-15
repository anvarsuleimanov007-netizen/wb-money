'use strict';
(() => {
  const KEY = 'wb-money-v1';
  const $ = s => document.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rub = n => n === null || n === undefined ? 'Нет данных' : new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB',maximumFractionDigits:2}).format(n);
  const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yekaterinburg',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const addDays = (d, count) => { const v = new Date(d + 'T12:00:00Z'); v.setUTCDate(v.getUTCDate() + count); return v.toISOString().slice(0,10); };
  const monday = d => { const day = new Date(d + 'T12:00:00Z').getUTCDay(); return addDays(d, -(day === 0 ? 6 : day - 1)); };
  const dateLabel = d => new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
  const period = d => `${dateLabel(d)} — ${dateLabel(addDays(d,6))}`;
  const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d+'T12:00:00Z')) && new Date(d+'T12:00:00Z').toISOString().slice(0,10) === d && d >= '2000-01-01' && d <= '2100-12-31';
  const amountOK = n => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e12 && Math.abs(round(n)-n) < 0.00001);
  const signedAmountOK = n => n === null || (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e12 && Math.abs(round(n)-n) < 0.00001);
  const profitFields = {revenue:'Выручка до возвратов',returns:'Возвраты',wb:'Расходы WB',cost:'Себестоимость продаж',ads:'Реклама',other:'Прочие расходы',tax:'Налоги'};
  const balanceFields = {cash:'Деньги',receivable:'К получению от WB',stock:'Товары по себестоимости',other:'Прочие активы',liabilities:'Обязательства'};
  const blank = () => ({version:1,asOf:today(),balance:{cash:null,receivable:null,stock:null,other:null,liabilities:null,financierCapital:null},calendar:{start:today(),opening:null},payments:[],weeks:[],wbReports:[],updatedAt:null,demo:false});
  let state = blank(), screen = 'overview', week = monday(addDays(today(),-7)), editor = null, toastTimer;
  let storageBroken = false;

  function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || input.version !== 1) throw Error('Это не копия данных «Деньги WB» версии 1.');
    if (!validDate(input.asOf) || !input.balance || !input.calendar || !validDate(input.calendar.start) || !amountOK(input.calendar.opening)) throw Error('Проверьте дату и начальный остаток в файле.');
    for (const k of Object.keys(balanceFields)) if (!amountOK(input.balance[k])) throw Error('Неверная сумма баланса: ' + k);
    if (!signedAmountOK(input.balance.financierCapital)) throw Error('Неверная сумма капитала финансиста.');
    if (!Array.isArray(input.payments) || !Array.isArray(input.weeks) || input.payments.length > 10000 || input.weeks.length > 5000) throw Error('Неверный список или слишком много записей.');
    if(input.wbReports!==undefined&&!Array.isArray(input.wbReports))throw Error('Неверный список отчётов WB.');
    const canonical = x => JSON.stringify(x);
    function unique(items, key) { const m = new Map(); for (const item of items) { const id = item[key]; if (m.has(id) && canonical(m.get(id)) !== canonical(item)) throw Error('В файле есть конфликтующие записи: ' + id); m.set(id,item); } return [...m.values()]; }
    const textOK = (s,max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
    const payments = input.payments.map(p => {
      if (!p || !textOK(p.id,100) || !textOK(p.title,140) || !validDate(p.date) || !['in','out'].includes(p.kind) || !amountOK(p.amount) || p.amount === null || p.amount <= 0 || typeof p.paid !== 'boolean') throw Error('Один из платежей заполнен неверно.');
      return {id:p.id,title:p.title,date:p.date,kind:p.kind,amount:p.amount,paid:p.paid};
    });
    const weeks = input.weeks.map(w => {
      if (!w || !validDate(w.start) || monday(w.start) !== w.start || !textOK(w.source,200) || !signedAmountOK(w.financier)) throw Error('Проверьте период, источник и сумму сверки недели.');
      for (const k of Object.keys(profitFields)) if (!amountOK(w[k])) throw Error('Неверная сумма недельного отчёта: ' + k);
      if (w.control !== null && (typeof w.control !== 'number' || !Number.isFinite(w.control) || Math.abs(w.control)>1e12 || Math.abs(round(w.control)-w.control)>0.00001)) throw Error('Неверная контрольная сумма отчёта.');
      return {start:w.start,...Object.fromEntries(Object.keys(profitFields).map(k=>[k,w[k]])),source:w.source,financier:w.financier,control:w.control};
    });
    return {version:1,asOf:input.asOf,balance:Object.fromEntries([...Object.keys(balanceFields),'financierCapital'].map(k=>[k,input.balance[k]])),calendar:{start:input.calendar.start,opening:input.calendar.opening},payments:unique(payments,'id'),weeks:unique(weeks,'start'),wbReports:input.wbReports?.length?WBImport.validateStored(input.wbReports):[],updatedAt:typeof input.updatedAt === 'string' ? input.updatedAt : null,demo:input.demo === true};
  }
  function storageWarning(message) { storageBroken = true; $('#storage-warning').hidden = false; $('#storage-warning').textContent = message; }
  try { const saved = localStorage.getItem(KEY); if(saved) state = validate(JSON.parse(saved)); }
  catch { storageWarning('Сохранённые данные недоступны или повреждены. Они не перезаписаны. Скачайте копию текущих изменений перед закрытием страницы.'); }
  function persist(next) {
    next.updatedAt = new Date().toISOString();
    if (!storageBroken) { try { localStorage.setItem(KEY,JSON.stringify(next)); } catch { storageWarning('Браузер не сохранил изменения. Скачайте копию данных перед закрытием страницы.'); } }
    state = next; render();
  }
  function change(fn) { const next = structuredClone(state); fn(next); persist(next); }
  function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').hidden=false; toastTimer=setTimeout(()=>$('#toast').hidden=true,4500); }
  const button = (label,action,cls='',extra='') => `<button class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
  const goto = (label,target,cls='') => `<button class="${cls}" data-screen="${target}">${label}</button>`;
  const metric = (title,value,caption,cls='') => `<div class="metric ${cls}"><dt>${title}</dt><dd>${value}</dd><small>${caption}</small></div>`;
  const head = (title,subtitle,actions='') => `<div class="page-head"><div><h1>${title}</h1><p>${subtitle}</p></div><div class="actions">${actions}</div></div>`;
  const weekPicker = () => `<div class="week-picker">${button('‹','prev','','aria-label="Предыдущая неделя"')}<input aria-label="Выбрать неделю" type="date" id="week-date" min="2000-01-03" max="2100-12-27" value="${week}">${button('›','next','','aria-label="Следующая неделя"')}</div>`;
  const weekData = () => state.weeks.find(w=>w.start===week);
  function balance() { const values = Object.keys(balanceFields).map(k=>state.balance[k]); if(values.some(v=>v===null)) return {assets:null,capital:null}; const assets = round(values.slice(0,4).reduce((a,b)=>a+b,0)); return {assets,capital:round(assets-state.balance.liabilities)}; }
  function profit(w) { if(!w || Object.keys(profitFields).some(k=>w[k]===null)) return null; return round(w.revenue - w.returns - w.wb - w.cost - w.ads - w.other - w.tax); }
  function forecast() {
    const end = addDays(state.calendar.start,29);
    const payments = state.payments.filter(p=>p.date>=state.calendar.start && p.date<=end).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    let running = state.calendar.opening;
    const days = Array.from({length:30},(_,i)=> { const date=addDays(state.calendar.start,i); const entries=payments.filter(p=>p.date===date); const net=entries.reduce((sum,p)=>sum+(p.kind==='in'?p.amount:-p.amount),0); if(running!==null) running=round(running+net); return {date,balance:running,entries}; });
    return {days,payments,end,low:days.find(d=>d.balance!==null&&d.balance<0),closing:running};
  }
  function chart() {
    const f=forecast(); if(state.calendar.opening===null) return '<p class="no-data">Укажите начальный остаток, чтобы увидеть прогноз.</p>';
    const values=[state.calendar.opening,...f.days.map(d=>d.balance)]; const min=Math.min(0,...values), max=Math.max(1,...values); const y=v=>round(150-(v-min)/(max-min)*115); const points=values.map((v,i)=>`${round(56+i*15.8)},${y(v)}`).join(' ');
    return `<svg class="chart" viewBox="0 0 560 202" role="img" aria-label="Прогноз остатка на 30 дней. На конец периода ${esc(rub(f.closing))}"><line x1="56" y1="35" x2="532" y2="35" stroke="#e5e5ee"/><line x1="56" y1="${y(0)}" x2="532" y2="${y(0)}" stroke="#c8bdcf" stroke-dasharray="4 4"/><text x="0" y="39">${Math.round(max/1000)} тыс.</text><text x="22" y="${y(0)-5}">0</text><polyline points="${points}" fill="none" stroke="#744390" stroke-width="3" stroke-linejoin="round"/>${values.map((v,i)=>v<0?`<circle cx="${round(56+i*15.8)}" cy="${y(v)}" r="3" fill="#b43650"/>`:'').join('')}<text x="56" y="185">${dateLabel(state.calendar.start)}</text><text x="447" y="185">${dateLabel(f.end)}</text></svg><div class="legend"><span><i></i>Остаток на конец дня</span><span><i class="red"></i>Не хватает денег</span></div>`;
  }
  function empty(title='Начнём с ваших цифр') { return `<section class="panel empty"><div class="empty-icon" aria-hidden="true">◫</div><h2>${title}</h2><p>Добавьте начальные остатки и будущие платежи. Или сначала посмотрите, как устроен пульт, на выдуманном примере.</p><div class="actions">${button('Посмотреть пример','demo','primary')}${button('Внести первые данные','balance-edit')}</div><div class="steps"><div><strong>Баланс бизнеса</strong><p>Что есть у бизнеса и сколько он должен.</p></div><div><strong>Деньги по датам</strong><p>Когда поступят деньги и хватит ли на платежи.</p></div><div><strong>Проверка прибыли</strong><p>Из чего сложился результат и где есть расхождения.</p></div></div><p class="subtext">Данные останутся в этом браузере. Для переноса используйте JSON-копию.</p></section>`; }
  function overview() {
    const b=balance(), w=weekData(), f=forecast(), p=profit(w);
    const hasData=state.balance.cash!==null||state.payments.length||state.weeks.length||state.wbReports.length;
    if(!hasData) return head('Деньги WB — обзор','Финансовая картина вашего бизнеса')+empty();
    const upcoming=f.payments.filter(p=>!p.paid).slice(0,4);
    return head('Деньги WB — обзор','Состояние на '+dateLabel(state.asOf)+' '+state.asOf.slice(0,4),weekPicker())+
      (state.demo?'<div class="notice info">'+(state.wbReports.length?'Ручной баланс и платежи — <strong>выдуманный пример</strong>. Реальные отчёты WB находятся в разделе «Данные и сверка».':'Вы смотрите <strong>выдуманный пример</strong>. WB, TrueStats, WMS и Google Таблица не подключены.')+'</div>':'')+
      `<dl class="metrics">${metric('Капитал бизнеса',rub(b.capital),'Активы минус обязательства','featured')}${metric('Прибыль за неделю',rub(p),period(week)+(p===null?' · данные неполные':' · предварительно'))}${metric('Доступно в начале календаря',rub(state.calendar.opening),dateLabel(state.calendar.start)+' · ожидаемые выплаты WB не включены')}</dl>`+
      (f.low?`<div class="notice danger"><strong>Кассовый разрыв ${dateLabel(f.low.date)}.</strong> Не хватает ${rub(-f.low.balance)} на конец дня. ${goto('Открыть календарь','calendar','link-button')}</div>`:'')+
      `<div class="columns"><section class="panel"><div class="panel-head"><h2>Хватит ли денег на месяц?</h2>${goto('Открыть календарь','calendar','link-button')}</div><p class="subtext">${dateLabel(state.calendar.start)} — ${dateLabel(f.end)}. Поступления показаны по плановым датам.</p>${chart()}</section><section class="panel"><div class="panel-head"><h2>Ближайшие платежи</h2>${button('Добавить','payment-new','link-button')}</div>${upcoming.length?upcoming.map(p=>`<div class="payment-mini"><div class="date-tile">${Number(p.date.slice(8))}<small>${new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'UTC'}).format(new Date(p.date+'T12:00:00Z'))}</small></div><div><p>${esc(p.title)}</p><small>${p.kind==='in'?'Поступление':'Расход'} · по плану</small></div><strong class="amount ${p.kind==='in'?'positive':''}">${p.kind==='in'?'+':'−'}${rub(p.amount)}</strong></div>`).join(''):'<p class="no-data">Нет неоплаченных платежей в этом периоде.</p>'}</section></div>`+
      `<div class="columns"><section class="panel"><h2>Баланс без догадок</h2><p class="subtext">Активы ${rub(b.assets)} · обязательства ${rub(state.balance.liabilities)}. Товары оцениваются по себестоимости.</p>${goto('Открыть баланс','balance','link-button')}</section><section class="panel"><h2>Проверить результат недели</h2><p class="subtext">${w?'Источник: '+esc(w.source):'За эту неделю ещё нет отчёта.'} Налоговые правила ещё не согласованы.</p>${goto('Проверить прибыль','profit','link-button')}</section></div>`;
  }
  function balanceView() {
    const b=balance(), missing=Object.keys(balanceFields).filter(k=>state.balance[k]===null);
    return head('Баланс','Активы, обязательства и капитал на '+dateLabel(state.asOf),button('Изменить баланс','balance-edit','primary'))+
      `<dl class="metrics">${metric('Активы',rub(b.assets),'Всё, что принадлежит бизнесу')}${metric('Обязательства',rub(state.balance.liabilities),'Долги бизнеса')}${metric('Капитал',rub(b.capital),'Активы минус обязательства','featured')}</dl>`+
      (missing.length?`<div class="notice">Не хватает данных: ${missing.map(k=>balanceFields[k]).join(', ')}. Итог не рассчитан.</div>`:'')+
      `<section class="panel"><div class="panel-head"><h2>Из чего состоит баланс</h2>${goto('Сравнить с финансистом','data','link-button')}</div><details open><summary>Показать состав</summary><div class="table-wrap responsive"><table><thead><tr><th>Статья</th><th>Оценка и источник</th><th class="num">Сумма</th></tr></thead><tbody>${Object.entries(balanceFields).map(([k,label])=>`<tr><td>${label}</td><td>${k==='stock'?'По подтверждённой себестоимости':k==='receivable'?'Ожидается от WB, ещё не деньги на счёте':'Ручной ввод'}<small>Состояние на ${dateLabel(state.asOf)}</small></td><td class="num">${rub(state.balance[k])}</td></tr>`).join('')}</tbody></table></div></details><div class="balance-equality">${b.assets===null?'Заполните все статьи, чтобы проверить равенство.':`${rub(b.assets)} = ${rub(state.balance.liabilities)} + ${rub(b.capital)}<br><small>Активы = обязательства + капитал</small>`}</div><p class="subtext">Капитал вычисляется из введённых статей. Равенство само по себе не подтверждает полноту учёта; для проверки нужна сверка с источниками.</p></section>`;
  }
  function calendarView() {
    const f=forecast();
    return head('Платёжный календарь',`${dateLabel(state.calendar.start)} — ${dateLabel(f.end)} · 30 дней`,button('Начальный остаток','calendar-edit')+button('Добавить платёж','payment-new','primary'))+
      `<dl class="metrics">${metric('На начало периода',rub(state.calendar.opening),dateLabel(state.calendar.start))}${metric('На конец периода',rub(f.closing),'Поступления и расходы по датам',f.closing!==null&&f.closing<0?'negative':'')}${metric('Кассовый разрыв',f.low?dateLabel(f.low.date):state.calendar.opening===null?'Нет данных':'Не ожидается',f.low?'Не хватает '+rub(-f.low.balance):'По введённым плановым платежам')}</dl>`+
      `<div class="notice info">Начальный остаток — на начало ${dateLabel(state.calendar.start)}. Отметка «Оплачено» подтверждает факт и не вычитает платёж повторно. Операции до начала периода уже должны быть включены в начальный остаток.</div>`+
      `<section class="panel"><h2>Движение денег</h2>${chart()}<div class="table-wrap responsive"><table><thead><tr><th>Дата и назначение</th><th class="num">Сумма</th><th class="num">Остаток на конец дня</th><th>Действия</th></tr></thead><tbody>${f.payments.length?f.days.filter(d=>d.entries.length).map(d=>d.entries.map(p=>`<tr><td>${dateLabel(p.date)} · ${esc(p.title)}<small>${p.paid?'Подтверждено: '+(p.kind==='in'?'получено':'оплачено'):'По плану'}</small></td><td class="num ${p.kind==='in'?'positive':''}" data-label="Сумма">${p.kind==='in'?'+':'−'}${rub(p.amount)}</td><td class="num ${d.balance!==null&&d.balance<0?'negative':''}" data-label="Остаток на конец дня">${rub(d.balance)}</td><td><div class="actions">${button('Изменить','payment-edit','','data-id="'+esc(p.id)+'"')}${button(p.paid?'Снять отметку':p.kind==='in'?'Получено':'Оплачено','payment-paid','','data-id="'+esc(p.id)+'"')}${button('Удалить','payment-delete','danger-button','data-id="'+esc(p.id)+'"')}</div></td></tr>`).join('')).join(''):'<tr><td colspan="4">Добавьте первый платёж или ожидаемое поступление.</td></tr>'}</tbody></table></div></section>`+
      (state.payments.length>f.payments.length?`<div class="notice">За пределами этих 30 дней: ${state.payments.length-f.payments.length} записей. Они сохранены, но не включены в прогноз. Измените начало периода, чтобы их увидеть.</div>`:'');
  }
  function profitView() {
    const w=weekData(), p=profit(w);
    return head('Прибыль за неделю',period(week),weekPicker()+button(w?'Изменить отчёт':'Добавить отчёт','week-edit','primary'))+
      `<div class="notice">Предварительный управленческий расчёт. Налоговый режим и правила признания расходов ещё не согласованы. Неизвестные суммы не заменяются нулями.</div>`+
      (!w?`<section class="panel empty"><h2>За эту неделю нет данных</h2><p>Добавьте суммы отчёта и источник. Возвраты, рекламу и комиссии нужно учитывать только один раз.</p>${button('Внести недостающие данные','week-edit','primary')}</section>`:
      `<section class="panel"><div class="panel-head"><h2>${rub(p)}</h2><span class="pill ${p===null?'warn':''}">${p===null?'Данные неполные':'Все статьи заполнены'}</span></div><p class="subtext">Источник: ${esc(w.source)}</p><details open><summary>Показать расчёт</summary><div class="table-wrap responsive"><table><thead><tr><th>Статья</th><th>Пояснение</th><th class="num">Сумма</th></tr></thead><tbody>${Object.entries(profitFields).map(([k,label])=>`<tr><td>${label}</td><td>${k==='revenue'?'До вычета возвратов':k==='wb'?'Комиссии, логистика, хранение и удержания':k==='tax'?'Введённая сумма, без автоматической ставки':'Отдельная статья, не включённая в другие расходы'}<small>${esc(w.source)}</small></td><td class="num">${w[k]===null?'Нет данных':(k==='revenue'?'':'−')+rub(w[k])}</td></tr>`).join('')}<tr class="total"><td>Прибыль</td><td>Выручка минус все перечисленные расходы</td><td class="num">${rub(p)}</td></tr></tbody></table></div></details>${p===null?'<p class="error">Не хватает: '+Object.keys(profitFields).filter(k=>w[k]===null).map(k=>profitFields[k]).join(', ')+'.</p>':''}<p class="subtext">Контрольная сумма из источника: ${rub(w.control)}. ${w.control===null?'Не задана.':p===null?'Нужны все статьи.':p===w.control?'Совпадает с расчётом.':'Расхождение: '+rub(round(p-w.control))+'.'}</p>${goto('Сравнить с финансистом','data','link-button')}</section>`);
  }
  function comparison() {
    const w=weekData(), p=profit(w), b=balance();
    const row=(label,own,other,source) => `<tr><td>${label}<small>${source}</small></td><td class="num" data-label="Расчёт пульта">${rub(own)}</td><td class="num" data-label="Финансист">${rub(other)}</td><td class="num ${own!==null&&other!==null&&own!==other?'negative':''}" data-label="Разница">${own===null||other===null?'Нет данных':rub(round(own-other))}</td></tr>`;
    return `<section class="panel section-gap"><div class="panel-head"><h2>Сверка с финансистом</h2>${button('Внести суммы для сверки','compare-edit')}</div><p class="subtext">Неделя ${period(week)}. Значения финансиста вводятся вручную. Разница означает расхождение, которое нужно объяснить.</p><div class="table-wrap responsive"><table><thead><tr><th>Показатель и источник</th><th class="num">Пульт</th><th class="num">Финансист</th><th class="num">Разница</th></tr></thead><tbody>${row('Капитал на '+dateLabel(state.asOf),b.capital,state.balance.financierCapital,'Пульт: ручной баланс; финансист: ручная сумма')}${row('Прибыль недели',p,w?.financier??null,'Пульт: '+esc(w?.source??'отчёт отсутствует')+'; финансист: ручная сумма')}</tbody></table></div><p class="subtext">Проверьте одинаковые периоды, состав статей, возвраты и время обновления. Google Таблица не подключена.</p>${goto('Открыть исходный расчёт','profit','link-button')}</section>`;
  }
  function dataView() { return head('Данные и сверка','Откуда взялись цифры и можно ли им доверять',button('Проверить','check','primary'))+
    `<div class="source-grid">${[['Wildberries',state.wbReports.length?'Импортировано отчётов: '+state.wbReports.length:'Ожидает подключения','Загрузчик на Mac получает отчёты через API. Импортируйте готовый файл ниже. Ключи в приложение вводить нельзя. Автоматической синхронизации нет.'],['TrueStats и WMS','Не подключены','Форматы выгрузок ещё не изучены. Загрузка произвольных отчётов не поддерживается.'],['Google Таблица финансиста','Не подключена','Для примера сравниваются суммы, введённые вручную.'],['Локальные данные',state.demo?'Выдуманный пример':'Ручной ввод',`${state.weeks.length} недельных отчётов, ${state.payments.length} платежей. Данные только в этом браузере.`]].map(([a,b,c])=>`<section class="source"><h3>${a}</h3><span class="pill warn">${b}</span><p>${c}</p></section>`).join('')}</div>`+
    wbView()+`<section class="panel section-gap"><h2>Копия ваших данных</h2><p class="subtext">Скачайте JSON перед очисткой браузера и переносом на другое устройство. Файл содержит все введённые суммы. Автоматической синхронизации нет.</p><div class="backup-bar">${button('Скачать копию данных','export','primary')}${button('Загрузить копию','import')}${button('Загрузить файл','import-merge')}${button('Внести недостающие данные','week-edit')}</div><p class="subtext">«Загрузить копию» заменяет данные после подтверждения. «Загрузить файл» принимает только JSON нашего формата: добавляет новые недели, платежи и отчёты WB без дублей; баланс и начальный остаток сохраняет. Конфликтующие записи отклоняются.</p></section><div class="section-gap">${weekPicker()}</div>${comparison()}<div id="check-result" class="notice" hidden></div>`; }
  function wbView() {
    const reports=state.wbReports.filter(r=>monday(r.start)===week);
    return `<section class="panel section-gap"><div class="panel-head"><h2>Отчёты Wildberries</h2>${button('Загрузить отчёт WB','wb-import','primary')}</div><p class="subtext">Файл -import.json создаёт загрузчик на вашем Mac. Ключ хранится в системной Связке ключей. Ручные данные и расчёт прибыли сохраняются отдельно.</p>${weekPicker().replace('id="week-date"','id="wb-week-date"')}${reports.length?reports.map(r=>`<article class="section-gap"><h3>Отчёт №${esc(r.id)}</h3><p>${esc(r.start)} — ${esc(r.end)} · ${r.rowCount} строк · <span class="pill ${r.checks.matched?'':'warn'}">${r.checks.matched?'Контроль детализации совпал':'Требуется сверка'}</span></p><p class="subtext">Получено: ${esc(new Date(r.fetchedAt).toLocaleString('ru-RU',{timeZone:'Asia/Yekaterinburg'}))} Екатеринбурга. Контроль сравнивает детализацию с итогами API; отдельно проверьте отчёт в кабинете WB.</p><div class="table-wrap responsive"><table><thead><tr><th>Статья WB</th><th class="num">Итог WB</th><th class="num">Разница с детализацией</th></tr></thead><tbody>${Object.entries(WBImport.labels).map(([k,label])=>`<tr><td>${esc(label)}</td><td class="num" data-label="Итог WB">${rub(r.totals[k]===null?null:Number(r.totals[k]))}</td><td class="num" data-label="Разница с детализацией">${r.checks.differences[k]===null?'Не проверено':rub(Number(r.checks.differences[k]))}</td></tr>`).join('')}</tbody></table></div><p>Итого к оплате по отчёту WB: ${rub(r.bankPayment===null?null:Number(r.bankPayment))}. Не подтверждает поступление на ваш счёт.</p>${r.payoutCheck?`<p class="${r.payoutCheck.matched?'subtext':'error'}">Контроль итога к оплате: ${r.payoutCheck.matched?'совпадает':'расхождение'}. Разница: ${rub(Number(r.payoutCheck.difference))}. Компенсация скидки по программе лояльности не прибавляется повторно.</p>`:'<p class="subtext">Контроль итога к оплате не выполнен: нужны полные поля сводки WB.</p>'}${r.checks.unknownRows?`<p class="error">Не распознано операций: ${r.checks.unknownRows}. Итоги требуют ручной проверки, включая сторно и корректировки.</p>`:''}</article>`).join(''):'<p>За выбранную неделю отчёты WB ещё не загружены.</p>'}<div class="notice info">Контроль сравнивает 11 финансовых статей и итог к оплате со сводкой WB. Дополнительные поля возмещения издержек не проверяются отдельно. Для прибыли нужны себестоимость, реклама, налоги и проверка состава удержаний. Эти суммы не вычитаются повторно автоматически.</div></section>`;
  }
  $('#wb-import-file').addEventListener('change',async e=>{
    const file=e.target.files[0];if(!file)return;
    try {
      if(file.size>5*1024*1024)throw Error('Файл WB больше 5 МБ. Выберите файл -import.json, без детализации.');
      let parsed;try{parsed=JSON.parse(await file.text());}catch{throw Error('Не удалось прочитать файл WB. Выберите файл -import.json.');}
      const incoming=WBImport.validateBundle(parsed);
      const result=WBImport.merge(state.wbReports,incoming,true);
      if(result.updated&&!confirm(`Заменить обновлённые отчёты WB: ${result.updated}? Ручные данные сохранятся. Сначала скачайте копию, если прежние отчёты нужны.`))return;
      const next=structuredClone(state);next.wbReports=result.reports;
      week=incoming.start;persist(validate(next));
      toast(`WB: добавлено ${result.added}, обновлено ${result.updated}. Дубли не добавлены.`);
    } catch(error){toast(error.message);}
    finally{e.target.value='';}
  });
  function render() {
    document.querySelectorAll('nav [data-screen]').forEach(b=>{ if(b.dataset.screen===screen)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current'); });
    $('#view').innerHTML=({overview,balance:balanceView,calendar:calendarView,profit:profitView,data:dataView}[screen])();
  }
  function go(target) { if(!['overview','balance','calendar','profit','data'].includes(target)) return; screen=target; render(); window.scrollTo({top:0,behavior:'instant'}); }
  function input(name,label,value,type='number',help='') { return `<label class="field">${label}<input name="${name}" type="${type}" ${type==='number'?'min="0" max="1000000000000" step="0.01" inputmode="decimal"':''} ${type==='date'?'min="2000-01-01" max="2100-12-31" required':''} ${type==='text'?'maxlength="200" required':''} value="${esc(value??'')}">${help?`<small>${help}</small>`:''}</label>`; }
  function openEditor(kind,id) {
    editor={kind,id}; let title='', fields='';
    if(kind==='balance') { title='Баланс на дату'; fields=input('asOf','Дата баланса',state.asOf,'date')+'<p class="form-help">Пустое поле означает, что сумма неизвестна. Если расходов нет, введите 0.</p>'+Object.entries(balanceFields).map(([k,label])=>input(k,label+', ₽',state.balance[k])).join(''); }
    if(kind==='calendar') { title='Начало календаря'; fields=input('start','Первый день прогноза',state.calendar.start,'date')+input('opening','Доступные деньги на начало дня, ₽',state.calendar.opening,'number','Без будущих выплат WB. Все операции до этой даты уже включены.'); }
    if(kind==='payment') { const p=state.payments.find(p=>p.id===id);title=p?'Изменить платёж':'Добавить платёж';fields=input('title','Назначение',p?.title??'','text')+input('date','Дата',p?.date??state.calendar.start,'date')+`<label class="field">Вид<select name="kind"><option value="out" ${p?.kind!=='in'?'selected':''}>Расход</option><option value="in" ${p?.kind==='in'?'selected':''}>Поступление</option></select></label>`+input('amount','Сумма, ₽',p?.amount??'')+`<label class="check"><input name="paid" type="checkbox" ${p?.paid?'checked':''}>Уже оплачено / получено</label>`; }
    if(kind==='week') { const w=weekData(); title='Отчёт за '+period(week); fields='<p class="form-help">Выручка — до возвратов. Остальные статьи вводите отдельно, без повторного вычета. Пустое поле — нет данных.</p>'+Object.entries(profitFields).map(([k,label])=>input(k,label+', ₽',w?.[k]??null)).join('')+input('source','Название источника',w?.source??'Ручной ввод','text')+input('control','Контрольная прибыль из источника, ₽',w?.control??null,'text','Необязательно. Может быть отрицательной.') ; }
    if(kind==='compare') { title='Суммы финансиста'; fields='<p class="form-help">Капитал на '+dateLabel(state.asOf)+'; прибыль за '+period(week)+'. Пустое поле — сравнение пока невозможно.</p>'+input('capital','Капитал, ₽',state.balance.financierCapital,'text','Капитал может быть отрицательным.')+input('profit','Прибыль недели, ₽',weekData()?.financier??null,'text','Прибыль может быть отрицательной.'); }
    $('#dialog-title').textContent=title; $('#form-fields').innerHTML=fields; $('#form-error').textContent=''; $('#editor').showModal();
    // Signed optional fields may be empty; unlike source/title they are not required.
    ['control','profit','capital'].forEach(n=>{const el=$(`[name="${n}"]`);if(el)el.removeAttribute('required');});
  }
  function numberFrom(form,name,required=false,signed=false) { const raw=String(form.get(name)??'').trim().replace(',','.'); if(raw==='') { if(required)throw Error('Заполните сумму.');return null; } const v=Number(raw); if(!Number.isFinite(v)||(!signed&&v<0)||Math.abs(v)>1e12||Math.abs(round(v)-v)>0.00001||(required&&v<=0))throw Error('Введите сумму с точностью до копейки'+(required?', больше нуля.':'.'));return round(v); }
  $('#edit-form').addEventListener('submit',e=>{
    e.preventDefault(); const form=new FormData(e.currentTarget);
    try {
      const next=structuredClone(state), k=editor.kind;
      if(k==='balance') { const d=form.get('asOf');if(!validDate(d))throw Error('Проверьте дату.');next.asOf=d;Object.keys(balanceFields).forEach(key=>next.balance[key]=numberFrom(form,key)); }
      if(k==='calendar') { const d=form.get('start');if(!validDate(d))throw Error('Проверьте дату.');next.calendar={start:d,opening:numberFrom(form,'opening')}; }
      if(k==='payment') { const title=String(form.get('title')).trim(), d=form.get('date'); if(!title||title.length>140)throw Error('Назначение: от 1 до 140 символов.');if(!validDate(d))throw Error('Проверьте дату.'); const p={id:editor.id??crypto.randomUUID(),title,date:d,kind:form.get('kind'),amount:numberFrom(form,'amount',true),paid:form.has('paid')}; const i=next.payments.findIndex(x=>x.id===p.id); if(i<0)next.payments.push(p);else next.payments[i]=p; }
      if(k==='week') { const old=weekData(); const w={start:week,...Object.fromEntries(Object.keys(profitFields).map(key=>[key,numberFrom(form,key)])),source:String(form.get('source')).trim(),financier:old?.financier??null,control:numberFrom(form,'control',false,true)};if(!w.source)throw Error('Укажите источник.');const i=next.weeks.findIndex(x=>x.start===week);if(i<0)next.weeks.push(w);else next.weeks[i]=w; }
      if(k==='compare') { next.balance.financierCapital=numberFrom(form,'capital',false,true); const w=next.weeks.find(x=>x.start===week);const v=numberFrom(form,'profit',false,true);if(!w&&v!==null)throw Error('Сначала добавьте отчёт за эту неделю на экране «Прибыль».');if(w)w.financier=v; }
      // Validate all edits through the same contract as imported data.
      const checked=validate(next); persist(checked); $('#editor').close(); toast(storageBroken?'Изменения только в памяти. Скачайте копию.':'Изменения сохранены в браузере');
    } catch(error) { $('#form-error').textContent=error.message; }
  });
  function demo() {
    if((state.weeks.length||state.payments.length||state.balance.cash!==null||state.wbReports.length)&&!confirm('Заменить текущие данные выдуманным примером? Сначала скачайте копию, если они нужны.'))return;
    const s=blank(), start=s.calendar.start;
    s.demo=true;s.balance={cash:200000,receivable:150000,stock:400000,other:50000,liabilities:250000,financierCapital:540000};s.calendar.opening=200000;
    s.payments=[{id:'demo-supply',title:'Закупка тестового товара',date:addDays(start,2),kind:'out',amount:260000,paid:false},{id:'demo-wb',title:'Ожидаемая выплата WB',date:addDays(start,5),kind:'in',amount:180000,paid:false},{id:'demo-ff',title:'Услуги фулфилмента',date:addDays(start,8),kind:'out',amount:22000,paid:false},{id:'demo-rent',title:'Аренда склада',date:addDays(start,15),kind:'out',amount:18000,paid:false}];
    s.weeks=[{start:week,revenue:400000,returns:20000,wb:120000,cost:90000,ads:20000,other:10000,tax:16000,source:'Выдуманный контрольный отчёт',financier:120000,control:124000}];persist(s);toast('Выдуманный пример загружен');
  }
  function exportData() { const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`wb-money-${today()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Копия данных скачана'); }
  let importMode='replace';
  $('#import-file').addEventListener('change',async e=>{
    const file=e.target.files[0]; if(!file)return;
    try {
      if(file.size>5*1024*1024)throw Error('Файл больше 5 МБ. Выберите копию меньшего размера.');
      let parsed;try{parsed=JSON.parse(await file.text());}catch{throw Error('Не удалось прочитать JSON. Выберите неповреждённую копию данных.');}
      const incoming=validate(parsed);
      if(importMode==='replace') { if(!confirm(`Загрузить копию: ${incoming.payments.length} платежей и ${incoming.weeks.length} недель? Текущие данные в браузере будут заменены.`))return;persist(incoming);if(incoming.weeks.length)week=incoming.weeks[0].start;render();toast('Копия восстановлена'); }
      else {
        const merged=structuredClone(state),before=merged.payments.length+merged.weeks.length+merged.wbReports.length;
        merged.payments.push(...incoming.payments);merged.weeks.push(...incoming.weeks);
        for(const report of incoming.wbReports){
          const old=merged.wbReports.find(r=>r.id===report.id);
          if(old&&JSON.stringify(old)!==JSON.stringify(report))throw Error('Конфликт отчёта WB №'+report.id+'. Используйте отдельный импорт WB с подтверждением.');
          if(!old)merged.wbReports.push(report);
        }
        const checked=validate(merged),count=checked.payments.length+checked.weeks.length+checked.wbReports.length-before;
        persist(checked);toast(`Добавлено записей: ${count}. Дубли не добавлены.`);
      }
    } catch(error) { toast(error.message); }
    finally {e.target.value='';}
  });
  function check() {
    const f=forecast(), b=balance(), w=weekData(), p=profit(w),out=[];
    out.push('Баланс: '+(b.assets===null?'не хватает статей.':`активы ${rub(b.assets)}, обязательства ${rub(state.balance.liabilities)}, капитал ${rub(b.capital)}.`));
    out.push('Неделя: '+(!w?'отчёта нет.':p===null?'не все статьи заполнены.':`расчёт ${rub(p)}; `+(w.control===null?'контрольная сумма не задана.':w.control===p?'контрольная сумма совпадает.':'контрольная сумма расходится на '+rub(round(p-w.control))+'.')));
    out.push('Календарь: '+(f.low?'кассовый разрыв '+dateLabel(f.low.date)+'.':f.closing===null?'не задан начальный остаток.':'на конец '+rub(f.closing)+'.'));
    out.push('Дубли по ID и неделям: отсутствуют. Отчётов WB: '+state.wbReports.length+'. '+(state.wbReports.length?'Проверьте контроль в разделе WB.':'Запустите локальный загрузчик WB.'));
    const el=$('#check-result');el.textContent=out.join(' ');el.hidden=false;el.scrollIntoView({block:'nearest'});
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;if(b.dataset.screen){go(b.dataset.screen);return;}
    const a=b.dataset.action,id=b.dataset.id;
    if(a==='close')$('#editor').close();
    if(a==='demo')demo();
    if(a==='balance-edit')openEditor('balance');
    if(a==='calendar-edit')openEditor('calendar');
    if(a==='payment-new')openEditor('payment');
    if(a==='payment-edit')openEditor('payment',id);
    if(a==='payment-paid'){change(s=>{const p=s.payments.find(p=>p.id===id);p.paid=!p.paid;});toast('Отметка обновлена. Сумма учтена один раз.');}
    if(a==='payment-delete'){const p=state.payments.find(p=>p.id===id);if(confirm(`Удалить запись «${p.title}» на ${rub(p.amount)}?`)){change(s=>s.payments=s.payments.filter(p=>p.id!==id));toast('Запись удалена');}}
    if(a==='week-edit')openEditor('week');
    if(a==='compare-edit')openEditor('compare');
    if(a==='prev'||a==='next'){const next=addDays(week,a==='prev'?-7:7);if(validDate(next)&&validDate(addDays(next,6))){week=next;render();}}
    if(a==='export')exportData();
    if(a==='import'||a==='import-merge'){importMode=a==='import'?'replace':'merge';$('#import-file').click();}
    if(a==='check')check();
    if(a==='wb-import')$('#wb-import-file').click();
  });
  document.addEventListener('change',e=>{if(['week-date','wb-week-date'].includes(e.target.id)&&validDate(e.target.value)){const candidate=monday(e.target.value);if(validDate(candidate)&&validDate(addDays(candidate,6))){week=candidate;render();}}});
  $('.brand').addEventListener('click',e=>{e.preventDefault();go('overview');});
  globalThis.WBMoney={validate,current:()=>structuredClone(state),restore:v=>persist(validate(v))};
  render();
})();
