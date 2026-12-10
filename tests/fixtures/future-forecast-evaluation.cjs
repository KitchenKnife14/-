'use strict';
// Research only. Evaluate predeclared historical snapshots, never current live rows.
// Actual outcomes are a separate inventory. Snapshot authenticity and the absence
// of retroactive edits must be established by the upstream historical reader.
const {estimateVariableSpending}=require('./future-variable-spending.cjs');
const {forecastFutureBalance}=require('./future-balance-forecast.cjs');
const date=x=>typeof x==='string'&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(x)&&
  Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const day=x=>Date.parse(x+'T00:00:00Z')/86400000;
const id=x=>typeof x==='string'&&x.length>0&&x.length<=128&&x.trim()===x;
const invalid=reason=>({status:'unavailable',reason});
const abs=x=>x<0n?-x:x;
function metric(errors){
  if(!errors.length)return null;
  const n=BigInt(errors.length);
  const sum=errors.reduce((a,b)=>a+b,0n);
  const absolute=errors.reduce((a,b)=>a+abs(b),0n);
  // Exact fractions in kopecks, no unsafe conversion to JS numbers.
  return {count:errors.length,absoluteErrorSumKopecks: absolute.toString(),
    signedErrorSumKopecks:sum.toString(), denominator:Number(n)};
}
function evaluateFutureForecasts(input){
  if(!input||!id(input.familyId)||!date(input.evaluationDate)||
     !Array.isArray(input.cases)||!Array.isArray(input.outcomes)||
     input.cases.length<1||input.cases.length>500||input.outcomes.length>500)
    return invalid('invalid_evaluation');
  const cases=new Map(), periods=new Set();
  for(const c of input.cases){
    if(!c||!id(c.id)||cases.has(c.id)||!c.history||!c.snapshot||
       c.history.familyId!==input.familyId||c.snapshot.familyId!==input.familyId||
       !date(c.snapshot.asOfDate)||!date(c.snapshot.horizonDate)||
       c.snapshot.horizonDate<c.snapshot.asOfDate||
       c.snapshot.horizonDate>=input.evaluationDate||
       c.history.asOfDate!==c.snapshot.asOfDate||
       c.history.horizonDays!==day(c.snapshot.horizonDate)-day(c.snapshot.asOfDate)+1)
      return invalid('invalid_case');
    const period=c.snapshot.asOfDate+'/'+c.snapshot.horizonDate;
    if(periods.has(period))return invalid('duplicate_forecast_period');
    periods.add(period);cases.set(c.id,c);
  }
  const outcomes=new Map();
  for(const o of input.outcomes){
    const c=o&&cases.get(o.caseId);
    if(!c||outcomes.has(o.caseId)||o.familyId!==input.familyId||
       o.asOfDate!==c.snapshot.asOfDate||o.horizonDate!==c.snapshot.horizonDate||
       !date(o.knownAtDate)||o.knownAtDate<=o.horizonDate||o.knownAtDate>input.evaluationDate||
       o.complete!==true||o.sameBalanceScope!==true||
       !Number.isSafeInteger(o.actualBalanceKopecks)||
       !Number.isSafeInteger(o.actualVariableKopecks)||o.actualVariableKopecks<0)
      return invalid('invalid_outcome');
    outcomes.set(o.caseId,o);
  }
  const balanceErrors=[],variableErrors=[],details=[];
  let generated=0,missingOutcome=0,insideBalanceRange=0,insideVariableRange=0;
  for(const c of cases.values()){
    const estimated=estimateVariableSpending(c.history);
    if(estimated.status!=='estimated'){
      details.push({id:c.id,status:'no_forecast',reason:estimated.reason});continue;
    }
    const predicted=forecastFutureBalance({...c.snapshot,variable:estimated.variable});
    if(predicted.status!=='forecast'){
      details.push({id:c.id,status:'no_forecast',reason:predicted.reason});continue;
    }
    generated++;
    const o=outcomes.get(c.id);
    if(!o){missingOutcome++;details.push({id:c.id,status:'missing_outcome'});continue;}
    const v=estimated.variable,b=predicted.scenariosKopecks;
    const be=BigInt(b.base)-BigInt(o.actualBalanceKopecks);
    const ve=BigInt(v.base)-BigInt(o.actualVariableKopecks);
    balanceErrors.push(be);variableErrors.push(ve);
    if(o.actualBalanceKopecks>=b.highSpending&&o.actualBalanceKopecks<=b.lowSpending)insideBalanceRange++;
    if(o.actualVariableKopecks>=v.low&&o.actualVariableKopecks<=v.high)insideVariableRange++;
    details.push({id:c.id,status:'scored',balanceErrorKopecks:be.toString(),variableErrorKopecks:ve.toString()});
  }
  return {status:'evaluated',attempted:cases.size,generated,scored:balanceErrors.length,
    noForecast:cases.size-generated,missingOutcome,insideBalanceRange,insideVariableRange,
    balance:metric(balanceErrors),variable:metric(variableErrors),details};
}
module.exports={evaluateFutureForecasts};
