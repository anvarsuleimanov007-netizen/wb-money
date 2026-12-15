'use strict';
(function(root){
 const keys=['wb-money-v1','wb-money-financial-report-v1','wb-money-raw-archive-v1'];
 const recoveryKey='wb-money-pending-restore-v1';
 function recover(storage){const raw=storage.getItem(recoveryKey);if(raw===null)return;const old=JSON.parse(raw);if(!old||keys.some(k=>!(k in old)||(old[k]!==null&&typeof old[k]!=='string')))throw Error('Повреждена запись восстановления');
  // Сначала освобождаем только заменяемые ключи. Прежние данные остаются в recoveryKey.
  for(const k of keys)storage.removeItem(k);
  for(const k of keys)if(old[k]!==null)storage.setItem(k,old[k]);
  storage.removeItem(recoveryKey);
 }
 function replace(storage,next){if(storage.getItem(recoveryKey)!==null)throw Error('Сначала завершите прежнее восстановление');if(keys.some(k=>!(k in next)||(next[k]!==null&&typeof next[k]!=='string')))throw Error('Неверная общая копия');const old=Object.fromEntries(keys.map(k=>[k,storage.getItem(k)]));
  // Если для сохранения прежнего состояния нет места, ничего не изменяется.
  storage.setItem(recoveryKey,JSON.stringify(old));
  try{for(const k of keys)if(next[k]===null)storage.removeItem(k);else storage.setItem(k,next[k]);storage.removeItem(recoveryKey)}catch(e){try{recover(storage)}catch{throw Error('Восстановление прервано. Прежние данные сохранены в записи восстановления; перезапустите приложение.')}throw Error('Восстановление отменено: прежние данные восстановлены. '+e.message)}
 }
 const api={keys,recoveryKey,recover,replace};if(typeof module!=='undefined'&&module.exports){module.exports=api;return;}root.StorageTxn=api;
 try{recover(localStorage)}catch(e){document.addEventListener('DOMContentLoaded',()=>{document.querySelectorAll('main,aside').forEach(n=>n.inert=true);const box=document.createElement('section');box.setAttribute('role','alert');box.className='panel';box.style.cssText='position:fixed;inset:20px;z-index:100000;overflow:auto;background:white';const p=document.createElement('p');p.textContent=e.message+' Данные не стирайте. Скачайте сохранённую копию и повторно откройте приложение.';const b=document.createElement('button');b.textContent='Скачать сохранённые данные';b.onclick=()=>{const data=JSON.parse(localStorage.getItem(recoveryKey)),payload={kind:'wb-money-complete',version:1,state:JSON.parse(data[keys[0]]),finance:JSON.parse(data[keys[1]]),archive:data[keys[2]]};const u=URL.createObjectURL(new Blob([JSON.stringify(payload)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='wb-money-recovered-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};box.append(p,b);document.body.append(box);});}
})(globalThis);
