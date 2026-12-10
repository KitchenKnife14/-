'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {estimateVariableSpending:estimate}=require('./fixtures/future-variable-spending.cjs');
const {forecastFutureBalance:forecast}=require('./fixtures/future-balance-forecast.cjs');
const windows=[
  {id:'a',start:'2026-11-01',end:'2026-11-07',complete:true,comparable:true},
  {id:'b',start:'2026-11-08',end:'2026-11-14',complete:true,comparable:true},
  {id:'c',start:'2026-11-15',end:'2026-11-21',complete:true,comparable:true},
  {id:'d',start:'2026-11-22',end:'2026-11-28',complete:true,comparable:true}
];
const row=(id,operationDate,amountKopecks,extra={})=>({id,operationDate,knownAtDate:operationDate,amountKopecks,familyId:'synthetic',type:'expense',planned:false,spendingClass:'variable',...extra});
const rows=[row('a','2026-11-01',600000),row('b','2026-11-08',800000),row('c','2026-11-21',1000000),row('d','2026-11-28',1200000)];
const input=extra=>({familyId:'synthetic',asOfDate:'2026-12-01',horizonDays:7,snapshotVerified:true,windows,rows,...extra});
const stop=(r,status,reason)=>assert.deepEqual(r,{status,reason});
test('equal-length complete windows yield median and descriptive quartiles',()=>{
  const r=estimate(input());assert.equal(r.status,'estimated');assert.equal(r.sampleSize,4);
  assert.deepEqual(r.variable,{low:600000,base:900000,high:1000000});
});
test('planned, transfers, income and confirmed obligations excluded',()=>{
  const r=estimate(input({rows:[...rows,
    row('p','2026-11-02',999999,{planned:true}),row('t','2026-11-03',999999,{type:'transfer'}),
    row('i','2026-11-04',999999,{type:'income'}),row('o','2026-11-05',999999,{spendingClass:'obligation'})]}));
  assert.deepEqual(r.variable,estimate(input()).variable);
});
test('unclassified actual expense cannot silently reduce estimate',()=>{
  stop(estimate(input({rows:[...rows,row('unknown','2026-11-02',1,{spendingClass:null})]})),'incomplete','unclassified_expense');
});
test('fully covered window without expenses is legitimate zero',()=>{
  const r=estimate(input({rows:[]}));assert.deepEqual(r.variable,{low:0,base:0,high:0});
  assert.equal(r.sampleSize,4);
});
test('insufficient history or unverified snapshot yields no estimate',()=>{
  stop(estimate(input({windows:windows.slice(0,2)})),'incomplete','insufficient_history');
  stop(estimate(input({snapshotVerified:false})),'incomplete','unverified_snapshot');
});
test('partial or incomparable window cannot be treated as zero',()=>{
  for(const extra of [{complete:false},{comparable:false}])
    stop(estimate(input({windows:[{...windows[0],...extra},...windows.slice(1)]})),'incomplete','incomplete_or_incomparable_window');
});
test('window duration and calendar dates validated',()=>{
  for(const end of ['2026-11-06','2026-02-30'])
    stop(estimate(input({windows:[{...windows[0],end},...windows.slice(1)]})),'unavailable','invalid_window');
});
test('overlapping windows and duplicate identities blocked',()=>{
  stop(estimate(input({windows:[...windows,{...windows[0],id:'e'}]})),'unavailable','overlapping_or_duplicate_windows');
  stop(estimate(input({windows:[...windows,{...windows[0],start:'2026-10-01',end:'2026-10-07'}]})),'unavailable','overlapping_or_duplicate_windows');
});
test('forecast date and future windows cannot leak into estimate',()=>{
  stop(estimate(input({windows:[...windows,{id:'future',start:'2026-12-01',end:'2026-12-07',complete:true,comparable:true}]})),'unavailable','lookahead_window');
});
test('future operation or late-known historical transaction rejected',()=>{
  for(const extra of [{operationDate:'2026-12-01'},{knownAtDate:'2026-12-02'}])
    stop(estimate(input({rows:[...rows,row('late','2026-11-02',1,extra)]})),'unavailable','lookahead_row');
});
test('foreign family, invalid amount and duplicate transaction fail closed',()=>{
  for(const extra of [{familyId:'other'},{amountKopecks:1.5}])
    stop(estimate(input({rows:[...rows,row('bad','2026-11-02',1,extra)]})),'unavailable','invalid_row');
  stop(estimate(input({rows:[...rows,rows[0]]})),'unavailable','duplicate_row');
});
test('outside comparable windows does not affect sample',()=>{
  const r=estimate(input({rows:[...rows,row('other','2026-10-01',999999)]}));
  assert.deepEqual(r.variable,estimate(input()).variable);
});
test('median exact to kopeck including safe integer boundary',()=>{
  const r=estimate(input({rows:rows.map((r,i)=>({...r,amountKopecks:[1,2,3,4][i]}))}));
  assert.equal(r.variable.base,3);
  const max=Number.MAX_SAFE_INTEGER;
  assert.equal(estimate(input({rows:rows.map(r=>({...r,amountKopecks:max}))})).variable.base,max);
});
test('window arithmetic overflow blocks result',()=>{
  stop(estimate(input({rows:[row('max','2026-11-01',Number.MAX_SAFE_INTEGER),row('plus','2026-11-02',1)]})),'unavailable','arithmetic_overflow');
});
test('order independence and immutable input',()=>{
  const data=input(),before=JSON.stringify(data);
  assert.deepEqual(estimate({...data,windows:[...windows].reverse(),rows:[...rows].reverse()}),estimate(data));
  assert.equal(JSON.stringify(data),before);
});
test('estimated variable spending composes with previous forecast fixture',()=>{
  const e=estimate(input());
  const r=forecast({familyId:'synthetic',asOfDate:'2026-12-01',horizonDate:'2026-12-07',
    balanceKopecks:3000000,balanceVerified:true,scheduleComplete:true,settlementsComplete:true,
    events:[],settlements:[],variable:e.variable,variableExcludesObligations:true});
  assert.equal(r.status,'forecast');assert.equal(r.scenariosKopecks.base,2100000);
});
