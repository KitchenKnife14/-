'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {evaluateFutureForecasts:evaluate}=require('./fixtures/future-forecast-evaluation.cjs');
const shift=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
function caseAt(id,asOfDate,extra={}){
  const horizonDate=shift(asOfDate,6);
  const windows=[3,2,1].map(n=>({id:'w'+n,start:shift(asOfDate,-7*n),end:shift(asOfDate,-7*n+6),complete:true,comparable:true}));
  const rows=windows.map((w,i)=>({id:'r'+i,familyId:'synthetic',operationDate:w.start,knownAtDate:w.start,
    amountKopecks:[600000,800000,1000000][i],type:'expense',planned:false,spendingClass:'variable'}));
  return {id,history:{familyId:'synthetic',asOfDate,horizonDays:7,snapshotVerified:true,windows,rows},
    snapshot:{familyId:'synthetic',asOfDate,horizonDate,balanceKopecks:3000000,balanceVerified:true,
      scheduleComplete:true,settlementsComplete:true,events:[],settlements:[],variableExcludesObligations:true},...extra};
}
const a=caseAt('a','2026-11-01'),b=caseAt('b','2026-11-08'),c=caseAt('c','2026-11-15');
const outcome=(c,actualVariableKopecks,extra={})=>({caseId:c.id,familyId:'synthetic',
  asOfDate:c.snapshot.asOfDate,horizonDate:c.snapshot.horizonDate,knownAtDate:shift(c.snapshot.horizonDate,1),
  actualVariableKopecks,actualBalanceKopecks:3000000-actualVariableKopecks,complete:true,sameBalanceScope:true,...extra});
const input=extra=>({familyId:'synthetic',evaluationDate:'2026-12-01',cases:[a,b,c],
  outcomes:[outcome(a,700000),outcome(b,1100000),outcome(c,800000)],...extra});
const blocked=(r,reason)=>assert.deepEqual(r,{status:'unavailable',reason});
test('synthetic end-to-end predictions scored using absolute and signed errors',()=>{
  const r=evaluate(input());assert.equal(r.status,'evaluated');assert.equal(r.scored,3);
  assert.deepEqual(r.variable,{count:3,absoluteErrorSumKopecks:'400000',signedErrorSumKopecks:'-200000',denominator:3});
  assert.deepEqual(r.balance,{count:3,absoluteErrorSumKopecks:'400000',signedErrorSumKopecks:'200000',denominator:3});
  assert.equal(r.insideBalanceRange,2);assert.equal(r.insideVariableRange,2);
});
test('missing outcomes and incomplete forecasts have distinct denominators',()=>{
  const r=evaluate(input({cases:[a,b,{...c,history:{...c.history,windows:[]}}],outcomes:[outcome(a,700000)]}));
  assert.equal(r.attempted,3);assert.equal(r.generated,2);assert.equal(r.scored,1);
  assert.equal(r.noForecast,1);assert.equal(r.missingOutcome,1);
  assert.equal(r.balance.denominator,1);
});
test('zero scored forecasts has null metrics, not zero error',()=>{
  const r=evaluate(input({outcomes:[]}));assert.equal(r.scored,0);assert.equal(r.balance,null);assert.equal(r.variable,null);
});
test('forecast with insufficient history is not counted as correct',()=>{
  const r=evaluate(input({cases:[{...a,history:{...a.history,windows:[]}}],outcomes:[outcome(a,800000)]}));
  assert.equal(r.noForecast,1);assert.equal(r.scored,0);
});
test('post-cutoff historical information prevents forecast generation',()=>{
  const changed={...a,history:{...a.history,rows:[...a.history.rows,{...a.history.rows[0],id:'late',knownAtDate:a.snapshot.asOfDate}]}};
  const r=evaluate(input({cases:[changed],outcomes:[outcome(a,800000)]}));
  assert.equal(r.noForecast,1);assert.equal(r.details[0].reason,'lookahead_row');
});
test('actual outcomes do not influence prediction',()=>{
  const r=evaluate(input({cases:[a],outcomes:[outcome(a,0)]}));
  const s=evaluate(input({cases:[a],outcomes:[outcome(a,800000)]}));
  assert.equal(r.details[0].variableErrorKopecks,'800000');assert.equal(s.details[0].variableErrorKopecks,'0');
});
test('duplicate forecast periods and duplicate case IDs rejected',()=>{
  blocked(evaluate(input({cases:[a,{...a,id:'new'}]})),'duplicate_forecast_period');
  blocked(evaluate(input({cases:[a,{...b,id:a.id}]})),'invalid_case');
});
test('forecast windows must be closed and horizon lengths match',()=>{
  blocked(evaluate(input({evaluationDate:'2026-11-21'})),'invalid_case');
  blocked(evaluate(input({cases:[{...a,history:{...a.history,horizonDays:6}}]})),'invalid_case');
});
test('foreign family snapshot and actual rejected',()=>{
  blocked(evaluate(input({cases:[{...a,snapshot:{...a.snapshot,familyId:'other'}}]})),'invalid_case');
  blocked(evaluate(input({outcomes:[outcome(a,0,{familyId:'other'})]})),'invalid_outcome');
});
test('actual period, known date, completeness and scope checked',()=>{
  for(const extra of [{asOfDate:'2026-10-31'},{knownAtDate:a.snapshot.horizonDate},{knownAtDate:'2026-12-02'},
    {complete:false},{sameBalanceScope:false},{actualVariableKopecks:-1}])
    blocked(evaluate(input({outcomes:[outcome(a,0,extra)]})),'invalid_outcome');
});
test('duplicate and unknown outcome cannot inflate scores',()=>{
  blocked(evaluate(input({outcomes:[outcome(a,0),outcome(a,0)]})),'invalid_outcome');
  blocked(evaluate(input({outcomes:[outcome(a,0,{caseId:'unknown'})]})),'invalid_outcome');
});
test('large absolute errors remain exact beyond safe integer range',()=>{
  const big={...a,snapshot:{...a.snapshot,balanceKopecks:Number.MAX_SAFE_INTEGER}};
  const r=evaluate(input({cases:[big],outcomes:[outcome(a,800000,{actualBalanceKopecks:Number.MIN_SAFE_INTEGER})]}));
  assert.equal(r.balance.absoluteErrorSumKopecks,(BigInt(Number.MAX_SAFE_INTEGER)*2n-800000n).toString());
});
test('evaluation does not mutate supplied snapshots or outcomes',()=>{
  const data=input(),before=JSON.stringify(data);evaluate(data);assert.equal(JSON.stringify(data),before);
});
