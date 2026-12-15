const assert=require('node:assert/strict');let T;try{T=require('./storage-transaction.js')}catch{}assert(T,'Нужно безопасное восстановление');
for(let fail=1;fail<=4;fail++){
 const m=new Map(T.keys.map((k,i)=>[k,'old'+i]));let count=0;
 const storage={getItem:k=>m.get(k)??null,removeItem:k=>m.delete(k),setItem(k,v){count++;if(count===fail)throw Error('quota');m.set(k,v)}};
 assert.throws(()=>T.replace(storage,Object.fromEntries(T.keys.map((k,i)=>[k,'new'+i]))));for(const[k,i]of T.keys.map((k,i)=>[k,i]))assert.equal(m.get(k),'old'+i);
}
const m=new Map(),storage={getItem:k=>m.get(k)??null,removeItem:k=>m.delete(k),setItem:(k,v)=>m.set(k,v)};T.replace(storage,Object.fromEntries(T.keys.map(k=>[k,'new'])));assert(T.keys.every(k=>m.get(k)==='new'));assert.equal(storage.getItem(T.recoveryKey),null);console.log('Транзакция:отказы4записей,сохранностьстарыхданных,успешнаязамена');
{
 const old=Object.fromEntries(T.keys.map((k,i)=>[k,'x'.repeat([200,20,100][i])])),m=new Map(Object.entries(old));const storage={getItem:k=>m.get(k)??null,removeItem:k=>m.delete(k),setItem(k,v){const clone=new Map(m);clone.set(k,v);if([...clone.values()].reduce((s,x)=>s+x.length,0)>900)throw Error('quota');m.set(k,v)}};
 assert.throws(()=>T.replace(storage,Object.fromEntries(T.keys.map((k,i)=>[k,'n'.repeat([20,250,300][i])]))));for(const k of T.keys)assert.equal(storage.getItem(k),old[k]);assert.equal(storage.getItem(T.recoveryKey),null);console.log('PASS persistent quota rollback preserves all3 old keys');
}
