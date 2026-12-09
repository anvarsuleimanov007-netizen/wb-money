'use strict';
(() => {
  const target = document.querySelector('#rates-content');
  const currencies = {CNY:'Китайский юань',USD:'Доллар США',EUR:'Евро'};
  const dateTime = new Intl.DateTimeFormat('ru-RU', {timeZone:'Asia/Yekaterinburg',dateStyle:'long',timeStyle:'short'});
  const dateOnly = new Intl.DateTimeFormat('ru-RU', {timeZone:'UTC',dateStyle:'long'});
  const rubles = new Intl.NumberFormat('ru-RU', {style:'currency',currency:'RUB',minimumFractionDigits:4,maximumFractionDigits:4});
  function show(data) {
    if (!data || data.schema_version !== 1 || typeof data.updated_at !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(data.updated_at) ||
        !Number.isFinite(Date.parse(data.updated_at)) ||
        typeof data.rate_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.rate_date) ||
        !Number.isFinite(Date.parse(data.rate_date+'T12:00:00Z')) ||
        new Date(data.rate_date+'T12:00:00Z').toISOString().slice(0,10) !== data.rate_date ||
        !Object.keys(currencies).every(code=>typeof data.rates?.[code]?.rub_per_unit === 'number' &&
          Number.isFinite(data.rates[code].rub_per_unit) && data.rates[code].rub_per_unit > 0)) {
      throw Error('Некорректный файл курсов');
    }
    const list = document.createElement('dl');
    for (const [code,name] of Object.entries(currencies)) {
      const row=document.createElement('div'); row.className='sum-line';
      const label=document.createElement('dt'); label.textContent=`${name} · 1 ${code}`;
      const value=document.createElement('dd'); value.style.margin='0'; value.textContent=rubles.format(data.rates[code].rub_per_unit);
      row.append(label,value); list.append(row);
    }
    const dates=document.createElement('p'); dates.className='subtext';
    dates.textContent=`Курс действует с ${dateOnly.format(new Date(data.rate_date+'T12:00:00Z'))}. Обновлено: ${dateTime.format(new Date(data.updated_at))} · Екатеринбург.`;
    target.replaceChildren(list,dates);
    if (Date.now()-Date.parse(data.updated_at)>36*60*60*1000) {
      const notice=document.createElement('p'); notice.className='notice';
      notice.textContent='Данные давно не обновлялись. Показаны последние успешно загруженные курсы.'; target.append(notice);
    }
  }
  async function load() {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),10000);
    try {
      const response=await fetch('./data.json',{cache:'no-store',signal:controller.signal});
      if(!response.ok) throw Error('Файл недоступен');
      show(await response.json());
    } catch {
      target.textContent='Не удалось загрузить курсы. Проверьте интернет и обновите страницу. Ваши финансовые данные доступны как обычно.';
    } finally {clearTimeout(timer);}
  }
  load();
})();
