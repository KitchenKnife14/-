'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {forecastFutureBalance:forecast}=require('./fixtures/future-balance-forecast.cjs');
const event=(id,kind,amountKopecks,dueDate,extra={})=>({
  id,kind,amountKopecks,dueDate,familyId:'synthetic-a',confirmed:true,...extra
});
const salary=event('salary','income',2000000,'2026-12-20');
const bill=event('bill','expense',1200000,'2026-12-15');
const settle=(e,extra={})=>({
  actualId:'actual-'+e.id,eventId:e.id,kind:e.kind,amountKopecks:e.amountKopecks,
  date:'2026-12-10',familyId:'synthetic-a',verified:true,planned:false,...extra
});
const input=extra=>({
  familyId:'synthetic-a',asOfDate:'2026-12-10',horizonDate:'2026-12-20',
  balanceKopecks:3000000,balanceVerified:true,scheduleComplete:true,settlementsComplete:true,
  events:[salary,bill],settlements:[],variable:{low:600000,base:800000,high:1000000},
  variableExcludesObligations:true,...extra
});
const expect=(r,status,reason)=>assert.deepEqual(r,{status,reason});
test('base example and explicit spending scenarios',()=>{
  const r=forecast(input());assert.equal(r.status,'forecast');
  assert.equal(r.balanceKopecks,3000000);assert.equal(r.expectedIncomeKopecks,2000000);
  assert.equal(r.obligationsKopecks,1200000);
  assert.deepEqual(r.scenariosKopecks,{lowSpending:3200000,base:3000000,highSpending:2800000});
});
test('day before salary excludes salary; inclusive payday includes it',()=>{
  assert.equal(forecast(input({horizonDate:'2026-12-19'})).expectedIncomeKopecks,0);
  assert.equal(forecast(input()).expectedIncomeKopecks,2000000);
});
test('future obligation outside horizon is excluded',()=>{
  assert.equal(forecast(input({events:[salary,event('later','expense',1000,'2026-12-21')]})).obligationsKopecks,0);
});
test('same-day pending obligations included',()=>{
  assert.equal(forecast(input({events:[event('today','expense',1000,'2026-12-10')]})).obligationsKopecks,1000);
});
test('overdue unpaid expense included and flagged',()=>{
  const r=forecast(input({events:[event('overdue','expense',500,'2026-12-09')]}));
  assert.equal(r.obligationsKopecks,500);assert.equal(r.overdueOccurrences,1);
});
test('overdue income needs a newly confirmed date',()=>{
  expect(forecast(input({events:[{...salary,dueDate:'2026-12-09'}]})),'incomplete','overdue_income');
});
test('verified payment already in balance not debited again',()=>{
  const r=forecast(input({settlements:[settle(bill)]}));
  assert.equal(r.obligationsKopecks,0);assert.equal(r.scenariosKopecks.base,4200000);
});
test('received salary already in balance not added again',()=>{
  assert.equal(forecast(input({settlements:[settle(salary)]})).expectedIncomeKopecks,0);
});
test('planned, unverified or future actual settlement cannot cancel obligation',()=>{
  for(const extra of [{planned:true},{verified:false},{date:'2026-12-11'}])
    expect(forecast(input({settlements:[settle(bill,extra)]})),'unavailable','unverified_settlement');
});
test('partial, wrong-kind or unknown settlement needs reconciliation',()=>{
  for(const extra of [{amountKopecks:100},{kind:'income'},{eventId:'unknown'}])
    expect(forecast(input({settlements:[settle(bill,extra)]})),'incomplete','unreconciled_settlement');
});
test('same normalized occurrence across sources counts once',()=>{
  assert.equal(forecast(input({events:[bill,{...bill,source:'plan'}]})).obligationsKopecks,1200000);
});
test('conflicting occurrence amounts or dates fail closed',()=>{
  for(const extra of [{amountKopecks:1},{dueDate:'2026-12-16'}])
    expect(forecast(input({events:[bill,{...bill,...extra}]})),'unavailable','conflicting_occurrence');
});
test('one actual transaction cannot settle two obligations',()=>{
  const second=event('second','expense',bill.amountKopecks,'2026-12-16');
  expect(forecast(input({events:[bill,second],settlements:[settle(bill),settle(second,{actualId:'actual-bill'})]})),'unavailable','duplicate_settlement');
});
test('different occurrence IDs with equal amount/date are not guessed to be duplicates',()=>{
  assert.equal(forecast(input({events:[bill,{...bill,id:'another'}]})).obligationsKopecks,2400000);
});
test('incomplete input does not imply zero future spending',()=>{
  for(const [extra,reason] of [[{horizonDate:null},'unknown_horizon'],[{scheduleComplete:false},'incomplete_schedule'],
    [{settlementsComplete:false},'incomplete_settlements'],[{variable:null},'unknown_variable_spending'],
    [{variableExcludesObligations:false},'unreconciled_variable_spending'],[{events:[{...salary,dueDate:null}]},'unknown_due_date'],
    [{events:[{...salary,confirmed:false}]},'unconfirmed_schedule']])
    expect(forecast(input(extra)),'incomplete',reason);
});
test('invalid dates, inverted horizon and variable scenario order rejected',()=>{
  expect(forecast(input({horizonDate:'2026-02-30'})),'unavailable','invalid_horizon');
  expect(forecast(input({horizonDate:'2026-12-09'})),'unavailable','invalid_horizon');
  expect(forecast(input({variable:{low:2,base:1,high:3}})),'unavailable','invalid_variable_estimates');
});
test('foreign family event or settlement blocked',()=>{
  expect(forecast(input({events:[{...bill,familyId:'synthetic-b'}]})),'unavailable','invalid_event_scope');
  expect(forecast(input({settlements:[settle(bill,{familyId:'synthetic-b'})]})),'unavailable','invalid_settlement_scope');
});
test('invalid or unverified balance and transfer events rejected',()=>{
  expect(forecast(input({balanceVerified:false})),'unavailable','unverified_balance');
  expect(forecast(input({balanceKopecks:0.5})),'unavailable','unverified_balance');
  expect(forecast(input({events:[{...bill,kind:'transfer'}]})),'unavailable','invalid_event');
});
test('negative end scenario is forecast risk, not actual negative balance',()=>{
  const r=forecast(input({balanceKopecks:500000,events:[bill]}));
  assert.equal(r.balanceKopecks,500000);assert.equal(r.scenariosKopecks.base,-1500000);
  assert.equal(r.risk,'negative_possible');
});
test('zero residual forecast is permitted when inputs explicitly complete',()=>{
  const r=forecast(input({balanceKopecks:0,events:[],variable:{low:0,base:0,high:0}}));
  assert.deepEqual(r.scenariosKopecks,{lowSpending:0,base:0,highSpending:0});
});
test('safe integer overflow rejected; inputs are not mutated',()=>{
  expect(forecast(input({balanceKopecks:Number.MAX_SAFE_INTEGER})),'unavailable','arithmetic_overflow');
  const data=input(),before=JSON.stringify(data);forecast(data);assert.equal(JSON.stringify(data),before);
});
test('calendar boundary and kopeck precision',()=>{
  const r=forecast(input({asOfDate:'2026-12-31',horizonDate:'2027-01-02',balanceKopecks:100,
    events:[event('j','expense',1,'2027-01-01')],variable:{low:0,base:1,high:2}}));
  assert.equal(r.scenariosKopecks.base,98);
});
