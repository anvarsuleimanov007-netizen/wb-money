const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const WBImport=require('./wb-import.js');
const {fixture}=require('./wb-import.test.cjs');
const elements=new Map();const el=selector=>{
 if(!elements.has(selector))elements.set(selector,{innerHTML:'',hidden:false,textContent:'',addEventListener(){},setAttribute(){},removeAttribute(){}});
 return elements.get(selector);
};
let confirms=0;
const context=vm.createContext({Intl,Date,JSON,Math,Number,String,Object,Array,Map,Error,RegExp,structuredClone,WBImport,
 document:{querySelector:el,querySelectorAll:()=>[],addEventListener(){}},
 localStorage:{getItem:()=>null,setItem(){}},setTimeout,clearTimeout,confirm(){confirms++;return false;}});
const source=fs.readFileSync(__dirname+'/app.js','utf8');
const instrumented=source.replace(/  render\(\);\n\}\)\(\);\s*$/,`  globalThis.api={blank,validate,demo,overview,setState(s){state=s;},getState(){return state;}};\n})();`);
assert.notEqual(source,instrumented);vm.runInContext(instrumented,context);
const api=context.api;
const state=api.blank();state.wbReports=WBImport.merge([],fixture()).reports;api.setState(state);
api.demo();assert.equal(confirms,1,'Просмотр примера должен запросить подтверждение при наличии WB');
assert.equal(api.getState().wbReports.length,1,'Отмена сохраняет WB');
assert(!api.overview().includes('Посмотреть пример'),'Отчёт WB считается данными обзора');
const old=api.blank();delete old.wbReports;assert.equal(api.validate(old).wbReports.length,0);
const restored=api.validate(JSON.parse(JSON.stringify(state)));assert.equal(restored.wbReports.length,1);
const malformed=api.blank();malformed.wbReports={};assert.throws(()=>api.validate(malformed));
console.log('4/4: защита WB от примера, обзор, старые и новые копии, структура');
