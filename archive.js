'use strict';
(function(root){
 const fields=['retailAmount','forPay','deliveryService','paidStorage','paidAcceptance','deduction','penalty','additionalPayment','cashbackAmount','cashbackDiscount','cashbackCommissionChange'];
 const signed=new Set(['retailAmount','forPay','cashbackAmount','cashbackDiscount','cashbackCommissionChange']);
 const id=s=>typeof s==='string'&&/^[1-9]\d{0,19}$/.test(s);
 const cents=s=>{if(typeof s!=='string'||! /^-?(?:0|[1-9]\d*)\.\d{2}$/.test(s)||Math.abs(Number(s))>1e12)throw Error('Неверная сумма строки WB');return BigInt(s.replace('.',''))};
 function validate(rows,reports){
  if(!Array.isArray(rows)||rows.length<1||rows.length>200000)throw Error('Неверное количество строк WB');
  const refs=new Map(reports.map(r=>[r.id,r])),seen=new Set(),sums=new Map(),counts=new Map();
  const result=rows.map(r=>{if(!r||!id(r.rrdId)||!id(r.reportId)||r.currency!=='RUB'||typeof r.docTypeName!=='string'||r.docTypeName.length>200||typeof r.sellerOperName!=='string'||r.sellerOperName.length>200||!refs.has(r.reportId))throw Error('Нет соответствующего сводного отчёта WB');const key=r.reportId+':'+r.rrdId;if(seen.has(key))throw Error('Дубликат строки WB');seen.add(key);counts.set(r.reportId,(counts.get(r.reportId)||0)+1);if(!sums.has(r.reportId))sums.set(r.reportId,Object.fromEntries(fields.map(k=>[k,0n])));let out={rrdId:r.rrdId,reportId:r.reportId,currency:'RUB',docTypeName:r.docTypeName,sellerOperName:r.sellerOperName};for(const k of fields){out[k]=r[k];sums.get(r.reportId)[k]+=cents(r[k])*(signed.has(k)&&r.docTypeName==='Возврат'?-1n:1n)}return out});
  for(const [rid,r]of refs){if(counts.get(rid)!==r.rowCount)throw Error('Не совпало число строк отчёта№'+rid);for(const k of fields)if(sums.get(rid)[k]!==cents(r.totals[k+'Sum']))throw Error('Расхождение детализации отчёта№'+rid)}
  return result;
 }
 async function streamBytes(stream,limit){const reader=stream.getReader(),chunks=[];let size=0;for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('Архив слишком большой')}chunks.push(value)}const out=new Uint8Array(size);let at=0;for(const x of chunks){out.set(x,at);at+=x.length}return out}
 async function pack(rows){const bytes=await streamBytes(new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip')),3000000);let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
 async function unpack(s){if(typeof s!=='string'||s.length>4000000)throw Error('Неверный архив');const bytes=Uint8Array.from(atob(s),c=>c.charCodeAt(0));const out=await streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),50000000);return JSON.parse(new TextDecoder().decode(out))}
 const api={validate,pack,unpack};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.RawArchive=api;
})(globalThis);
